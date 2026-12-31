"""O provedor Anthropic de libs/llm_gateway com um servidor local falso: o que sai na requisição e como cada parada é tratada."""

import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread

import anthropic
import pytest
from llm_gateway import ImagePart, ProviderError, Request, TextPart
from llm_gateway.providers.anthropic import AnthropicProvider

from comparador.llm_schemas import SynthesisOut

GOOD = {"headline": "h", "prompt_answer": "p", "key_points": [], "attention": []}


def run(text, stop="end_turn"):
    sent = {}

    def create(body):
        sent.update(body)
        return {
            "id": "msg_1", "type": "message", "role": "assistant", "model": "claude-opus-5-6", "stop_reason": stop,
            "stop_sequence": None, "content": [{"type": "text", "text": text}] if text else [],
            "usage": {"input_tokens": 10, "output_tokens": 5},
        }  # fmt: skip

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["content-length"])))
            data = json.dumps(create(body)).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *_):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        client = anthropic.Anthropic(api_key="x", base_url=f"http://127.0.0.1:{server.server_port}", max_retries=0)
        req = Request("t", "sistema", [TextPart("oi"), ImagePart(b"abc")], "claude-opus-5-6", 16000, "medium", timeout_s=20)
        return AnthropicProvider(client=client).generate(req, SynthesisOut), sent
    finally:
        server.shutdown()


def test_request_has_images_schema_and_effort():
    resp, sent = run(json.dumps(GOOD))
    assert resp.obj.headline == "h" and resp.usage.input == 10
    assert [b["type"] for b in sent["messages"][0]["content"]] == ["text", "image"]
    assert sent["output_config"]["effort"] == "medium" and sent["output_config"]["format"]["type"] == "json_schema"


@pytest.mark.parametrize(
    ("text", "stop", "transient", "truncated"),
    [
        ('{"headline": "h", "pro', "max_tokens", False, True),
        ("", "refusal", True, False),
        ("", "schema_enforcement_failed", True, False),
    ],
)
def test_unusable_answers_become_provider_errors(text, stop, transient, truncated):
    with pytest.raises(ProviderError) as e:
        run(text, stop)
    assert (e.value.transient, e.value.truncated) == (transient, truncated)
