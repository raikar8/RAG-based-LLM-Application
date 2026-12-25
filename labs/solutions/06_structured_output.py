"""Lab 06: reliable structured output from an unreliable model: parse, validate, repair, fall back.

`llm` is any callable taking a prompt string and returning the model's text. Small local models often wrap
JSON in prose or code fences, or return fields of the wrong type, so the harness must cope.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from typing import TypeVar

from pydantic import BaseModel, ValidationError

T = TypeVar("T", bound=BaseModel)

_OBJ = re.compile(r"\{.*\}", re.S)


def extract_json(text: str) -> dict | None:
    """Return the first {...} span in `text` parsed as a JSON object, or None if there is none or it's invalid.
    (Greedy match from the first '{' to the last '}' is good enough for one object per reply.)"""
    m = _OBJ.search(text or "")
    if not m:
        return None
    try:
        obj = json.loads(m.group(0))
    except json.JSONDecodeError:
        return None
    return obj if isinstance(obj, dict) else None


def call_structured(llm: Callable[[str], str], prompt: str, schema: type[T], *, max_repairs: int = 2,
                    fallback: T | None = None) -> tuple[T | None, int]:
    """Ask for JSON matching `schema`. Returns (result, number_of_llm_calls).

    1. Call llm(prompt). Extract JSON and validate it with schema.model_validate.
    2. On failure, call again with a repair prompt that contains the original prompt AND the error, e.g.
         prompt + "\n\nYour previous reply was invalid: <error>. Reply with only a JSON object matching the schema."
       Do this at most `max_repairs` times (so at most 1 + max_repairs calls in total).
    3. If every attempt fails, return (fallback, calls). Never raise.
    """
    calls = 0
    current = prompt
    for _ in range(1 + max_repairs):
        calls += 1
        reply = llm(current)
        obj = extract_json(reply)
        if obj is None:
            error = "no JSON object found"
        else:
            try:
                return schema.model_validate(obj), calls
            except ValidationError as e:
                error = "; ".join(f"{'.'.join(map(str, x['loc']))}: {x['msg']}" for x in e.errors())
        current = (f"{prompt}\n\nYour previous reply was invalid: {error}. "
                   "Reply with only a JSON object matching the schema.")
    return fallback, calls
