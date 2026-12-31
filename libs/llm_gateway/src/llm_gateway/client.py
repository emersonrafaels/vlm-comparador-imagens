"""Cliente do gateway: "provedor:modelo" → provedor, cache em disco, contingência e envio em lote.

- `GatewayClient`: síncrono. Resolve "provedor:modelo", aplica cache em disco, contingência (fallback) em erro
  transitório e devolve o objeto validado com o registro da chamada (`CallRecord`).
- `BatchGatewayClient`: junta as chamadas de várias threads e envia cada rodada como UM lote por provedor
  (Message Batches ou equivalente). Provedores sem lote nativo seguem no modo síncrono.

Quem usa o gateway pode trocar o tipo do registro sobrescrevendo `record` (ex.: converter para o modelo do projeto).
"""

from __future__ import annotations

import hashlib
import json
import logging
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, TypeVar

from pydantic import BaseModel

from . import registry
from ._events import event, log
from .contract import Part, Provider, ProviderError, ProviderResponse, Request, Usage

T = TypeVar("T", bound=BaseModel)


def short_hash(text: str) -> str:
    """Hash curto (12 caracteres) de um texto, para versionar prompts e esquemas."""
    return hashlib.sha256(text.encode()).hexdigest()[:12]


@dataclass(frozen=True)
class GatewayConfig:
    """Opções do gateway.

    Attributes:
        default_provider: provedor de modelos sem prefixo ("claude-x" → default_provider:claude-x).
        effort: esforço de raciocínio repassado ao provedor ("" = padrão do modelo).
        timeout_s: tempo limite padrão do SDK.
        max_retries: novas tentativas do próprio SDK em erro de rede/limite de taxa.
        provider_options: opções específicas por provedor (viram argumentos da fábrica do registro).
        cache_dir: pasta do cache em disco; None desliga o cache.
        refresh_cache: True ignora o que está no cache (mas grava as respostas novas).
        batch_collect_window_s: lote: quanto a chamada mais antiga espera a rodada fechar.
        batch_poll_interval_s: lote: intervalo entre consultas ao provedor.
        batch_max_hours: lote: prazo máximo de um lote.
        heartbeat_s: lote: aviso "ainda em processamento" (no máximo um por minuto); 0 desliga.
    """

    default_provider: str = "anthropic"
    effort: str = ""
    timeout_s: float = 600
    max_retries: int = 2
    provider_options: dict[str, dict[str, Any]] = field(default_factory=dict)
    cache_dir: Path | None = None
    refresh_cache: bool = False
    batch_collect_window_s: float = 5
    batch_poll_interval_s: float = 30
    batch_max_hours: float = 24
    heartbeat_s: float = 30


@dataclass
class CallRecord:
    """Rastro de uma chamada: tarefa, modelo pedido e efetivo, tempo, tokens, origem (cache, lote) e hashes."""

    task: str
    provider: str
    model: str
    resolved_model: str
    start: datetime
    duration_s: float
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0
    from_cache: bool = False
    via_batch: bool = False
    batch_id: str | None = None
    prompt_hash: str = ""
    schema_hash: str = ""
    response: dict[str, Any] = field(default_factory=dict)


class DiskCache:
    """Respostas em disco por requisição: <tarefa>_<provedor>_<hash>.json, com o id efetivo do modelo."""

    def __init__(self, folder: Path):
        self.folder = folder
        folder.mkdir(parents=True, exist_ok=True)

    def file(self, prov: str, req: Request, output: type[BaseModel]) -> Path:
        """Arquivo de cache da requisição: tarefa + provedor + hash de (modelo, prompt, conteúdo, schema)."""
        return self.folder / f"{req.task}_{prov}_{req.key(output, prov)[:24]}.json"

    def get(self, prov: str, req: Request, output: type[T]) -> tuple[T, str] | None:
        """(objeto validado de novo contra o schema atual, id efetivo do modelo), ou None sem arquivo."""
        file = self.file(prov, req, output)
        if not file.exists():
            return None
        data = json.loads(file.read_text(encoding="utf-8"))
        return output.model_validate(data["response"]), data.get("resolved_model", "")

    def put(self, prov: str, req: Request, output: type[BaseModel], resp: ProviderResponse) -> None:
        """Grava a resposta (e o id efetivo do modelo)."""
        content = {"resolved_model": resp.resolved_model, "response": resp.obj.model_dump(mode="json")}
        self.file(prov, req, output).write_text(json.dumps(content, ensure_ascii=False), encoding="utf-8")


