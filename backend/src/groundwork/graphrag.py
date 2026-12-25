"""GraphRAG, built locally with the same open models: an experiment arm, not the default path.

Indexing (``groundwork graph build``), following Microsoft GraphRAG (Edge et al., arXiv 2404.16130):
  1. Extract: the LLM reads each chunk and returns entities (name, type, description) and relations
     (source, target, description). One LLM call per chunk: the dominant cost. Results are cached
     per chunk id in data/state/graph/extractions.jsonl, so the job resumes after interruption and
     only new chunks are processed when a source is added.
  2. Graph: entities merged by normalised name -> nodes (with the chunks that mention them);
     relations -> weighted edges.
  3. Communities: Louvain modularity clustering (GraphRAG uses Leiden; Louvain is the networkx
     equivalent) groups densely connected entities.
  4. Summaries: the LLM writes a short report per community (the largest ones), cached too.

Querying, two modes:
  * local  (LightRAG / GraphRAG local search): find the graph entities named in the question, take the
    chunks that mention them and their 1-hop neighbours, rank by how many matched entities they cover,
    and fuse that list with ordinary hybrid search via RRF. Good for entity-centric and multi-hop
    questions; falls back to plain hybrid when the question names no known entity.
  * global (GraphRAG global search, map-reduce): rank community summaries by embedding similarity to
    the question and answer from the top ones. Built for "sensemaking" questions about the whole
    corpus ("what themes connect these papers?") that no single chunk answers.
"""

from __future__ import annotations

import asyncio
import json
import re
import time
from collections import Counter, defaultdict
from functools import lru_cache
from pathlib import Path
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage
from pydantic import BaseModel, Field

from groundwork.config import get_settings
from groundwork.llm import chat_model, structured
from groundwork.logging import get_logger

log = get_logger(__name__)


def graph_dir() -> Path:
    d = get_settings().data_dir / "graph"
    d.mkdir(parents=True, exist_ok=True)
    return d


EXTRACT_SYSTEM = """Extract the key entities and relationships from a passage of a research paper.
Entities: models, methods, datasets, benchmarks, metrics, hardware, organisations, and core concepts. \
Use the canonical name as written (e.g. "BERT", "WMT 2014 English-German", "multi-head attention"). \
Skip generic words ("model", "results"), citations and authors.
Relationships: how two extracted entities relate, in a few words (e.g. "evaluated on", "outperforms", \
"is a component of", "trained with").
Respond with JSON: {"entities": [{"name": "...", "type": "...", "description": "<one sentence>"}], \
"relations": [{"source": "...", "target": "...", "description": "..."}]}. At most 10 entities."""

COMMUNITY_SYSTEM = """You write a short report about a cluster of related entities extracted from a set \
of research papers. Using only the entity and relationship descriptions given, write 3-5 sentences: what \
ties these entities together, the key claims and numbers mentioned, and which papers they come from. \
Start with a short title on its own line."""

GLOBAL_SYSTEM = """You answer a broad question about a collection of research papers using community \
reports, each summarising a cluster of related concepts from the papers. Synthesise across the reports; \
cite them as [C1], [C2]... Use only the reports. If they don't address the question, say exactly: \
"I couldn't find this in the selected sources." At most 8 sentences."""


class _Entity(BaseModel):
    name: str
    type: str = ""
    description: str = ""


class _Relation(BaseModel):
    source: str
    target: str
    description: str = ""


class _Extraction(BaseModel):
    entities: list[_Entity] = Field(default_factory=list)
    relations: list[_Relation] = Field(default_factory=list)


def norm_entity(name: str) -> str:
    n = re.sub(r"\s+", " ", (name or "").strip().lower())
    return re.sub(r"[\"'`]", "", n)


# ------------------------------------------------------------------ indexing
async def _active_chunks(notebook_id: str) -> list[dict]:
    import sqlite3

    from groundwork.retrieval.store import get_store

    db = sqlite3.connect(get_settings().data_dir / "groundwork.db")
    sids = [r[0] for r in db.execute(
        "select id from sources where notebook_id = ? and active_version > 0", (notebook_id,))]
    out = []
    for sid in sids:
        out += [c for c in await get_store().source_chunks(sid) if c.get("section_kind") != "references"]
    return out


