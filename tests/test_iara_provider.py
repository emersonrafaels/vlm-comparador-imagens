"""O provedor IARA de libs/llm_gateway com um cliente falso: o que sai na requisição para cada modelo."""

import json
import tomllib
from pathlib import Path
from types import SimpleNamespace

import pytest
from llm_gateway import Request, TextPart
from llm_gateway.providers.iara import IaraProvider

from comparador.llm_schemas import SynthesisOut

GOOD = json.dumps({"headline": "h", "prompt_answer": "p", "key_points": [], "attention": []})
SETTINGS = tomllib.loads((Path(__file__).parents[1] / "config" / "settings.toml").read_text(encoding="utf-8"))["default"]
CATALOG = SETTINGS["llm"]["provider_options"]["iara"]["models"]
CLAUDE = [m for m in CATALOG["bedrock"] if m.startswith("claude")]


def sent_for(model: str) -> dict:
    sent = {}

    def create(**kwargs):
        sent.update(kwargs)
        return {"id": "1", "model": model, "choices": [{"finish_reason": "stop", "message": {"content": GOOD}}]}

    client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))
    resp = IaraProvider(client=client, models=CATALOG).generate(
        Request("t", "sistema", [TextPart("oi")], model, 16000, "medium", timeout_s=20), SynthesisOut
    )
    assert resp.obj.headline == "h"
    return sent


@pytest.mark.parametrize("model", [*CLAUDE, "bedrock/claude-opus-5-5", "gpt-4.1"])
def test_models_that_refuse_reasoning_effort_do_not_receive_it(model):
    assert not {"reasoning_effort", "thinking"} & sent_for(model).keys()


@pytest.mark.parametrize("model", ["gpt-5.5", "gpt-6.1-sol", "o3"])
def test_openai_reasoning_models_receive_the_effort(model):
    assert sent_for(model)["reasoning_effort"] == "medium"
