"""Lab 06: reliable structured output from an unreliable model: parse, validate, repair, fall back.

`llm` is any callable taking a prompt string and returning the model's text. Small local models often wrap
JSON in prose or code fences, or return fields of the wrong type, so the harness must cope.
Run the checks from the app, or: LAB_TARGET=workspace pytest labs/tests/test_06_structured_output.py
"""

from __future__ import annotations

import json  # noqa: F401
import re
from collections.abc import Callable
from typing import TypeVar

from pydantic import BaseModel, ValidationError  # noqa: F401

T = TypeVar("T", bound=BaseModel)

_OBJ = re.compile(r"\{.*\}", re.S)


def extract_json(text: str) -> dict | None:
    """Return the first {...} span in `text` parsed as a JSON object, or None if there is none or it's invalid.
    (Greedy match from the first '{' to the last '}' is good enough for one object per reply.)"""
    # TODO: search with _OBJ, json.loads the match, return it only if it's a dict; None on any failure.
    raise NotImplementedError("extract_json")


def call_structured(llm: Callable[[str], str], prompt: str, schema: type[T], *, max_repairs: int = 2,
                    fallback: T | None = None) -> tuple[T | None, int]:
    """Ask for JSON matching `schema`. Returns (result, number_of_llm_calls).

    1. Call llm(prompt). Extract JSON and validate it with schema.model_validate.
    2. On failure, call again with a repair prompt that contains the original prompt AND the error, e.g.
         prompt + "\n\nYour previous reply was invalid: <error>. Reply with only a JSON object matching the schema."
       Do this at most `max_repairs` times (so at most 1 + max_repairs calls in total).
    3. If every attempt fails, return (fallback, calls). Never raise.
    """
    # TODO: loop 1 + max_repairs times; catch ValidationError; put the error text into the repair prompt.
    raise NotImplementedError("call_structured")
