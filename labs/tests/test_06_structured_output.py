from pydantic import BaseModel

LAB = "06_structured_output"


class Query(BaseModel):
    query: str
    top_k: int


def scripted(*replies):
    """A fake LLM that returns the given replies in order and records every prompt it saw."""
    seen = []
    it = iter(replies)
    def llm(prompt):
        seen.append(prompt)
        return next(it)
    llm.seen = seen
    return llm


def test_extract_json_handles_prose_and_fences(lab):
    assert lab.extract_json('Sure! ```json\n{"a": 1}\n``` hope that helps') == {"a": 1}
    assert lab.extract_json("no json here") is None
    assert lab.extract_json("{not valid json}") is None
    assert lab.extract_json("[1, 2]") is None, "a list is not a JSON object"


def test_valid_first_time_uses_one_call(lab):
    llm = scripted('{"query": "lora rank", "top_k": 5}')
    out, calls = lab.call_structured(llm, "rewrite", Query)
    assert out == Query(query="lora rank", top_k=5) and calls == 1


def test_repair_prompt_contains_the_error(lab):
    llm = scripted('{"query": "x", "top_k": "five"}', '{"query": "x", "top_k": 5}')
    out, calls = lab.call_structured(llm, "rewrite this", Query)
    assert out.top_k == 5 and calls == 2
    repair = llm.seen[1]
    assert "rewrite this" in repair, "the repair prompt must still contain the original task"
    assert "top_k" in repair, "the repair prompt must say what was wrong (the validation error)"


def test_gives_up_after_max_repairs_and_falls_back(lab):
    llm = scripted("nope", "still nope", "nope again", "never reached")
    fb = Query(query="original question", top_k=5)
    out, calls = lab.call_structured(llm, "rewrite", Query, max_repairs=2, fallback=fb)
    assert calls == 3, "1 call + at most 2 repairs"
    assert out == fb, "after the last failure, return the deterministic fallback instead of raising"


def test_no_fallback_returns_none(lab):
    out, calls = lab.call_structured(scripted("x", "y"), "p", Query, max_repairs=1)
    assert out is None and calls == 2