class GatewayClient:
    """Cliente síncrono: roteia para o provedor do modelo, usa cache em disco e contingência."""

    simulated = False
    via_batch = False

    def __init__(self, config: GatewayConfig, instances: dict[str, Provider] | None = None):
        """
        Args:
            config: opções do gateway.
            instances: provedores já instanciados por nome (testes, configuração própria); têm prioridade sobre o
                registro.
        """
        self.config = config
        self._instances = instances or {}
        self.cache = DiskCache(config.cache_dir) if config.cache_dir is not None else None

    def provider(self, name: str) -> Provider:
        """Instância do provedor pelo nome (injetada ou criada pelo registro com as opções do provedor)."""
        if name in self._instances:
            return self._instances[name]
        c = self.config
        return registry.get(name, timeout_s=c.timeout_s, max_retries=c.max_retries, **c.provider_options.get(name, {}))

    def _request(self, task: str, system: str, parts: list[Part], model: str, max_tokens: int) -> tuple[str, Request]:
        """Separa "provedor:modelo" e monta a requisição neutra (com o esforço de raciocínio configurado)."""
        prov, mid = registry.split_model(model, self.config.default_provider)
        return prov, Request(task=task, system=system, parts=parts, model=mid, max_tokens=max_tokens, effort=self.config.effort)

    # ------------------------------------------------------------------ cache em disco
    def _from_cache(self, prov: str, req: Request, output: type[T]) -> tuple[T, Any] | None:
        """Resposta guardada para a mesma requisição (registrada com `from_cache=True`, sem tokens), ou None."""
        if self.cache is None or self.config.refresh_cache:
            return None
        hit = self.cache.get(prov, req, output)
        if hit is None:
            return None
        obj, resolved = hit
        return obj, self._call(prov, req, output, obj, None, 0.0, datetime.now(), resolved_model=resolved, from_cache=True)

    def _store(self, prov: str, req: Request, output: type[BaseModel], resp: ProviderResponse) -> None:
        if self.cache is not None:
            self.cache.put(prov, req, output, resp)

    def _call(
        self,
        prov: str,
        req: Request,
        output: type[BaseModel],
        obj: BaseModel,
        resp: ProviderResponse | None,
        dur: float,
        start: datetime,
        resolved_model: str = "",
        from_cache: bool = False,
    ) -> Any:
        """Registro da chamada (passa por `record`, que quem usa o gateway pode sobrescrever)."""
        u = resp.usage if resp else Usage()  # resposta do cache não consumiu tokens
        return self.record(
            CallRecord(
                task=req.task,
                provider=prov,
                model=f"{prov}:{req.model}",
                resolved_model=resp.resolved_model if resp else resolved_model,
                start=start,
                duration_s=round(dur, 2),
                input_tokens=u.input,
                output_tokens=u.output,
                cache_read_tokens=u.cache_read_tokens,
                cache_write_tokens=u.cache_write_tokens,
                from_cache=from_cache,
                via_batch=bool(resp and resp.via_batch),
                batch_id=resp.batch_id if resp else None,
                prompt_hash=short_hash(req.system),
                schema_hash=short_hash(json.dumps(output.model_json_schema(), sort_keys=True)),
                response=obj.model_dump(mode="json"),
            )
        )

    def record(self, rec: CallRecord) -> Any:
        """O registro devolvido junto com a resposta; padrão: o próprio `CallRecord`."""
        return rec

    # ------------------------------------------------------------------ chamada
    def structured(
        self,
        *,
        task: str,
        system: str,
        parts: list[Part],
        output: type[T],
        model: str,
        max_tokens: int,
        meta: dict[str, Any],
        fallback: str | None = None,
        timeout_s: float | None = None,
    ) -> tuple[T, Any]:
        """Faz uma chamada com saída estruturada e devolve o objeto validado e o registro da chamada.

        Ordem: cache em disco (se ligado e sem `refresh_cache`) → provedor do modelo → em erro transitório, uma nova
        chamada com o modelo de `fallback`. A resposta válida é gravada no cache.

        Args:
            task: nome da tarefa (entra no cache, no log e no registro).
            system: prompt de sistema.
            parts: conteúdo do pedido (texto, imagens e PDFs).
            output: modelo Pydantic esperado na resposta.
            model: "provedor:modelo" (sem prefixo, vale `default_provider`).
            max_tokens: limite de tokens de saída.
            meta: dados extras de rastreio (no lote, `meta["ticket"]` entra no id da requisição).
            fallback: modelo de contingência, usado em erro transitório; None desliga.
            timeout_s: limite de cada tentativa no provedor; None usa o padrão do SDK.

        Returns:
            (objeto validado do tipo `output`, registro da chamada).

        Raises:
            ProviderError: erro do provedor que não é transitório, ou sem modelo de contingência.
        """
        prov, req = self._request(task, system, parts, model, max_tokens)
        req.timeout_s = timeout_s
        # 1. Mesma requisição já respondida antes: devolve do cache, sem custo.
        if (hit := self._from_cache(prov, req, output)) is not None:
            return hit
        # 2. Chama o provedor do modelo, medindo o tempo.
        start, t0 = datetime.now(), time.perf_counter()
        try:
            resp = self.provider(prov).generate(req, output)
        except ProviderError as e:
            # 3. Erro transitório com contingência configurada: tenta o outro modelo. Senão, repassa o erro.
            if not (e.transient and fallback and fallback != model):
                raise
            event("llm_fallback", logging.WARNING, task=task, model=model, fallback=fallback, error=str(e))
            return self.structured(
                task=task,
                system=system,
                parts=parts,
                output=output,
                model=fallback,
                max_tokens=max_tokens,
                meta=meta,
                timeout_s=timeout_s,
            )
        # 4. Resposta válida: guarda no cache e devolve com o registro da chamada.
        self._store(prov, req, output, resp)
        return resp.obj, self._call(prov, req, output, resp.obj, resp, time.perf_counter() - t0, start)


