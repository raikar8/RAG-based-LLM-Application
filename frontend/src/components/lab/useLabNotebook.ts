"use client";

import { useEffect, useState } from "react";
import { api, Notebook, Source } from "@/lib/api";

/** Picks the notebook the lab widgets run against (remembered across lessons). */
export function useLabNotebook() {
  const [notebooks, setNotebooks] = useState<Notebook[] | null>(null);
  const [id, setId] = useState<string | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.notebooks().then((list) => {
      setNotebooks(list);
      const saved = localStorage.getItem("gw-lab-notebook");
      const pick = list.find((n) => n.id === saved) ?? [...list].sort((a, b) => b.ready_count - a.ready_count)[0];
      setId(pick?.id ?? null);
    }).catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!id) return;
    localStorage.setItem("gw-lab-notebook", id);
    api.notebook(id).then((n) => setSources(n.sources || [])).catch(() => setSources([]));
  }, [id]);

  return { notebooks, id, setId, sources, ready: sources.filter((s) => s.searchable), error };
}