async def extract_all(notebook_id: str, limit: int | None = None) -> dict[str, Any]:
    """Step 1, resumable. Returns counts and timing."""
    path = graph_dir() / "extractions.jsonl"
    done = set()
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            try:
                done.add(json.loads(line)["chunk_id"])
            except (json.JSONDecodeError, KeyError):
                continue
    chunks = [c for c in await _active_chunks(notebook_id) if c["id"] not in done][:limit]
    llm = chat_model(temperature=0, max_tokens=500, streaming=False)
    t0, failed = time.perf_counter(), 0
    with path.open("a", encoding="utf-8") as f:
        from groundwork.evals.memguard import wait_for_memory

        for i, c in enumerate(chunks, 1):
            await wait_for_memory(f"graph-extract:{i}")
            t1 = time.perf_counter()
            out = await structured(llm, [SystemMessage(EXTRACT_SYSTEM), HumanMessage(c["text"][:3000])], _Extraction)
            if out is None:
                failed += 1
                out = _Extraction()
            f.write(json.dumps({"chunk_id": c["id"], "source_id": c.get("source_id"), "title": c.get("title"),
                                "entities": [e.model_dump() for e in out.entities[:12]],
                                "relations": [r.model_dump() for r in out.relations[:20]],
                                "seconds": round(time.perf_counter() - t1, 2), "ok": out is not None}) + "\n")
            f.flush()
            if i % 10 == 0:
                log.info("graph.extract.progress", done=i, of=len(chunks), failed=failed,
                         eta_min=round((time.perf_counter() - t0) / i * (len(chunks) - i) / 60, 1))
    return {"extracted": len(chunks), "already_cached": len(done), "failed": failed,
            "seconds": round(time.perf_counter() - t0, 1)}


def build_graph() -> dict[str, Any]:
    """Steps 2-3: merge extractions into a graph and detect communities. Cheap, no LLM."""
    import networkx as nx
    from networkx.algorithms.community import louvain_communities

    rows = [json.loads(x) for x in (graph_dir() / "extractions.jsonl").read_text(encoding="utf-8").splitlines() if x]
    g = nx.Graph()
    for r in rows:
        names = {}
        for e in r["entities"]:
            n = norm_entity(e["name"])
            if len(n) < 2:
                continue
            names[n] = e
            if n not in g:
                g.add_node(n, label=e["name"], types=Counter(), descriptions=[], chunks=set(), sources=set())
            d = g.nodes[n]
            d["types"][e.get("type", "")] += 1
            if e.get("description") and len(d["descriptions"]) < 8:
                d["descriptions"].append(e["description"])
            d["chunks"].add(r["chunk_id"])
            d["sources"].add(r.get("title") or "")
        for rel in r["relations"]:
            a, b = norm_entity(rel["source"]), norm_entity(rel["target"])
            if a in g and b in g and a != b:
                if g.has_edge(a, b):
                    g[a][b]["weight"] += 1
                else:
                    g.add_edge(a, b, weight=1, descriptions=[])
                if rel.get("description") and len(g[a][b]["descriptions"]) < 4:
                    g[a][b]["descriptions"].append(rel["description"])
    comms = louvain_communities(g, weight="weight", seed=7) if g.number_of_edges() else []
    comms = sorted((c for c in comms if len(c) >= 3), key=len, reverse=True)
    data = {
        "nodes": {n: {"label": d["label"], "type": d["types"].most_common(1)[0][0] if d["types"] else "",
                      "descriptions": d["descriptions"], "chunks": sorted(d["chunks"]), "sources": sorted(d["sources"])}
                  for n, d in g.nodes(data=True)},
        "edges": [{"a": a, "b": b, "weight": d["weight"], "descriptions": d["descriptions"]}
                  for a, b, d in g.edges(data=True)],
        "communities": [sorted(c) for c in comms],
        "stats": {"chunks_extracted": len(rows), "failed_extractions": sum(not r.get("ok", True) for r in rows),
                  "entities": g.number_of_nodes(), "relations": g.number_of_edges(), "communities": len(comms),
                  "extract_seconds_total": round(sum(r.get("seconds", 0) for r in rows), 1)},
    }
    (graph_dir() / "graph.json").write_text(json.dumps(data), encoding="utf-8")
    load_graph.cache_clear()
    return data["stats"]


async def summarize_communities(top: int = 40) -> int:
    """Step 4: one LLM report per community (largest first), cached in communities.json."""
    data = load_graph()
    path = graph_dir() / "communities.json"
    cache = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    llm = chat_model(temperature=0.2, max_tokens=300, streaming=False)
    made = 0
    for i, members in enumerate(data["communities"][:top]):
        key = "|".join(members[:12])
        if key in cache:
            continue
        nodes = data["nodes"]
        member_set = set(members)
        lines = [f"- {nodes[m]['label']} ({nodes[m]['type']}): {'; '.join(nodes[m]['descriptions'][:2])} "
                 f"[papers: {', '.join(s[:40] for s in nodes[m]['sources'])}]" for m in members[:25]]
        rels = [f"- {nodes[e['a']]['label']} -- {nodes[e['b']]['label']}: {'; '.join(e['descriptions'][:1])}"
                for e in data["edges"] if e["a"] in member_set and e["b"] in member_set][:30]
        prompt = "Entities:\n" + "\n".join(lines) + "\nRelationships:\n" + "\n".join(rels)
        msg = await llm.ainvoke([SystemMessage(COMMUNITY_SYSTEM), HumanMessage(prompt)])
        cache[key] = {"index": i, "members": members, "report": str(msg.content).strip()}
        path.write_text(json.dumps(cache, indent=1), encoding="utf-8")
        made += 1
    return made