# --------------------------------------------------------------------------- lote (Message Batches e equivalentes)
@dataclass
class _Pending:
    custom_id: str
    provider: str
    req: Request
    output: type[BaseModel]
    created: float = field(default_factory=time.monotonic)
    ready: threading.Event = field(default_factory=threading.Event)
    obj: BaseModel | None = None
    call: Any = None
    error: Exception | None = None


class BatchGatewayClient(GatewayClient):
    """Cliente que junta as chamadas de várias threads ("pipelines") e envia cada rodada como um lote assíncrono.

    Cada pipeline avisa `register_pipeline()` ao começar e `close_pipeline()` ao terminar: a rodada fecha quando todos
    os pipelines ativos estão esperando resposta, ou quando a chamada mais antiga passou de `batch_collect_window_s`.
    """

    via_batch = True

    def __init__(self, config: GatewayConfig, instances: dict[str, Provider] | None = None):
        super().__init__(config, instances)
        # Trava + sinal compartilhados entre os pipelines (que enfileiram) e o coordenador (que envia os lotes).
        self._cond = threading.Condition()
        self._pending: list[_Pending] = []  # chamadas esperando o próximo lote
        self._active = 0  # pipelines em andamento
        self._stop = False
        self.batches: list[str] = []  # ids de todos os lotes enviados
        threading.Thread(target=self._coordinate, name="coordenador-lote", daemon=True).start()

    def register_pipeline(self) -> None:
        """Avisa que um pipeline começou (o coordenador espera todos antes de fechar uma rodada)."""
        with self._cond:
            self._active += 1

    def close_pipeline(self) -> None:
        """Avisa que um pipeline terminou."""
        with self._cond:
            self._active -= 1
            self._cond.notify_all()

    def close(self) -> None:
        """Encerra o coordenador de lotes."""
        with self._cond:
            self._stop = True
            self._cond.notify_all()

    def structured(
        self,
        *,
        task: str,
        system: str,
        parts: list[Part],
        output: type[T],
        model: str,
        max_tokens: int,
        meta: dict[str, Any],
        fallback: str | None = None,
        timeout_s: float | None = None,
    ) -> tuple[T, Any]:
        """Enfileira a chamada no próximo lote e bloqueia a thread até o resultado chegar.

        Cache em disco e provedores sem lote nativo seguem como no `GatewayClient`. `meta["ticket"]` entra no
        `custom_id` da requisição no lote.

        Raises:
            ProviderError: a requisição falhou no lote, ficou sem resultado ou o lote passou de `batch_max_hours`.
        """
        prov, req = self._request(task, system, parts, model, max_tokens)
        req.timeout_s = timeout_s
        if (hit := self._from_cache(prov, req, output)) is not None:
            return hit
        if not self.provider(prov).supports_batch:  # sem lote nativo: segue síncrono
            return super().structured(
                task=task,
                system=system,
                parts=parts,
                output=output,
                model=model,
                max_tokens=max_tokens,
                meta=meta,
                fallback=fallback,
                timeout_s=timeout_s,
            )
        # custom_id único no lote: pedido + tarefa + sufixo aleatório (o mesmo pedido pode repetir a tarefa).
        p = _Pending(custom_id=f"{meta.get('ticket', 'x')}-{task}-{uuid.uuid4().hex[:8]}", provider=prov, req=req, output=output)
        with self._cond:
            self._pending.append(p)
            self._cond.notify_all()
        p.ready.wait()  # até o coordenador entregar a resposta (ou o erro)
        if p.error:
            raise p.error
        return p.obj, p.call  # type: ignore[return-value]

    def _coordinate(self) -> None:
        """Laço da thread coordenadora: decide quando fechar uma rodada e enviá-la como lote (um por provedor)."""
        window = self.config.batch_collect_window_s
        while True:
            with self._cond:
                while not self._stop:
                    all_waiting = self._pending and len(self._pending) >= self._active
                    expired_window = self._pending and time.monotonic() - self._pending[0].created >= window
                    if all_waiting or expired_window:
                        break
                    self._cond.wait(timeout=0.2)
                if self._stop:
                    return
                batch, self._pending = self._pending, []  # o que chegar daqui em diante vai para a próxima rodada
            by_provider: dict[str, list[_Pending]] = {}
            for p in batch:
                by_provider.setdefault(p.provider, []).append(p)
            for prov, items in by_provider.items():
                try:
                    self._run(prov, items)
                except Exception as e:  # falha do lote inteiro: devolve o erro a cada pipeline
                    log.exception("falha no lote")
                    for p in items:
                        if not p.ready.is_set():
                            p.error = e
                            p.ready.set()

    def _run(self, prov: str, items: list[_Pending]) -> None:
        """Envia um lote a um provedor, espera terminar e entrega cada resultado à thread que o pediu."""
        provider = self.provider(prov)
        start, t0 = datetime.now(), time.perf_counter()
        batch_id = provider.create_batch([(p.custom_id, p.req, p.output) for p in items])
        self.batches.append(batch_id)
        event("batch_sent", provider=prov, batch_id=batch_id, requests=len(items), tasks=sorted({p.req.task for p in items}))

        c = self.config
        deadline = time.monotonic() + c.batch_max_hours * 3600
        last = time.monotonic()
        while not provider.batch_finished(batch_id):
            if time.monotonic() > deadline:
                raise ProviderError(f"lote {batch_id} não terminou no prazo")
            if c.heartbeat_s > 0 and time.monotonic() - last >= max(c.heartbeat_s, 60):  # no máximo um aviso por minuto
                event("batch_waiting", provider=prov, batch_id=batch_id, elapsed_s=round(time.perf_counter() - t0))
                last = time.monotonic()
            time.sleep(c.batch_poll_interval_s)
        dur = time.perf_counter() - t0
        event("batch_done", provider=prov, batch_id=batch_id, duration_s=round(dur, 1))
        results = provider.batch_results(batch_id, {p.custom_id: p.output for p in items})
        for p in items:
            r = results.get(p.custom_id, ProviderError(f"[{p.req.task}] sem resultado no lote {batch_id}"))
            if isinstance(r, Exception):
                p.error = r
            else:
                self._store(prov, p.req, p.output, r)
                p.obj, p.call = r.obj, self._call(prov, p.req, p.output, r.obj, r, dur, start)
            p.ready.set()
