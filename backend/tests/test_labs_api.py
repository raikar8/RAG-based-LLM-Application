"""The hands-on labs API: path safety, save/reset, and grading through a real pytest subprocess."""

from __future__ import annotations

import shutil

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from groundwork.api import routes_labs
from groundwork.config import REPO_ROOT, get_settings


@pytest.fixture
def client(tmp_path, monkeypatch):
    labs = tmp_path / "labs"
    shutil.copytree(REPO_ROOT / "labs", labs, ignore=shutil.ignore_patterns("workspace", "__pycache__"))
    s = get_settings()
    monkeypatch.setattr(s, "labs_dir", labs)
    monkeypatch.setattr(s, "labs_enabled", True)
    app = FastAPI()
    app.include_router(routes_labs.router)
    return TestClient(app), labs


def test_lists_labs(client):
    c, _ = client
    body = c.get("/api/labs").json()
    assert body["enabled"] and len(body["labs"]) >= 13
    assert {"id": "04_rrf", "started": False, "modified": None} in body["labs"]


def test_rejects_path_tricks(client):
    c, _ = client
    for bad in ("..%2F..%2Fsecrets", "04_rrf.py", "nope", "99_missing"):
        assert c.get(f"/api/labs/{bad}").status_code == 404


def test_save_run_reset_cycle(client):
    c, labs = client
    lab = c.get("/api/labs/04_rrf").json()
    assert lab["started"] is False and "NotImplementedError" in lab["code"]

    stub = c.post("/api/labs/04_rrf/run", json={}).json()
    assert stub["status"] == "failed" and stub["passed"] == 0 and stub["total"] == 6
    assert "NotImplementedError" in stub["tests"][0]["message"]

    solution = c.get("/api/labs/04_rrf/solution").json()["code"]
    done = c.post("/api/labs/04_rrf/run", json={"code": solution}).json()
    assert done["status"] == "passed" and done["passed"] == done["total"] == 6
    assert (labs / "workspace" / "04_rrf.py").read_text(encoding="utf-8") == solution

    broken = c.post("/api/labs/04_rrf/run", json={"code": "def rrf(:\n"}).json()
    assert broken["status"] == "error", "a syntax error is reported as an error, not as failed checks"
    assert "SyntaxError" in broken["tests"][0]["message"] + broken["output"]

    c.post("/api/labs/04_rrf/reset")
    assert c.get("/api/labs/04_rrf").json()["started"] is False


def test_off_in_prod(client, monkeypatch):
    c, _ = client
    s = get_settings()
    monkeypatch.setattr(s, "labs_enabled", None)
    monkeypatch.setattr(s, "env", "prod")
    assert c.get("/api/labs").json() == {"enabled": False, "labs": []}
    assert c.get("/api/labs/04_rrf").status_code == 403
    assert c.post("/api/labs/04_rrf/run", json={}).status_code == 403
