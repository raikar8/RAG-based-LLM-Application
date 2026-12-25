"""Hands-on labs: load, save, reset and auto-grade the learner's exercise files.

Each lab is three files under labs/: starters/<id>.py (the stub), solutions/<id>.py (the reference) and
tests/test_<id>.py (the checks). The learner's copy lives in labs/workspace/<id>.py (git-ignored).

Grading runs pytest in a subprocess with LAB_TARGET=workspace, a timeout, and one run at a time.
This executes the learner's own code on this machine, which is why labs are off when GW_ENV=prod.
"""

from __future__ import annotations

import asyncio
import os
import re
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
from pathlib import Path

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from groundwork.config import get_settings

router = APIRouter(prefix="/api/labs", tags=["labs"])

_ID = re.compile(r"^\d{2}_[a-z0-9_]+$")
_RUN_LOCK = asyncio.Lock()  # one grading run at a time: keeps memory predictable on a laptop
MAX_CODE_BYTES = 100_000


class LabCodeIn(BaseModel):
    code: str = Field(max_length=MAX_CODE_BYTES)


class LabRunIn(BaseModel):
    code: str | None = Field(default=None, max_length=MAX_CODE_BYTES)


def _root() -> Path:
    s = get_settings()
    if not s.labs_on:
        raise HTTPException(403, "Hands-on labs are turned off (GW_ENV=prod). They run your code, so they are "
                                 "a local feature: start the API in dev mode, or set GW_LABS_ENABLED=true.")
    if not (s.labs_dir / "starters").is_dir():
        raise HTTPException(503, f"Labs folder not found at {s.labs_dir}.")
    return s.labs_dir


def _paths(lab_id: str) -> dict[str, Path]:
    if not _ID.match(lab_id):
        raise HTTPException(404, "Unknown lab.")
    root = _root()
    p = {
        "starter": root / "starters" / f"{lab_id}.py",
        "solution": root / "solutions" / f"{lab_id}.py",
        "tests": root / "tests" / f"test_{lab_id}.py",
        "workspace": root / "workspace" / f"{lab_id}.py",
    }
    if not p["starter"].exists() or not p["tests"].exists():
        raise HTTPException(404, "Unknown lab.")
    return p


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def _write_workspace(p: dict[str, Path], code: str) -> None:
    p["workspace"].parent.mkdir(parents=True, exist_ok=True)
    p["workspace"].write_text(code, encoding="utf-8", newline="\n")


@router.get("")
async def list_labs():
    s = get_settings()
    if not s.labs_on or not (s.labs_dir / "starters").is_dir():
        return {"enabled": False, "labs": []}
    labs = []
    for f in sorted((s.labs_dir / "starters").glob("*.py")):
        w = s.labs_dir / "workspace" / f.name
        labs.append({"id": f.stem, "started": w.exists(), "modified": w.stat().st_mtime if w.exists() else None})
    return {"enabled": True, "labs": labs}


@router.get("/{lab_id}")
async def get_lab(lab_id: str):
    p = _paths(lab_id)
    started = p["workspace"].exists()
    return {
        "id": lab_id,
        "code": _read(p["workspace"] if started else p["starter"]),
        "starter": _read(p["starter"]),
        "tests": _read(p["tests"]),
        "started": started,
    }


@router.put("/{lab_id}")
async def save_lab(lab_id: str, body: LabCodeIn):
    p = _paths(lab_id)
    _write_workspace(p, body.code)
    return {"saved": True}


@router.post("/{lab_id}/reset")
async def reset_lab(lab_id: str):
    p = _paths(lab_id)
    p["workspace"].unlink(missing_ok=True)
    return {"code": _read(p["starter"])}


@router.get("/{lab_id}/solution")
async def lab_solution(lab_id: str):
    p = _paths(lab_id)
    return {"code": _read(p["solution"])}


def _parse_junit(xml_path: Path) -> list[dict]:
    tests = []
    for case in ET.parse(xml_path).getroot().iter("testcase"):
        status, message = "passed", ""
        for tag in ("failure", "error"):
            el = case.find(tag)
            if el is not None:
                status = "failed" if tag == "failure" else "error"
                message = (el.get("message") or el.text or "").strip()
        if case.find("skipped") is not None:
            status = "skipped"
        tests.append({
            "name": case.get("name", ""),
            "status": status,
            "message": message[:600],
            "ms": round(float(case.get("time") or 0) * 1000, 1),
        })
    return tests


@router.post("/{lab_id}/run")
async def run_lab(lab_id: str, body: LabRunIn):
    p = _paths(lab_id)
    if body.code is not None:
        _write_workspace(p, body.code)
    elif not p["workspace"].exists():
        _write_workspace(p, _read(p["starter"]))
    root = p["starter"].parents[1]
    timeout = get_settings().labs_timeout_s
    if _RUN_LOCK.locked():
        raise HTTPException(429, "Another lab is being checked. Try again in a moment.")
    async with _RUN_LOCK:
        with tempfile.TemporaryDirectory() as tmp:
            junit = Path(tmp) / "result.xml"
            env = {**os.environ, "LAB_TARGET": "workspace", "PYTHONIOENCODING": "utf-8", "PYTHONDONTWRITEBYTECODE": "1"}
            t0 = time.perf_counter()
            proc = await asyncio.create_subprocess_exec(
                sys.executable, "-m", "pytest", "-q", "-c", str(root / "pytest.ini"), str(p["tests"]),
                f"--junitxml={junit}", "--tb=line",
                cwd=str(root), env=env, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
            )
            try:
                out, _ = await asyncio.wait_for(proc.communicate(), timeout=timeout)
            except TimeoutError:
                proc.kill()
                await proc.wait()
                return {"status": "timeout", "passed": 0, "total": 0, "tests": [],
                        "output": f"Stopped after {timeout:.0f} s. Look for an infinite loop.",
                        "ms": round((time.perf_counter() - t0) * 1000)}
            ms = round((time.perf_counter() - t0) * 1000)
            output = out.decode("utf-8", errors="replace")
            if not junit.exists():  # pytest itself failed: e.g. not installed
                return {"status": "error", "passed": 0, "total": 0, "tests": [], "output": output[-4000:], "ms": ms}
            tests = _parse_junit(junit)
    passed = sum(t["status"] == "passed" for t in tests)
    status = "passed" if tests and passed == len(tests) else "failed"
    if not tests or all(t["status"] == "error" for t in tests):
        status = "error"  # the file didn't load (e.g. a syntax error): every test errors in the fixture
    return {"status": status, "passed": passed, "total": len(tests), "tests": tests,
            "output": output[-4000:], "ms": ms}
