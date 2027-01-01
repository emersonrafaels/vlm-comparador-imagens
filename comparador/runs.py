"""Análises em segundo plano: uma thread por análise, com o andamento gravado a cada passo."""

from __future__ import annotations

import threading
import time
import uuid
from collections.abc import Callable
from datetime import datetime

from llm_gateway import split_model
from pydantic import BaseModel, Field

from .analysis import Analyzer, Canceled, Observer, log
from .llm import LlmClient
from .models import Comparison, PairingMode, PairSpec, Run
from .settings import Effort, Settings, has_credentials
from .store import Store


class RunRequest(BaseModel):
    """Pedido de análise."""

    prompt: str = Field(min_length=3, max_length=8000)
    pairing: PairingMode = "auto"
    pairs: list[PairSpec] = Field(default=[], description="grupos escolhidos, com pairing = manual")
    group_size: int = Field(2, ge=2, description="fotos por grupo, com pairing = sequence")
    main_model: str = ""
    fast_model: str = ""
    effort: Effort | None = None
    refresh: bool = Field(False, description="ignora respostas guardadas e chama o modelo de novo")
    batch_id: str | None = Field(None, description="rodada do backtest que recebe o resultado; vazio = a primeira da comparação")


class RunError(ValueError):
    """Pedido recusado; a mensagem vai para a tela."""


class RunManager:
    def __init__(self, cfg: Settings, store: Store, client: Callable[..., LlmClient] = LlmClient):
        """`client` troca o cliente do modelo (testes)."""
        self.cfg, self.store, self._client = cfg, store, client
        self._cancel: dict[str, threading.Event] = {}
        self._starting = threading.Lock()
        self.on_end: list[Callable[[Run], None]] = []  # avisados quando uma análise termina, com qualquer desfecho

    def start(self, comparison: Comparison, req: RunRequest) -> Run:
        """Valida o pedido e começa a análise em segundo plano; devolve o estado inicial.

        Raises:
            RunError: já há análise em andamento, grupos inválidos ou provedor sem credencial.
        """
        run = self._register(comparison, req)
        threading.Thread(
            target=self._work, args=(comparison, run.model_copy(deep=True), req), daemon=True, name=f"run-{run.id}"
        ).start()
        return run

    def run_now(self, comparison: Comparison, req: RunRequest, observer: Observer | None = None) -> Run:
        """Como `start`, mas só volta com a análise terminada (usado pelo backtest, que já tem a própria thread)."""
        run = self._register(comparison, req)
        self._work(comparison, run, req, observer)
        return run

    def models(self, main: str, fast: str) -> tuple[str, str]:
        """Modelos com o prefixo do provedor; vazio = o da configuração.

        Raises:
            RunError: provedor sem credencial.
        """
        cfg = self.cfg
        main, fast = cfg.full_model(main or cfg.models.main), cfg.full_model(fast or cfg.models.fast)
        if not cfg.simulated:
            for provider in {split_model(m)[0] for m in (main, fast)}:
                if not has_credentials(provider):
                    raise RunError(
                        f"O provedor {provider} está sem credencial. Preencha config/.secrets.toml e reinicie o painel."
                    )
        return main, fast

    def _register(self, comparison: Comparison, req: RunRequest) -> Run:
        cfg = self.cfg
        if not req.prompt.strip():
            raise RunError("Escreva o que você quer saber sobre as imagens.")
        if req.pairing == "manual":
            self._validate_groups(comparison, req.pairs)
        if req.group_size > cfg.pipeline.max_group_images:
            raise RunError(f"São fotos demais por grupo: o limite é {cfg.pipeline.max_group_images}.")
        main, fast = self.models(req.main_model, req.fast_model)
        effort = cfg.llm.effort if req.effort is None else req.effort
        now = datetime.now()
        run = Run(
            id=f"{now:%Y%m%d-%H%M%S}-{uuid.uuid4().hex[:6]}", comparison_id=comparison.id, created_at=now,
            batch_id=req.batch_id or comparison.batch_id, mode=cfg.execution.mode, prompt=req.prompt.strip(),
            pairing=req.pairing, group_size=req.group_size,
            main_model=main, fast_model=fast,
            effort=effort, prompts_version=cfg.prompts.version,
        )  # fmt: skip
        with self._starting:  # dois cliques seguidos não viram duas análises pagas
            if any(r.status == "running" for r in self.store.runs(comparison.id)):
                raise RunError("Esta comparação já tem uma análise em andamento.")
            self.store.save_run(run)
        self._cancel[run.id] = threading.Event()
        return run

    def cancel(self, run_id: str) -> None:
        """Para no próximo passo: chamadas já enviadas ao modelo terminam."""
        if event := self._cancel.get(run_id):
            event.set()

    def _validate_groups(self, comparison: Comparison, pairs: list[PairSpec]) -> None:
        ids = {i.id for i in comparison.images}
        if not pairs:
            raise RunError("Forme ao menos um grupo com o antes e o depois.")
        if len(pairs) > self.cfg.pipeline.max_pairs:
            raise RunError(f"São grupos demais: o limite é {self.cfg.pipeline.max_pairs} por análise.")
        for p in pairs:
            if not ids.issuperset(p.images):
                raise RunError("Um dos grupos cita uma imagem que não está nesta comparação.")
            if len(set(p.images)) < len(p.images):
                raise RunError("Um grupo não pode repetir a mesma imagem.")
            if len(p.images) > self.cfg.pipeline.max_group_images:
                raise RunError(f"São fotos demais num grupo: o limite é {self.cfg.pipeline.max_group_images}.")

    def _work(self, comparison: Comparison, run: Run, req: RunRequest, observer: Observer | None = None) -> None:
        t0, analyzer = time.perf_counter(), None

        def save(r: Run) -> None:
            r.duration_s = round(time.perf_counter() - t0, 1)
            if self.store.comparison(comparison.id):  # pode ter sido apagada no meio do caminho
                self.store.save_run(r)

        try:
            log.event("run_start", run=run.id, images=len(comparison.images), model=run.main_model)
            llm = self._client(self.cfg, run.effort, req.refresh)
            canceled = self._cancel[run.id].is_set
            analyzer = Analyzer(self.cfg, llm, comparison, self.store.path(comparison.id), run, save, canceled, observer)
            analyzer.execute(req.pairs)
        except Canceled:
            run.status = "canceled"
        except Exception as e:  # noqa: BLE001 — a thread não pode morrer deixando a análise "em andamento"
            log.logger.exception("falha na análise %s", run.id)
            run.status, run.error = "error", str(e)[:800] or type(e).__name__
        finally:
            if analyzer:
                analyzer.close()
            for pair in run.pairs:  # o que não chegou a rodar não fica "na fila" para sempre
                if pair.status in ("queued", "running"):
                    pair.status, pair.error = "error", "Não analisado: a análise parou antes."
            run.stage = None
            if run.status == "running":
                run.status = "error"
            run.cost_usd = round(sum(c.cost_usd for c in run.calls), 6)
            run.cost_brl = round(run.cost_usd * self.cfg.costs.usd_brl_rate, 4)
            save(run)
            self._cancel.pop(run.id, None)
            log.event("run_end", run=run.id, status=run.status, cost_usd=run.cost_usd, duration_s=run.duration_s)
            for notify in self.on_end:
                notify(run)
