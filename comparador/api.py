"""API do painel (FastAPI) e o front-end compilado (panel/dist).

GET    /api/config
GET    /api/comparisons · POST /api/comparisons (arquivos) · GET|DELETE /api/comparisons/{id}
GET    /api/comparisons/{id}/files/{images|pairs|original}/{nome}
POST   /api/comparisons/{id}/runs · GET /api/runs/{id} · POST /api/runs/{id}/cancel
GET    /api/batches · POST /api/batches · GET|DELETE /api/batches/{id} · POST /api/batches/{id}/files (um arquivo)
POST   /api/batches/{id}/{start|retry|cancel} · GET /api/batches/{id}/{progress|results.xlsx}
POST   /api/batches/{id}/rounds (outra rodada com os mesmos relatórios)
GET    /api/metrics
"""

from __future__ import annotations

import shutil
import uuid
from datetime import datetime
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import FastAPI, File, Form, HTTPException, Response, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from llm_gateway import split_model
from pydantic import BaseModel

from . import spreadsheet
from .batch import BatchError, BatchManager, BatchRequest, RoundRequest, summarize_batch
from .ingest import IngestError, ingest, safe_name
from .models import Batch, BatchItem, BatchProgress, BatchSummary, Comparison, ComparisonDetail, ComparisonSummary, Run
from .runs import RunError, RunManager, RunRequest
from .settings import KEY_ENV_VAR, ROOT, Preset, Settings, has_credentials
from .store import Store

DIST = ROOT / "panel" / "dist"


def code_time() -> float:
    """Quando o código do servidor mudou pela última vez."""
    folders = ROOT / "comparador", ROOT / "libs"
    return max((f.stat().st_mtime for d in folders for f in d.rglob("*.py")), default=0)


class ProviderChoice(BaseModel):
    id: str
    label: str
    main: str
    fast: str
    available: bool
    credentials: list[str]


class ModelOption(BaseModel):
    id: str
    provider: str
    name: str
    input_price: float | None = None
    output_price: float | None = None
    detail: str = ""
    text_only: bool = False


class Limits(BaseModel):
    max_images: int
    max_pairs: int
    max_group_images: int
    max_file_mb: int
    max_pdf_pages: int
    max_batch_files: int


class AppSettings(BaseModel):
    """O que o painel precisa saber da configuração."""

    environment: str
    version: str
    outdated: bool  # o código mudou depois que o servidor subiu: falta reiniciar
    mode: Literal["api", "simulated"]
    api_available: bool
    main_model: str
    fast_model: str
    effort: str
    notice: str
    prompts_version: str
    usd_brl_rate: float
    limits: Limits
    presets: list[Preset]
    provider_choices: list[ProviderChoice]
    keyed_providers: list[str]
    models: list[ModelOption]


def provider_choices(cfg: Settings) -> list[ProviderChoice]:
    """O provedor de [models] primeiro, com os modelos de lá; depois os ativos em [panel.providers]."""
    current = split_model(cfg.full_model(cfg.models.main))[0]
    out = []
    for name, p in sorted(cfg.panel.providers.items(), key=lambda x: x[0] != current):
        if not p.enabled and name != current:
            continue
        main, fast = (cfg.models.main, cfg.models.fast) if name == current else (p.main, p.fast)
        out.append(
            ProviderChoice(
                id=name,
                label=p.label or name,
                main=cfg.full_model(main),
                fast=cfg.full_model(fast),
                available=cfg.simulated or has_credentials(name),
                credentials=list(KEY_ENV_VAR.get(name, ())),
            )  # fmt: skip
        )
    return out


def model_options(cfg: Settings) -> list[ModelOption]:
    """Modelos com preço, os dos provedores do seletor e os do catálogo da IARA, sem repetir."""
    ids = [cfg.full_model(m) for m in cfg.costs.prices]
    ids += [m for c in provider_choices(cfg) for m in (c.main, c.fast)]
    detail: dict[str, str] = {}
    text_only: set[str] = set()
    for provider, options in cfg.llm.provider_options.items():
        for backend, names in (options.get("models") or {}).items():
            for name in names:
                ids.append(f"{provider}:{name}")
                detail[f"{provider}:{name}"] = backend
        text_only |= {f"{provider}:{n}" for n in options.get("text_only") or ()}
    out = []
    for mid in dict.fromkeys(ids):
        provider, name = mid.split(":", 1)
        price = cfg.price(mid)
        out.append(
            ModelOption(
                id=mid,
                provider=provider,
                name=name,
                input_price=price.input if price else None,
                output_price=price.output if price else None,
                detail=detail.get(mid, ""),
                text_only=mid in text_only,
            )  # fmt: skip
        )
    return out


