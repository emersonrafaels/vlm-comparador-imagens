"""Lote: da pasta de PDFs à base em Excel, com falhas, parada, retomada e reinício."""

import io
import threading
import time

import pytest
from conftest import jpeg, scene
from fastapi.testclient import TestClient
from llm_gateway import ProviderError, ProviderResponse, Usage
from openpyxl import load_workbook
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

from comparador.api import create_app
from comparador.batch import BatchManager, BatchRequest
from comparador.ingest import photo_order
from comparador.llm import LlmClient
from comparador.models import PairAnalysis, PairResult, PairSpec, Run, overall_service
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
    """Abre um lote com (caminho, conteúdo); devolve o endereço dele."""
    r = api.post("/api/batches", json={"title": "Agências", "prompt": "O serviço foi executado?"})
    assert r.status_code == 200, r.text
    url = f"/api/batches/{r.json()['id']}"
    for path, data in files:
        r = api.post(f"{url}/files", files={"file": ("x.pdf", data)}, data={"path": path})
        assert r.status_code == 200, r.text
    return url


def until(check, seconds=20):
    for _ in range(seconds * 50):
        if value := check():
            return value
        time.sleep(0.02)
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
    assert "outro" in api.post(f"{other}/start").json()["detail"]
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
