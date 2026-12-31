"""Ponta a ponta pela API, com o provedor simulado ou um provedor falso no lugar do modelo."""

import threading
import time

import pytest
from conftest import jpeg, scene
from fastapi.testclient import TestClient
from llm_gateway import ImagePart, ProviderError, ProviderResponse, TextPart, Usage

from comparador import llm_schemas as s
from comparador.api import create_app
from comparador.llm import LlmClient
from comparador.models import Run
from comparador.runs import RunManager
from comparador.simulated import SimulatedProvider
from comparador.store import Store

BOX = (400, 300, 520, 400)


def photos(n=2):
    return [("files", (f"foto{i}.jpg", jpeg(scene(i // 2 + 1, BOX if i % 2 else None)), "image/jpeg")) for i in range(n)]


def wait(api, run_id):
    for _ in range(300):
        run = api.get(f"/api/runs/{run_id}").json()
        if run["status"] != "running":
            return run
        time.sleep(0.05)
    raise AssertionError("a análise não terminou")


def analyze(api, cid, **body):
    r = api.post(f"/api/comparisons/{cid}/runs", json={"prompt": "O que mudou?", **body})
    assert r.status_code == 200, r.text
    return wait(api, r.json()["id"])


@pytest.fixture
def api(cfg):
    return TestClient(create_app(cfg))


class Fake(SimulatedProvider):
    """Guarda as requisições e deixa o teste trocar a resposta de cada tarefa."""

    def __init__(self, **answers):
        self.requests, self.answers = [], answers

    def generate(self, req, output):
        self.requests.append(req)
        if answer := self.answers.get(req.task):
            obj = answer(req)
            return ProviderResponse(obj=obj, usage=Usage(1000, 200), resolved_model=req.model)
        r = super().generate(req, output)
        r.usage = Usage(1000, 200)
        return r


@pytest.fixture
def with_fake(cfg, monkeypatch):
    """API no modo real (custos, credencial), com o provedor falso."""

    def build(**answers):
        cfg.execution.mode = "api"
        monkeypatch.setenv("ANTHROPIC_API_KEY", "teste")
        fake = Fake(**answers)
        manager = RunManager(cfg, Store(cfg.data_dir), lambda c, e, r: LlmClient(c, e, r, instances={"anthropic": fake}))
        return TestClient(create_app(cfg, manager)), fake

    return build


def test_two_images_from_upload_to_result(api):
    c = api.post("/api/comparisons", files=photos(), data={"title": "Porta"}).json()
    assert c["title"] == "Porta" and len(c["images"]) == 2
    run = analyze(api, c["id"])
    assert run["status"] == "done" and run["mode"] == "simulated" and run["cost_usd"] == 0
    (pair,) = run["pairs"]
    box = pair["analysis"]["changes"][0]["before_box"]
    assert box["x"] < 0.5 < box["x"] + box["w"] and box["y"] < 0.52 < box["y"] + box["h"]  # em volta do objeto novo
    assert pair["diff"]["aligned"] and run["synthesis"] is None
    assert (
        api.get(f"/api/comparisons/{c['id']}/files/pairs/{pair['diff']['heatmap_file']}").headers["content-type"] == "image/png"
    )
    (summary,) = api.get("/api/comparisons").json()
    assert summary["n_runs"] == 1 and summary["last"]["n_changes"] == len(pair["analysis"]["changes"])


def test_many_images_are_paired_by_the_model_and_consolidated(with_fake):
    def pairing(_):
        item = {"subject": "Porta", "reason": "mesma porta", "basis": "visual", "confidence": "high"}
        return s.PairingOut(
            pairs=[
                s.PairingItem(before_image=4, after_image=1, **item),
                s.PairingItem(before_image=4, after_image=1, **item),  # repetido
                s.PairingItem(before_image=2, after_image=99, **item),  # imagem que não existe
                s.PairingItem(before_image=2, after_image=3, **item),
            ],
            unpaired=[],
        )

    api, fake = with_fake(pairing=pairing)
    c = api.post("/api/comparisons", files=photos(5)).json()
    run = analyze(api, c["id"], main_model="claude-opus-5-6")
    assert [(p["spec"]["before"], p["spec"]["after"]) for p in run["pairs"]] == [("img04", "img01"), ("img02", "img03")]
    assert [u["image"] for u in run["unpaired"]] == ["img05"]
    assert run["synthesis"]["key_points"][0]["pairs"] == [1, 2]
    assert sorted(x["task"] for x in run["calls"]) == ["compare", "compare", "pairing", "synthesis"]
    # 2 comparações no Opus (4/20 por milhão) + pares e síntese no Sonnet (2/10)
    assert run["cost_usd"] == pytest.approx(2 * (0.004 + 0.004) + 2 * (0.002 + 0.002))
    pairing_request = next(r for r in fake.requests if r.task == "pairing")
    assert sum(isinstance(p, ImagePart) for p in pairing_request.parts) == 5


def test_model_receives_before_then_after_with_sizes_and_the_prompt(with_fake):
    api, fake = with_fake()
    c = api.post("/api/comparisons", files=photos()).json()
    analyze(api, c["id"], prompt="Trocaram a fechadura?")
    parts = fake.requests[0].parts
    assert [type(p) for p in parts] == [TextPart, ImagePart, TextPart, ImagePart, TextPart]
    assert parts[0].text == "Imagem ANTES (900 x 675 pixels)" and parts[2].text.startswith("Imagem DEPOIS")
    assert "Trocaram a fechadura?" in parts[4].text


def test_manual_pairs_are_respected_and_validated(api):
    c = api.post("/api/comparisons", files=photos(4)).json()
    run = analyze(api, c["id"], pairing="manual", pairs=[{"before": "img03", "after": "img04"}])
    assert [p["spec"]["before"] for p in run["pairs"]] == ["img03"] and len(run["unpaired"]) == 2
    url = f"/api/comparisons/{c['id']}/runs"
    for pairs in ([], [{"before": "img01", "after": "img01"}], [{"before": "img01", "after": "xx"}]):
        assert api.post(url, json={"prompt": "o que mudou", "pairing": "manual", "pairs": pairs}).status_code == 409


def test_one_failed_pair_does_not_stop_the_others(with_fake):
    calls = []

    def compare(req):
        calls.append(req)
        if "img" not in req.parts[-1].text and len(calls) == 1:
            raise ProviderError("caiu")
        return SimulatedProvider().generate(req, s.PairOut).obj

    api, _ = with_fake(compare=compare)
    c = api.post("/api/comparisons", files=photos(4)).json()
    run = analyze(api, c["id"], pairing="sequence")
    assert run["status"] == "done" and sorted(p["status"] for p in run["pairs"]) == ["done", "error"]
    assert "caiu" in next(p["error"] for p in run["pairs"] if p["error"])


def test_all_pairs_failing_is_an_error_with_the_reason(with_fake):
    def compare(_):
        raise ProviderError("chave inválida")

    api, _ = with_fake(compare=compare)
    c = api.post("/api/comparisons", files=photos()).json()
    run = analyze(api, c["id"])
    assert run["status"] == "error" and "chave inválida" in run["error"]


def test_truncated_answer_is_retried_with_more_room(with_fake, cfg):
    def compare(req):
        if req.max_tokens == cfg.llm.max_tokens:
            raise ProviderError("cortada", truncated=True)
        return SimulatedProvider().generate(req, s.PairOut).obj

    api, fake = with_fake(compare=compare)
    c = api.post("/api/comparisons", files=photos()).json()
    assert analyze(api, c["id"])["status"] == "done"
    assert [r.max_tokens for r in fake.requests] == [16000, 32000]


def test_missing_credential_and_bad_requests(cfg):
    cfg.execution.mode = "api"
    api = TestClient(create_app(cfg))
    assert api.get("/api/config").json()["api_available"] is False
    c = api.post("/api/comparisons", files=photos()).json()
    r = api.post(f"/api/comparisons/{c['id']}/runs", json={"prompt": "o que mudou"})
    assert r.status_code == 409 and "credencial" in r.json()["detail"]
    assert api.post("/api/comparisons", files=photos(1)).status_code == 400
    assert len(api.get("/api/comparisons").json()) == 1  # o envio recusado não deixa resto
    assert len(list((Store(cfg.data_dir).folder).iterdir())) == 1


def test_delete_removes_everything_and_files_stay_inside_the_folder(api, cfg):
    c = api.post("/api/comparisons", files=photos()).json()
    analyze(api, c["id"])
    base = f"/api/comparisons/{c['id']}"
    assert api.get(f"{base}/files/images/img01.jpg").status_code == 200
    assert api.get(f"{base}/files/images/..%5C..%5C..%5Ccomparador.db").status_code == 404
    assert api.delete(base).status_code == 204
    assert api.get(base).status_code == 404 and api.get("/api/metrics").json()["runs"] == 0
    assert list(Store(cfg.data_dir).folder.iterdir()) == []


@pytest.mark.parametrize("action", ["cancel", "delete"])
def test_stopping_in_the_middle_of_a_run(with_fake, cfg, action):
    cfg.pipeline.parallel_pairs = 1
    first, release, calls = threading.Event(), threading.Event(), []

    def compare(req):
        calls.append(req)
        first.set()
        assert release.wait(10)
        return SimulatedProvider().generate(req, s.PairOut).obj

    api, _ = with_fake(compare=compare)
    c = api.post("/api/comparisons", files=photos(4)).json()
    url = f"/api/comparisons/{c['id']}"
    body = {"prompt": "o que mudou", "pairing": "sequence"}
    run = api.post(f"{url}/runs", json=body).json()
    assert first.wait(10)
    assert api.post(f"{url}/runs", json=body).status_code == 409  # uma por vez
    if action == "cancel":
        api.post(f"/api/runs/{run['id']}/cancel")
        release.set()
        run = wait(api, run["id"])
        assert run["status"] == "canceled" and [p["status"] for p in run["pairs"]] == ["done", "error"]
    else:
        assert api.delete(url).status_code == 204
        release.set()
        for t in threading.enumerate():
            if t.name.startswith("run-"):
                t.join(10)
        assert api.get(f"/api/runs/{run['id']}").status_code == 404  # não volta ao banco
        assert list(Store(cfg.data_dir).folder.iterdir()) == []
    assert len(calls) == 1  # o segundo par nem chega ao modelo


def test_run_interrupted_by_a_restart_is_closed(api, cfg):
    c = api.post("/api/comparisons", files=photos()).json()
    run = analyze(api, c["id"])
    store = Store(cfg.data_dir)
    store.save_run(Run(**{**run, "status": "running"}))
    again = TestClient(create_app(cfg))
    assert again.get(f"/api/runs/{run['id']}").json()["status"] == "error"


def test_api_key_never_reaches_the_panel(cfg, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-segredo")
    assert "sk-segredo" not in TestClient(create_app(cfg)).get("/api/config").text