def create_app(cfg: Settings, manager: RunManager | None = None) -> FastAPI:
    """Aplicação pronta para o uvicorn; `manager` só é passado nos testes."""
    app = FastAPI(title="Comparador de Imagens", version=cfg.version)
    manager = manager or RunManager(cfg, Store(cfg.data_dir))
    store, loaded = manager.store, code_time()
    store.close_interrupted()
    batches = BatchManager(manager)
    batches.close_interrupted()

    def get(comparison_id: str) -> Comparison:
        c = store.comparison(comparison_id)
        if c is None:
            raise HTTPException(404, "Comparação não encontrada.")
        return c

    @app.get("/api/config")
    def config() -> AppSettings:
        choices, p = provider_choices(cfg), cfg.pipeline
        return AppSettings(
            environment=cfg.environment, version=cfg.version, outdated=code_time() > loaded, mode=cfg.execution.mode,
            api_available=any(c.available for c in choices), main_model=cfg.full_model(cfg.models.main),
            fast_model=cfg.full_model(cfg.models.fast), effort=cfg.llm.effort, notice=cfg.panel.notice,
            prompts_version=cfg.prompts.version, usd_brl_rate=cfg.costs.usd_brl_rate, presets=cfg.presets,
            limits=Limits(**p.model_dump(include=set(Limits.model_fields))),
            provider_choices=choices, keyed_providers=[n for n in KEY_ENV_VAR if cfg.simulated or has_credentials(n)],
            models=model_options(cfg),
        )  # fmt: skip

    @app.get("/api/metrics")
    def metrics() -> dict:
        return store.metrics()

    # ------------------------------------------------------------------ comparações
    @app.get("/api/comparisons")
    def list_comparisons() -> list[ComparisonSummary]:
        return store.summaries()

    @app.post("/api/comparisons")
    async def create(files: Annotated[list[UploadFile], File()], title: Annotated[str, Form()] = "") -> ComparisonDetail:
        """Recebe imagens e PDFs na ordem e extrai as imagens; a análise é pedida depois."""
        if len(files) > cfg.pipeline.max_images:
            raise HTTPException(400, f"São arquivos demais: o limite é {cfg.pipeline.max_images}.")
        limit = cfg.pipeline.max_file_mb * 1024 * 1024
        # lê no máximo um byte além do limite: quem recusa, com o nome do arquivo, é o ingest
        data = [(f.filename or "arquivo", await f.read(limit + 1)) for f in files]
        now = datetime.now()
        cid = f"{now:%Y%m%d-%H%M%S}-{uuid.uuid4().hex[:6]}"
        folder = store.path(cid)
        try:
            images, pdfs = await run_in_threadpool(ingest, data, folder, cfg.pipeline)
        except IngestError as e:
            shutil.rmtree(folder, ignore_errors=True)
            raise HTTPException(400, str(e)) from e
        except Exception:
            shutil.rmtree(folder, ignore_errors=True)
            raise
        name = title.strip()[:120] or (
            Path(pdfs[0]).stem if pdfs else f"{Path(images[0].name).stem} × {Path(images[-1].name).stem}"
        )
        store.add(Comparison(id=cid, title=name, created_at=now, images=images, pdfs=pdfs))
        return detail(cid)

    @app.get("/api/comparisons/{cid}")
    def detail(cid: str) -> ComparisonDetail:
        d = store.detail(cid)
        if d is None:
            raise HTTPException(404, "Comparação não encontrada.")
        return d

    @app.delete("/api/comparisons/{cid}", status_code=204)
    def delete(cid: str) -> None:
        batches.drop_comparison(get(cid))

    @app.get("/api/comparisons/{cid}/files/{kind}/{name}")
    def file(cid: str, kind: Literal["images", "pairs", "original"], name: str) -> FileResponse:
        get(cid)  # o id vem do banco: não serve para sair da pasta
        path = store.path(cid) / kind / name
        if Path(name).name != name or not path.is_file():
            raise HTTPException(404, "Arquivo não encontrado.")
        # só imagem e PDF abrem no navegador; o resto baixa (um arquivo enviado não pode virar página do painel)
        inline = path.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp", ".pdf"}
        headers = {"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600"}
        return FileResponse(path, headers=headers, filename=name, content_disposition_type="inline" if inline else "attachment")

    # ------------------------------------------------------------------ análises
    @app.post("/api/comparisons/{cid}/runs")
    def start(cid: str, request: RunRequest) -> Run:
        try:
            return manager.start(get(cid), request)
        except RunError as e:
            raise HTTPException(409, str(e)) from e

    @app.get("/api/runs/{run_id}")
    def run(run_id: str) -> Run:
        r = store.run(run_id)
        if r is None:
            raise HTTPException(404, "Análise não encontrada.")
        return r

    @app.post("/api/runs/{run_id}/cancel", status_code=202)
    def cancel(run_id: str) -> None:
        manager.cancel(run_id)

    # ------------------------------------------------------------------ backtests (batches)
    def batch(batch_id: str) -> Batch:
        b = store.batch(batch_id)
        if b is None:
            raise HTTPException(404, "Backtest não encontrado.")
        return b

    @app.get("/api/batches")
    def list_batches() -> list[BatchSummary]:
        batches.close_interrupted()
        return [summarize_batch(b) for b in store.batches()]

    @app.post("/api/batches")
    def create_batch(request: BatchRequest) -> Batch:
        """Abre o backtest; depois vêm os PDFs e as fotos (um por requisição) e o início."""
        try:
            return batches.create(request)
        except BatchError as e:
            raise HTTPException(409, str(e)) from e

    @app.post("/api/batches/{batch_id}/files")
    async def add_batch_file(batch_id: str, file: Annotated[UploadFile, File()], path: Annotated[str, Form()] = "") -> BatchItem:
        batch(batch_id)
        data = await file.read(cfg.pipeline.max_file_mb * 1024 * 1024 + 1)
        try:
            return await run_in_threadpool(batches.add_file, batch_id, path or file.filename or "arquivo", data)
        except BatchError as e:
            raise HTTPException(409, str(e)) from e

    @app.post("/api/batches/{batch_id}/rounds")  # antes de {action}, que recusaria o nome
    def new_round(batch_id: str, request: RoundRequest) -> Batch:
        """Outra rodada com os mesmos relatórios, já começada."""
        batch(batch_id)
        try:
            return batches.new_round(batch_id, request)
        except BatchError as e:
            raise HTTPException(409, str(e)) from e

    @app.get("/api/batches/{batch_id}/progress")
    def batch_progress(batch_id: str, every_call: bool = False) -> BatchProgress:
        batch(batch_id)
        return batches.progress(batch_id, every_call)

    @app.post("/api/batches/{batch_id}/{action}")
    def run_batch(batch_id: str, action: Literal["start", "retry", "cancel"]) -> Batch:
        """start: começa ou continua a fila; retry: também refaz o que falhou; cancel: para depois dos PDFs em análise."""
        batch(batch_id)
        try:
            if action == "cancel":
                batches.cancel(batch_id)
            else:
                batches.start(batch_id, retry=action == "retry")
        except BatchError as e:
            raise HTTPException(409, str(e)) from e
        return batch(batch_id)

    @app.get("/api/batches/{batch_id}")
    def get_batch(batch_id: str) -> Batch:
        batches.close_interrupted()
        return batch(batch_id)

    @app.delete("/api/batches/{batch_id}", status_code=204)
    def delete_batch(batch_id: str) -> None:
        batch(batch_id)
        batches.delete(batch_id)

    @app.get("/api/batches/{batch_id}/results.xlsx")
    def batch_results(batch_id: str) -> Response:
        b = batch(batch_id)
        try:
            content = spreadsheet.build(b, store)
        except ImportError as e:
            raise HTTPException(501, "Falta o pacote openpyxl no servidor: rode pip install -r requirements.txt.") from e
        suffix = f"_rodada{b.round}" if b.round > 1 else ""
        name = quote(f"base_{safe_name(b.title.replace('/', '-'), set())}{suffix}.xlsx")
        headers = {"Content-Disposition": f"attachment; filename*=UTF-8''{name}"}
        kind = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        return Response(content, media_type=kind, headers=headers)

    if DIST.exists():
        app.mount("/", StaticFiles(directory=DIST, html=True), name="panel")
    return app
