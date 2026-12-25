"""Loads the lab module under test.

Which copy is tested is chosen by the LAB_TARGET environment variable:
  workspace (default)  your own edits, in labs/workspace/ (the app creates it from the starter)
  solutions            the reference solutions (CI runs these, so the tests themselves stay correct)
  starters             the untouched stubs (they must fail: proves the tests test something)
"""

from __future__ import annotations

import importlib.util
import os
import sys
from pathlib import Path

import pytest

LABS = Path(__file__).resolve().parents[1]


def _target_dir() -> Path:
    target = os.environ.get("LAB_TARGET", "workspace")
    if target not in {"workspace", "solutions", "starters"}:
        raise pytest.UsageError(f"LAB_TARGET must be workspace, solutions or starters, not {target!r}")
    return LABS / target


@pytest.fixture(scope="module")
def lab(request):
    name = request.module.LAB  # e.g. "01_attention"
    path = _target_dir() / f"{name}.py"
    if not path.exists():
        pytest.fail(f"{path} does not exist. Open the lab in the app (it copies the starter), "
                    f"or copy labs/starters/{name}.py to labs/workspace/.", pytrace=False)
    spec = importlib.util.spec_from_file_location(f"lab_{name}", path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module
