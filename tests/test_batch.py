"""Backtest: da pasta de PDFs à base em Excel, com falhas, parada, retomada reinício, acompanhamento e rodadas."""

import io
import json
import threading
import time

import pytest
from conftest import jpeg, scene
from fastapi.testclient import TestClient
from llm_gateway import ProviderError, ProviderResponse, Usage
from llm_gateway.client import DiskCache
from openpyxl import load_workbook
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

from comparador.api import create_app
from comparador.batch import BatchManager, BatchRequest
from comparador.ingest import photo_order
from comparador.llm import LlmClient
from comparador.models import Batch, PairAnalysis, PairResult, PairSpec, Run, overall_service
from comparador.runs import RunManager
from comparador.simulated import SimulatedProvider
from comparador.store import Store


def report(places=1, seed=1) -> bytes:
    """PDF com `places` pares, legendados, um por página."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(595, 842))
    for k in range(places):
        for x, name, extra in ((40, "Antes", None), (320, "Depois", (400, 300, 520, 400))):
            c.drawImage(ImageReader(io.BytesIO(jpeg(scene(seed + k, extra)))), x, 500, 220, 165)
            c.drawString(x, 485, f"{name}: local {k + 1}")
        c.showPage()
    c.save()
    return buf.getvalue()


class Fake(SimulatedProvider):
    """Provedor simulado que o teste faz falhar, esperar ou dar outro parecer."""

    def __init__(self):
        self.calls, self.broken, self.service, self.title = 0, False, "executed", "Pintura nova"
        self.gate = threading.Event()
        self.gate.set()

    def generate(self, req, output):
        assert self.gate.wait(20)
        if req.task != "compare":
            r = super().generate(req, output)
            r.usage = Usage(100, 20)
            return r
        self.calls += 1
        if self.broken:
            raise ProviderError("modelo fora do ar", transient=False)
        obj = super().generate(req, output).obj
        obj.service, obj.service_reason = self.service, "A parede está pintada."
        obj.pending = ["Falta o rodapé"] if self.service == "partial" else []
        obj.changes[0].title = self.title
        obj.changes[0].confidence = "high"
        for c in obj.changes[1:]:
            c.relevance = "low"
        return ProviderResponse(obj=obj, usage=Usage(1000, 200), resolved_model=req.model)


@pytest.fixture
def fake(cfg, monkeypatch):
    cfg.execution.mode = "api"
    cfg.pipeline.parallel_pdfs = 1
    monkeypatch.setenv("ANTHROPIC_API_KEY", "teste")
    return Fake()


def app(cfg, fake):
    return TestClient(
        create_app(cfg, RunManager(cfg, Store(cfg.data_dir), lambda c, e, r: LlmClient(c, e, r, instances={"anthropic": fake})))
    )


@pytest.fixture
def api(cfg, fake):
    return app(cfg, fake)


def send(api, *files) -> str:
    """Abre um backtest com (caminho, conteúdo); devolve o endereço dele."""
    r = api.post("/api/batches", json={"title": "Agências", "prompt": "O serviço foi executado?"})
    assert r.status_code == 200, r.text
    url = f"/api/batches/{r.json()['id']}"
    for path, data in files:
        r = api.post(f"{url}/files", files={"file": ("x.pdf", data)}, data={"path": path})
        assert r.status_code == 200, r.text
    return url


def until(check, seconds=20):
    for _ in range(seconds * 20):
        if value := check():
            return value
        time.sleep(0.05)
    raise AssertionError("não aconteceu a tempo")


def wait(api, url):
    return until(lambda: (b := api.get(url).json())["status"] not in ("running", "stopping") and b)


def run(api, url, action="start"):
    r = api.post(f"{url}/{action}")
    assert r.status_code == 200, r.text
    return wait(api, url)


def sheets(api, url):
    r = api.get(f"{url}/results.xlsx")
    assert r.status_code == 200
    return load_workbook(io.BytesIO(r.content))


def test_folder_becomes_results_and_spreadsheet(api, fake, cfg):
    fake.title = "=HYPERLINK(1)"
    url = send(api, ("sul/b.pdf", report(2)), ("../../a.pdf", report(1)), ("ruim.pdf", b"texto"), ("vazio.pdf", report(0)))
    b = run(api, url)
    assert b["status"] == "done"
    items = {i["file"]: i for i in b["items"]}
    assert [i["file"] for i in b["items"]] == ["a.pdf", "ruim.pdf", "vazio.pdf", "b.pdf"]  # por pasta e nome
    assert items["b.pdf"]["folder"] == "sul" and items["a.pdf"]["folder"] == ""
    assert items["ruim.pdf"]["status"] == items["vazio.pdf"]["status"] == "error" and items["vazio.pdf"]["error"]
    result = items["b.pdf"]["result"]
    assert result["service"] == "executed" and len(result["groups"]) == 2 and result["review"] == []
    assert [g["service"] for g in result["groups"]] == ["executed"] * 2 and items["b.pdf"]["cost_brl"] > 0

    # cada PDF abre como uma comparação comum, mas fora da lista de avulsas
    assert api.get("/api/comparisons").json() == []
    c = api.get(f"/api/comparisons/{items['b.pdf']['comparison_id']}").json()
    assert c["batch_id"] == b["id"] and c["title"] == "b" and c["runs"][0]["status"] == "done"
    # só fica guardado o PDF que não deu para ler, para tentar de novo
    assert len(list((Store(cfg.data_dir).batches_folder / b["id"]).glob("*.pdf"))) == 1

    wb = sheets(api, url)
    assert wb.sheetnames == ["Resumo", "Relatórios", "Grupos", "Mudanças"]
    rows = list(wb["Relatórios"].values)
    assert len(rows) == 5 and [r[1] for r in rows[1:]] == ["a.pdf", "ruim.pdf", "vazio.pdf", "b.pdf"]
    assert rows[1][4] == "Executado" and rows[2][3] == "Falhou" and rows[2][-1]
    assert wb["Grupos"].max_row == 1 + 3
    cell = wb["Mudanças"]["E2"]
    assert cell.value == "=HYPERLINK(1)" and cell.data_type == "s"  # texto, não fórmula
    summary = api.get("/api/batches").json()[0]
    assert (summary["n_done"], summary["n_errors"], summary["services"]) == (2, 2, {"executed": 2})


def test_stop_and_continue_runs_only_what_is_missing(api, fake):
    fake.gate.clear()
    url = send(api, *((f"{n}.pdf", report(1, n)) for n in range(3)))
    api.post(f"{url}/start")
    until(lambda: api.get(url).json()["items"][0]["comparison_id"])
    assert api.post(f"{url}/start").status_code == 409
    other = send(api, ("z.pdf", report()))
    assert "outra" in api.post(f"{other}/start").json()["detail"]
    assert api.post(f"{url}/cancel").json()["status"] == "stopping"
    fake.gate.set()
    b = wait(api, url)
    assert b["status"] == "canceled" and [i["status"] for i in b["items"]] == ["done", "queued", "queued"]
    assert sheets(api, url)["Resumo"]["A1"].value == "BASE PARCIAL"
    b = run(api, url)
    assert b["status"] == "done" and fake.calls == 3


def test_retry_redoes_only_the_failures(api, fake):
    url = send(api, ("a.pdf", report(1, 1)), ("b.pdf", report(1, 5)), ("ruim.pdf", b"nada"))
    fake.broken = True
    b = run(api, url)
    assert [i["status"] for i in b["items"]] == ["error"] * 3 and "fora do ar" in b["items"][0]["error"]
    fake.broken, before = False, fake.calls
    b = run(api, url, "retry")
    assert [i["refused"] for i in b["items"]] == [False, False, True]
    assert [i["status"] for i in b["items"]] == ["done", "done", "error"]  # o que não é PDF não tem como refazer
    assert fake.calls == before + 2
    assert api.post(f"{url}/retry").status_code == 409  # nada mais a fazer
    assert api.post(f"{url}/files", files={"file": ("c.pdf", report())}).status_code == 409


def test_batch_continues_after_the_server_stops(api, fake, cfg):
    url = send(api, ("a.pdf", report(1, 1)), ("b.pdf", report(1, 5)))
    b = run(api, url)
    store = Store(cfg.data_dir)
    batch = store.batch(b["id"])
    batch.status, batch.items[1].status, batch.items[1].result = "running", "running", None
    store.save_batch(batch)

    alive = store.batches_folder / b["id"] / "alive"
    alive.parent.mkdir(parents=True, exist_ok=True)
    alive.touch()
    assert app(cfg, fake).get(url).json()["status"] == "running"  # outro processo está cuidando dele
    alive.unlink()
    again = app(cfg, fake)
    b = again.get(url).json()
    assert b["status"] == "interrupted" and [i["status"] for i in b["items"]] == ["done", "queued"]
    assert [i["status"] for i in run(again, url)["items"]] == ["done", "done"]


def test_analysis_redone_by_hand_updates_the_row(api, fake):
    url = send(api, ("a.pdf", report()))
    item = run(api, url)["items"][0]
    fake.service = "partial"
    runs = f"/api/comparisons/{item['comparison_id']}/runs"
    api.post(runs, json={"prompt": "E agora?", "refresh": True})
    new = until(lambda: (i := api.get(url).json()["items"][0])["run_id"] != item["run_id"] and i)
    assert new["result"]["service"] == "partial" and new["result"]["pending"] == ["Falta o rodapé"]
    fake.broken = True  # refazer e falhar não apaga o que já havia
    api.post(runs, json={"prompt": "E agora?", "refresh": True})
    until(
        lambda: (
            api.get(url).json()["items"][0]["cost_brl"]
            and api.get(f"/api/comparisons/{item['comparison_id']}").json()["runs"][0]["status"] == "error"
        )
    )
    assert api.get(url).json()["items"][0]["result"]["service"] == "partial"
    assert api.delete(f"/api/comparisons/{item['comparison_id']}").status_code == 204
    assert api.get(url).json()["items"] == []


def test_limits_and_deletion(api, fake, cfg):
    cfg.pipeline.max_batch_files, cfg.pipeline.max_file_mb = 2, 1
    url = send(api, ("a.pdf", report()), ("grande.pdf", b"%PDF" + b"0" * 1024 * 1024))
    assert "limite" in api.get(url).json()["items"][1]["error"]
    assert api.post(f"{url}/files", files={"file": ("c.pdf", report())}).status_code == 409
    run(api, url)
    assert api.delete(url).status_code == 204
    assert api.get(url).status_code == api.get(f"{url}/results.xlsx").status_code == 404
    store = Store(cfg.data_dir)
    assert not list(store.folder.iterdir()) and not list(store.batches_folder.iterdir()) and not store.runs()
    assert api.post("/api/batches", json={"prompt": "   "}).status_code == 409


def test_deleting_while_running_leaves_nothing_behind(api, fake, cfg):
    fake.gate.clear()
    url = send(api, ("a.pdf", report()), ("b.pdf", report(1, 5)))
    api.post(f"{url}/start")
    until(lambda: api.get(url).json()["items"][0]["comparison_id"])
    assert api.delete(url).status_code == 204
    fake.gate.set()
    for t in threading.enumerate():
        if t.name.startswith("batch-"):
            t.join(20)
    store = Store(cfg.data_dir)
    assert not store.runs() and not list(store.folder.iterdir()) and fake.calls <= 1


def test_batch_without_credential_is_refused(cfg):
    cfg.execution.mode = "api"
    r = TestClient(create_app(cfg)).post("/api/batches", json={"prompt": "O que mudou?"})
    assert r.status_code == 409 and "credencial" in r.json()["detail"]


def test_manager_accepts_a_windows_path(cfg):
    m = BatchManager(RunManager(cfg, Store(cfg.data_dir)))
    item = m.add_file(m.create(BatchRequest(prompt="O que mudou?")).id, "C:\\norte\\..\\a.pdf", report())
    assert item.file == "a.pdf" and ".." not in item.folder.split("/")


def test_photos_of_a_folder_become_one_report(api, fake, cfg):
    photo = {n: jpeg(scene(n)) for n in range(4)}
    url = send(
        api, ("sul/hall/hall_depois.jpg", photo[1]), ("sul/hall/hall_antes.jpg", photo[0]), ("a.pdf", report()),
        ("sul/hall/hall_antes.jpg", photo[0]), ("x_antes.png", photo[2]), ("x_depois.png", photo[3]),
        ("norte/unica.jpg", photo[0]), ("notas.jpg", b"texto"),
    )  # fmt: skip
    b = run(api, url)
    items = {i["file"]: i for i in b["items"]}
    assert set(items) == {"hall", "a.pdf", "Fotos avulsas", "norte", "notas.jpg"}
    hall = items["hall"]
    assert hall["folder"] == "sul" and hall["status"] == "done" and hall["n_images"] == 2  # reenviada não repete
    c = api.get(f"/api/comparisons/{hall['comparison_id']}").json()
    assert c["title"] == "hall" and [i["name"] for i in c["images"]] == ["hall_antes.jpg", "hall_depois.jpg"]
    assert items["Fotos avulsas"]["status"] == "done"
    assert "duas imagens" in items["norte"]["error"] and not items["norte"]["refused"]
    assert items["notas.jpg"]["refused"] and "nem uma imagem" in items["notas.jpg"]["error"]
    left = [p for p in (Store(cfg.data_dir).batches_folder / b["id"]).rglob("*") if p.is_file()]
    assert len(left) == 1  # só a foto que ficou sem par
    assert sheets(api, url)["Relatórios"].max_row == 1 + 5


def test_too_many_photos_in_a_folder_are_refused(api, cfg):
    cfg.pipeline.max_images = 2
    url = send(api, *((f"hall/{n}.jpg", jpeg(scene(n))) for n in range(4)))
    item = api.get(url).json()["items"][0]
    assert item["refused"] and "4 fotos" in item["error"]
    assert not list(Store(cfg.data_dir).batches_folder.rglob("0*"))


@pytest.mark.parametrize(
    "names",
    [
        ["atm_antes", "atm_durante_1", "atm_durante_2", "atm_depois", "hall_antes", "hall_depois"],
        ["antes_hall", "depois_hall", "antes_teto", "depois_teto"],
        ["antes 2", "depois 2", "antes 10", "depois 10"],
        ["IMG_2", "IMG_10", "IMG_11"],
    ],
)
def test_photos_are_read_by_place_and_moment(names):
    assert sorted(sorted(names), key=photo_order) == names


@pytest.mark.parametrize(
    ("groups", "expected"),
    [
        (["executed", "executed"], "executed"),
        (["executed", "not_applicable"], "executed"),
        (["not_executed", "not_executed"], "not_executed"),
        (["executed", "partial"], "partial"),
        (["executed", "not_executed", "undetermined"], "partial"),
        (["executed", "undetermined"], "undetermined"),
        (["executed", None], "undetermined"),
        (["not_applicable"], "not_applicable"),
        ([], "not_applicable"),
    ],
)
def test_overall_verdict_comes_from_the_groups(groups, expected):
    base = {
        "same_scene": "yes", "same_scene_reason": "", "order_plausible": "yes", "order_reason": "", "before_description": "",
        "after_description": "", "change_level": "none", "summary": "", "prompt_answer": "", "unchanged": [],
        "capture_differences": [], "limitations": [], "changes": [],
    }  # fmt: skip
    pairs = [
        PairResult(
            n=n, spec=PairSpec(before="a", after="b"), analysis=PairAnalysis(**base, service=g) if g else None
        )
        for n, g in enumerate(groups, 1)
    ]  # fmt: skip
    assert overall_service(pairs) == expected


def test_runs_saved_before_the_verdict_still_open(api, fake, cfg):
    url = send(api, ("a.pdf", report()))
    item = run(api, url)["items"][0]
    doc = api.get(f"/api/runs/{item['run_id']}").json()
    del doc["service"]
    for k in ("service", "service_reason", "pending", "answer_points"):
        del doc["pairs"][0]["analysis"][k]
    old = Run(**doc)
    assert old.service == "not_applicable" and old.pairs[0].analysis.answer_points == []


# ---------------------------------------------------------------------- acompanhamento
def progress(api, url, **params):
    r = api.get(f"{url}/progress", params=params)
    assert r.status_code == 200, r.text
    return r.json()


def new_round(api, url, **fields):
    r = api.post(f"{url}/rounds", json={"prompt": "O serviço foi executado?", **fields})
    assert r.status_code == 200, r.text
    new = f"/api/batches/{r.json()['id']}"
    return new, wait(api, new)


def test_progress_shows_each_call_from_the_queue_to_the_end(api, fake, cfg):
    cfg.pipeline.parallel_pairs = 1
    fake.gate.clear()
    url = send(api, ("a.pdf", report(2)), ("ruim.pdf", b"nada"))
    api.post(f"{url}/start")
    p = until(lambda: (p := progress(api, url))["totals"]["running"] and p)
    assert [(c["label"], c["status"]) for c in p["calls"]] == [
        ("Comparação do grupo 1", "running"), ("Comparação do grupo 2", "queued"), ("Síntese dos grupos", "queued"),
    ]  # fmt: skip
    assert p["totals"]["expected"] == 3 and p["totals"]["done"] == 0 and p["attempt"] == 1
    assert api.get(url).json()["items"][0]["stage"] == "comparison"
    fake.gate.set()
    b = wait(api, url)
    p = progress(api, url)
    assert {c["status"] for c in p["calls"]} == {"done"} and p["calls"][0]["item_id"] == b["items"][0]["id"]
    assert all(c["queued_at"] <= c["started_at"] <= c["ended_at"] for c in p["calls"])
    t = p["totals"]
    assert (t["done"], t["running"], t["queued"], t["errors"], t["input_tokens"]) == (3, 0, 0, 0, 2100)
    assert t["cost_brl"] == pytest.approx(b["items"][0]["cost_brl"], abs=0.001)
    assert b["items"][0]["stage"] is None and p["elapsed_s"] == b["elapsed_s"] > 0 and p["eta_s"] is None
    text = [line["text"] for line in p["log"]]
    assert text[0].startswith("Rodada iniciada: 1 relatório") and text[-1].startswith("Terminou")
    assert any("a.pdf: 2 grupos formados" in x for x in text) and any("serviço: executado" in x for x in text)


def test_progress_of_failures_and_of_the_second_attempt(api, fake):
    url = send(api, ("a.pdf", report(2)))
    fake.broken = True
    run(api, url)
    p = progress(api, url)
    assert [c["status"] for c in p["calls"]] == ["error", "error", "canceled"]  # sem grupo pronto não há síntese
    assert p["totals"]["expected"] == p["totals"]["errors"] == 2
    assert any(x["level"] == "error" and "fora do ar" in x["text"] for x in p["log"])
    fake.broken = False
    run(api, url, "retry")
    p = progress(api, url)
    assert p["attempt"] == 2 and [c["status"] for c in p["calls"]] == ["done"] * 3  # só as da execução atual
    assert p["totals"]["errors"] == 2 and p["totals"]["done"] == 3


def test_progress_sends_the_last_calls_unless_all_are_asked(api, fake, monkeypatch):
    monkeypatch.setattr("comparador.batch.LAST_CALLS", 2)
    url = send(api, ("a.pdf", report(3)))
    run(api, url)
    assert len(progress(api, url)["calls"]) == 2 and progress(api, url)["n_calls"] == 4
    assert len(progress(api, url, every_call=True)["calls"]) == 4


def test_progress_survives_a_server_that_died(api, fake, cfg):
    url = send(api, ("a.pdf", report(1, 1)), ("b.pdf", report(1, 5)))
    b = run(api, url)
    store = Store(cfg.data_dir)
    batch, call = store.batch(b["id"]), store.calls(b["id"])[1]
    batch.status, batch.items[1].status, batch.items[1].stage = "running", "running", "comparison"
    store.save_batch(batch)
    call.status, call.ended_at = "running", None
    store.save_call(b["id"], call)
    stuck = store.run(b["items"][1]["run_id"])
    stuck.status = "running"
    store.save_run(stuck)
    # o painel já estava no ar: quem morreu foi a execução pelo terminal
    b = api.get(url).json()
    assert b["status"] == "interrupted" and b["items"][1]["stage"] is None
    p = progress(api, url)
    assert [c["status"] for c in p["calls"]] == ["done", "canceled"] and p["log"][-1]["level"] == "warning"
    assert [i["status"] for i in run(api, url)["items"]] == ["done", "done"]


# ---------------------------------------------------------------------- rodadas
def test_second_round_reuses_the_files_and_keeps_its_own_results(api, fake, cfg):
    url = send(api, ("a.pdf", report(1, 1)), ("b.pdf", report(1, 5)), ("ruim.pdf", b"nada"))
    first = run(api, url)
    fake.service = "partial"
    url2, second = new_round(api, url, main_model="anthropic:claude-opus-4-8", refresh=True)
    assert (second["round"], second["group"], second["title"]) == (2, first["id"], "Agências")
    assert second["main_model"] == "anthropic:claude-opus-4-8" and second["status"] == "done"
    assert [i["comparison_id"] for i in second["items"]] == [i["comparison_id"] for i in first["items"]]
    assert [i["result"] and i["result"]["service"] for i in second["items"]] == ["partial", "partial", None]
    assert second["items"][2]["refused"] and second["items"][2]["error"] == first["items"][2]["error"]
    assert [i["result"] and i["result"]["service"] for i in api.get(url).json()["items"]] == ["executed", "executed", None]
    assert len(list(Store(cfg.data_dir).folder.iterdir())) == 2  # nada foi lido de novo
    assert not any("fotos lidas" in x["text"] for x in progress(api, url2)["log"])
    assert dict(list(sheets(api, url2)["Resumo"].values)[:2])["Rodada"] == 2
    assert [(s["round"], s["group"]) for s in api.get("/api/batches").json()] == [(2, first["id"]), (1, first["id"])]

    # refazer à mão atualiza a rodada em que o relatório foi aberto
    fake.service = "not_executed"
    item = second["items"][0]
    body = {"prompt": "E agora?", "refresh": True, "batch_id": second["id"]}
    api.post(f"/api/comparisons/{item['comparison_id']}/runs", json=body)
    until(lambda: api.get(url2).json()["items"][0]["result"]["service"] == "not_executed")
    assert api.get(url).json()["items"][0]["result"]["service"] == "executed"


def test_round_reuses_answers_or_calls_again(cfg, fake):
    # com cache em disco, como no uso real (os provedores prontos dos testes o desligam)
    def client(c, effort, refresh):
        llm = LlmClient(c, effort, refresh, instances={"anthropic": fake})
        llm.gateway.cache = DiskCache(c.cache_dir)
        return llm

    api = TestClient(create_app(cfg, RunManager(cfg, Store(cfg.data_dir), client)))
    url = send(api, ("a.pdf", report(2)))
    run(api, url)
    assert fake.calls == 2
    url2, _ = new_round(api, url)
    p = progress(api, url2)
    assert fake.calls == 2 and p["totals"]["from_cache"] == 3 and p["totals"]["cost_brl"] == 0
    url3, b = new_round(api, url2, refresh=True)
    assert fake.calls == 4 and b["round"] == 3 and progress(api, url3)["totals"]["from_cache"] == 0


def test_round_waits_for_every_file_to_be_read(api, fake):
    fake.gate.clear()
    url = send(api, ("a.pdf", report(1, 1)), ("b.pdf", report(1, 5)))
    assert "por ler" in api.post(f"{url}/rounds", json={"prompt": "O que mudou?"}).json()["detail"]
    api.post(f"{url}/start")
    until(lambda: api.get(url).json()["items"][0]["comparison_id"])
    assert "em andamento" in api.post(f"{url}/rounds", json={"prompt": "O que mudou?"}).json()["detail"]
    fake.gate.set()
    wait(api, url)
    assert len(api.get("/api/batches").json()) == 1


@pytest.mark.parametrize("gone", [0, 1])
def test_deleting_a_round_keeps_the_other(api, fake, cfg, gone):
    url = send(api, ("a.pdf", report()))
    run(api, url)
    urls = [url, new_round(api, url)[0]]
    kept = urls[1 - gone]
    cid = api.get(kept).json()["items"][0]["comparison_id"]
    assert api.delete(urls[gone]).status_code == 204
    b, store = api.get(kept).json(), Store(cfg.data_dir)
    assert [r.id for r in store.runs(cid)] == [b["items"][0]["run_id"]] and store.path(cid).exists()
    assert not store.calls(urls[gone].split("/")[-1]) and store.calls(b["id"])
    third, _ = new_round(api, kept)  # dá para seguir mesmo sem a primeira
    assert api.delete(f"/api/comparisons/{cid}").status_code == 204
    assert api.get(kept).json()["items"] == api.get(third).json()["items"] == []


def test_deleting_a_running_round_keeps_the_photos_of_the_first(api, fake, cfg):
    url = send(api, ("a.pdf", report()))
    first = run(api, url)
    fake.gate.clear()
    r = api.post(f"{url}/rounds", json={"prompt": "O que mudou?", "refresh": True}).json()
    until(lambda: progress(api, f"/api/batches/{r['id']}")["totals"]["running"])
    assert api.delete(f"/api/batches/{r['id']}").status_code == 204
    fake.gate.set()
    for t in threading.enumerate():
        if t.name.startswith("batch-"):
            t.join(20)
    store = Store(cfg.data_dir)
    assert [x.id for x in store.runs()] == [first["items"][0]["run_id"]] and not store.calls(r["id"])
    assert api.get(f"/api/comparisons/{first['items'][0]['comparison_id']}").status_code == 200


def test_batch_saved_before_the_rounds_is_the_first_one(api, fake, cfg):
    url = send(api, ("a.pdf", report()))
    b = run(api, url)
    store = Store(cfg.data_dir)
    doc = json.loads(store.batch(b["id"]).model_dump_json())
    for k in ("group", "round", "started_at", "refresh", "prompts_version", "attempt", "elapsed_s"):
        del doc[k]
    del doc["items"][0]["stage"]
    store.save_batch(Batch(**doc))
    old = store.run(b["items"][0]["run_id"])
    old.batch_id = None
    store.save_run(old)
    assert progress(api, url)["elapsed_s"] == 0 and api.get("/api/batches").json()[0]["group"] == b["id"]
    url2, second = new_round(api, url)
    assert second["round"] == 2
    api.delete(url)
    assert [r.batch_id for r in store.runs()] == [second["id"]]