@lru_cache
def load_graph() -> dict[str, Any]:
    p = graph_dir() / "graph.json"
    if not p.exists():
        raise FileNotFoundError("no graph index; run `groundwork graph build`")
    return json.loads(p.read_text(encoding="utf-8"))


# ------------------------------------------------------------------ querying
def match_entities(question: str, max_entities: int = 8) -> list[str]:
    """Graph entities whose name appears in the question (longest names first, word-bounded)."""
    q = " " + norm_entity(question) + " "
    nodes = load_graph()["nodes"]
    hits = []
    for n in sorted(nodes, key=len, reverse=True):
        # skip "attention" when "multi-head attention" already matched
        bounded = len(n) >= 3 and re.search(rf"(?<![a-z0-9]){re.escape(n)}(?![a-z0-9])", q)
        if bounded and not any(n in h for h in hits):
            hits.append(n)
        if len(hits) >= max_entities:
            break
    return hits


def local_chunk_ranking(question: str) -> tuple[list[str], dict]:
    """Chunk ids ranked by graph evidence: direct mentions of matched entities, then 1-hop neighbours."""
    data = load_graph()
    nodes = data["nodes"]
    ents = match_entities(question)
    if not ents:
        return [], {"entities": []}
    adj: dict[str, list[tuple[str, int]]] = defaultdict(list)
    for e in data["edges"]:
        adj[e["a"]].append((e["b"], e["weight"]))
        adj[e["b"]].append((e["a"], e["weight"]))
    score: Counter = Counter()
    for n in ents:
        for c in nodes[n]["chunks"]:
            score[c] += 2.0
        for nb, w in sorted(adj[n], key=lambda x: -x[1])[:5]:
            for c in nodes[nb]["chunks"]:
                score[c] += 0.5 * min(w, 3)
    return [c for c, _ in score.most_common(30)], {"entities": [nodes[n]["label"] for n in ents]}


async def graph_local_search(question: str, flt: Any, cfg: Any) -> tuple[list, dict]:
    """Hybrid search fused (RRF) with the graph's chunk ranking. Same Candidate objects as the harness."""
    from groundwork.harness.search import rrf_fuse, search
    from groundwork.retrieval.store import Candidate, get_store

    hybrid, info = await search(question, flt, cfg)
    ranked_ids, ginfo = local_chunk_ranking(question)
    info.update({"graph": ginfo})
    if not ranked_ids:
        return hybrid, info
    have = {c.id: c for c in hybrid}
    missing = [i for i in ranked_ids if i not in have]
    if missing:
        pts = await get_store().client.retrieve(get_store().target, ids=missing, with_payload=True)
        for p in pts:
            if p.payload.get("active") and p.payload.get("section_kind") != "references":
                have[str(p.id)] = Candidate(id=str(p.id), text=p.payload["text"], payload=p.payload)
    graph_list = [have[i] for i in ranked_ids if i in have]
    return rrf_fuse([hybrid, graph_list], cfg.rrf_k, cfg.candidates), info


async def graph_global_answer(question: str, top: int = 6) -> dict[str, Any]:
    """Map-reduce lite: pick the community reports most similar to the question, answer from them."""
    import numpy as np

    from groundwork.retrieval.embeddings import dense_embedder

    path = graph_dir() / "communities.json"
    reports = list(json.loads(path.read_text(encoding="utf-8")).values()) if path.exists() else []
    if not reports:
        return {"answer": "", "reports": [], "error": "no community reports; run `groundwork graph build`"}
    emb = dense_embedder()
    qv = np.asarray(await emb.embed_query(question))
    rv = np.asarray(await emb.embed_documents([r["report"] for r in reports]))
    sims = rv @ qv / (np.linalg.norm(rv, axis=1) * np.linalg.norm(qv) + 1e-9)
    picked = [reports[i] for i in np.argsort(-sims)[:top]]
    ctx = "\n\n".join(f"[C{i + 1}] {r['report']}" for i, r in enumerate(picked))
    msg = await chat_model(streaming=False).ainvoke(
        [SystemMessage(GLOBAL_SYSTEM), HumanMessage(f"Community reports:\n{ctx}\n\nQuestion: {question}")])
    return {"answer": str(msg.content).strip(), "reports": [r["report"][:400] for r in picked]}


async def build(notebook_id: str, limit: int | None = None, top_communities: int = 40) -> dict[str, Any]:
    t0 = time.perf_counter()
    ex = await extract_all(notebook_id, limit)
    stats = build_graph()
    made = await summarize_communities(top_communities)
    stats.update(ex, community_reports_written=made, total_seconds=round(time.perf_counter() - t0, 1))
    (graph_dir() / "build_stats.json").write_text(json.dumps(stats, indent=1), encoding="utf-8")
    return stats


def main_build(limit: int | None) -> None:
    from groundwork.evals.runner import default_notebook

    async def _go():
        return await build(await default_notebook(), limit)

    print(json.dumps(asyncio.run(_go()), indent=1))
