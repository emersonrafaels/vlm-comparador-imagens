"""llm_gateway sozinho: importa e funciona sem nada do Atest.AI no caminho de import."""

import subprocess
import sys
from pathlib import Path

SRC = Path(__file__).resolve().parents[1] / "src"

SCRIPT = """
import sys
from pydantic import BaseModel
import llm_gateway as g
from llm_gateway.contract import Provider, ProviderResponse, Usage

class Out(BaseModel):
    answer: str

class Echo(Provider):
    name = "echo"
    def generate(self, req, output):
        return ProviderResponse(obj=output(answer=req.parts[0].text), usage=Usage(1, 1), resolved_model=req.model)

g.register("echo", lambda **kw: Echo())
prov, model = g.split_model("echo:m1")
r = g.get(prov).generate(g.Request(task="t", system="", parts=[g.TextPart("oi")], model=model, max_tokens=10), Out)
assert r.obj.answer == "oi" and r.resolved_model == "m1"
assert not any(m == "atest" or m.startswith("atest.") for m in sys.modules)
print("ok")
"""


def test_gateway_runs_without_the_app():
    out = subprocess.run(
        [sys.executable, "-I", "-c", f"import sys; sys.path.insert(0, {str(SRC)!r}); " + SCRIPT],
        capture_output=True,
        text=True,
        cwd=SRC,
    )
    assert out.returncode == 0, out.stderr
    assert out.stdout.strip() == "ok"
