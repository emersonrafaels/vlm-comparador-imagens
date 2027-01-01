"""Lote: vários relatórios com o mesmo pedido. Cada PDF e cada pasta de fotos vira uma comparação com a sua análise, igual às
feitas uma a uma.

O lote fica gravado a cada passo. Parar, cair o servidor ou falhar um PDF não perde o que já está pronto: continuar roda só
o que falta."""

from __future__ import annotations

import shutil
import threading
import time
import uuid
from collections import Counter
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from datetime import datetime
from pathlib import Path, PurePosixPath

from pydantic import BaseModel, Field

from .analysis import log
from .ingest import IngestError, ingest, is_photo, photo_order
from .models import (
    Batch,
    BatchItem,
    BatchSummary,
    Comparison,
    GroupResult,
    ItemResult,
    Run,
)
from .runs import RunError, RunManager, RunRequest
from .settings import Effort
from .store import LEVELS

SERVICE_PT = {
    "executed": "Executado", "partial": "Parcial", "not_executed": "Não executado",
    "undetermined": "Não dá para confirmar", "not_applicable": "Não se aplica",
}  # fmt: skip

LOOSE = "Fotos avulsas"  # as que não vieram dentro de uma pasta
BEAT_S, STALE_S = 5, 20  # sinal de vida de um lote em andamento e quanto tempo sem ele até contar como interrompido


class BatchRequest(BaseModel):
    """Pedido de lote; os arquivos chegam depois, um por vez."""

    title: str = Field("", max_length=120)
    prompt: str = Field(min_length=3, max_length=8000)
    main_model: str = ""
    fast_model: str = ""
    effort: Effort | None = None


class BatchError(ValueError):
    """Pedido recusado; a mensagem vai para a tela."""


def summarize_batch(b: Batch) -> BatchSummary:
    return BatchSummary(
        id=b.id, title=b.title, created_at=b.created_at, status=b.status, mode=b.mode, n_items=len(b.items),
        n_done=sum(i.status == "done" for i in b.items), n_errors=sum(i.status == "error" for i in b.items),
        services=Counter(i.result.service for i in b.items if i.result), cost_brl=round(sum(i.cost_brl for i in b.items), 4),
    )  # fmt: skip


def item_result(comparison: Comparison, run: Run) -> ItemResult:
    """Uma análise terminada → a linha do relatório. A tela e a planilha saem daqui, para não divergirem."""
    files = {i.id: i.file for i in comparison.images}
    many = len(run.pairs) > 1
    groups, reasons, pending, review = [], [], [], []
    for p in run.pairs:
        a = p.analysis
        name = p.spec.subject or f"Grupo {p.n}"
        prefix = f"{name}: " if many else ""
        groups.append(
            GroupResult(
                n=p.n, subject=p.spec.subject, thumbs=[files[i] for i in p.spec.images if i in files],
                service=a.service if a else "undetermined", service_reason=a.service_reason if a else "",
                pending=a.pending if a else [], change_level=a.change_level if a else None,
                n_changes=len(a.changes) if a else 0, error=None if a else p.error or "Não analisado.",
            )
        )  # fmt: skip
        where = f" ({name})" if many else ""
        if a is None:
            review.append(f"Grupo não analisado{where}")
            continue
        if a.service_reason and a.service != "not_applicable":
            reasons.append(prefix + a.service_reason)
        pending += [prefix + x for x in a.pending]
        if a.service == "undetermined":
            review.append(f"Não dá para confirmar o serviço{where}")
        if a.same_scene in ("no", "partial"):
            review.append(f"As fotos podem não ser do mesmo lugar{where}")
        if a.order_plausible == "no":
            review.append(f"A ordem das fotos parece errada{where}")
        if p.spec.confidence == "low" or any(c.confidence == "low" and c.relevance != "low" for c in a.changes):
            review.append(f"Confiança baixa{where}")
    done = [p.analysis for p in run.pairs if p.analysis]
    synthesis = run.synthesis
    headline = synthesis.headline if synthesis else done[0].prompt_answer if len(done) == 1 else ""
    return ItemResult(
        service=run.service, headline=headline or f"{len(done)} grupos comparados", reasons=reasons, pending=pending,
        attention=[*run.warnings, *(synthesis.attention if synthesis else [])], review=review,
        n_changes=sum(len(a.changes) for a in done), groups=groups,
        change_level=max((a.change_level for a in done), key=LEVELS.index, default=None),
    )  # fmt: skip


def needs_retry(item: BatchItem) -> bool:
    """Falhou inteiro ou tem grupo que falhou (os grupos prontos voltam das respostas guardadas, sem custo)."""
    return item.status == "error" or bool(item.status == "done" and item.result and item.result.failed_groups)


class BatchManager:
    """Recebe os arquivos e roda o lote numa thread própria, `parallel_pdfs` por vez; um lote de cada vez."""

    def __init__(self, runs: RunManager):
        self.runs, self.store, self.cfg = runs, runs.store, runs.cfg
        self._lock = threading.RLock()  # o lote é lido, alterado e gravado inteiro
        self._active: set[str] = set()  # os lotes em andamento neste processo
        runs.on_end.append(self._run_ended)

    # ------------------------------------------------------------------ montagem
    def create(self, req: BatchRequest) -> Batch:
        """Abre um lote vazio, à espera dos arquivos.

        Raises:
            BatchError: pedido vazio ou provedor sem credencial.
        """
        if not req.prompt.strip():
            raise BatchError("Escreva o que você quer saber sobre as imagens.")
        try:
            main, fast = self.runs.models(req.main_model, req.fast_model)
        except RunError as e:
            raise BatchError(str(e)) from e
        now = datetime.now()
        batch = Batch(
            id=f"L{now:%Y%m%d-%H%M%S}-{uuid.uuid4().hex[:6]}", title=req.title.strip() or f"Lote de {now:%d/%m/%Y %H:%M}",
            created_at=now, mode=self.cfg.execution.mode, prompt=req.prompt.strip(), main_model=main, fast_model=fast,
            effort=self.cfg.llm.effort if req.effort is None else req.effort,
        )  # fmt: skip
        self.store.save_batch(batch)
        return batch

    def add_file(self, batch_id: str, path: str, data: bytes) -> BatchItem:
        """Acrescenta um PDF, que vira um relatório, ou uma foto, que se junta às outras da mesma pasta num relatório só.

        O que não serve entra como erro: a base precisa mostrar o que ficou de fora.

        Args:
            path: caminho dentro da pasta escolhida, com "/". Dá o nome do relatório e junta as fotos.
            data: conteúdo, cortado um byte depois do limite.
        """
        limits = self.cfg.pipeline
        where = PurePosixPath(path.replace("\\", "/"))
        item = BatchItem(
            id=uuid.uuid4().hex[:8], file=where.name[:200] or "arquivo.pdf",
            folder="/".join(p for p in where.parts[:-1] if p not in ("/", ".", ".."))[:300], size_bytes=len(data),
        )  # fmt: skip
        if len(data) > limits.max_file_mb * 1024 * 1024:
            item.status, item.refused, item.error = "error", True, f"Passa do limite de {limits.max_file_mb} MB."
        elif data[:1024].lstrip().startswith(b"%PDF"):
            pass
        elif is_photo(data):
            return self._add_photo(batch_id, item, data)
        else:
            what = "um PDF" if where.suffix.lower() == ".pdf" else "um PDF nem uma imagem"
            item.status, item.refused, item.error = "error", True, f"Não é {what} que dê para abrir."
        with self._lock:
            batch = self._receiving(batch_id)
            self._append(batch, item)
            if item.status == "queued":
                target = self._file(batch_id, item)
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
            self.store.save_batch(batch)
        return item

    def _add_photo(self, batch_id: str, photo: BatchItem, data: bytes) -> BatchItem:
        """Põe a foto no relatório da pasta dela, criado na primeira. Reenviar o mesmo nome troca a foto."""
        parent, _, name = photo.folder.rpartition("/")
        name, limit = name or LOOSE, self.cfg.pipeline.max_images
        with self._lock:
            batch = self._receiving(batch_id)
            item = next((i for i in batch.items if i.photos and (i.folder, i.file) == (parent, name)), None)
            if item is None:
                item = BatchItem(id=photo.id, file=name, folder=parent, size_bytes=0)
                self._append(batch, item)
            if photo.file not in item.photos:
                item.photos.append(photo.file)
                item.size_bytes += len(data)
            if len(item.photos) > limit:
                item.status, item.refused = "error", True
                item.error = f"São {len(item.photos)} fotos: o limite é {limit} por relatório. Separe em pastas, uma por local."
                shutil.rmtree(self._photos(batch_id, item), ignore_errors=True)
            else:
                folder = self._photos(batch_id, item)
                folder.mkdir(parents=True, exist_ok=True)
                (folder / f"{item.photos.index(photo.file):03d}").write_bytes(data)
            self.store.save_batch(batch)
        return item

    def _receiving(self, batch_id: str) -> Batch:
        batch = self.get(batch_id)
        if batch.status != "receiving":
            raise BatchError("Este lote já começou: crie outro para incluir mais arquivos.")
        return batch

    def _append(self, batch: Batch, item: BatchItem) -> None:
        limit = self.cfg.pipeline.max_batch_files
        if len(batch.items) >= limit:
            raise BatchError(f"São relatórios demais: o limite é {limit} por lote.")
        batch.items.append(item)

    def get(self, batch_id: str) -> Batch:
        batch = self.store.batch(batch_id)
        if batch is None:
            raise BatchError("Lote não encontrado.")
        return batch

    def _file(self, batch_id: str, item: BatchItem) -> Path:
        return self.store.batches_folder / batch_id / f"{item.id}.pdf"

    def _photos(self, batch_id: str, item: BatchItem) -> Path:
        """Pasta com as fotos do relatório; o nome de cada arquivo é a posição em `item.photos`."""
        return self.store.batches_folder / batch_id / item.id

    # ------------------------------------------------------------------ execução
    def start(self, batch_id: str, retry: bool = False) -> Batch:
        """Começa ou continua: roda o que está na fila; com `retry`, também o que falhou.

        Raises:
            BatchError: já há lote em andamento, nada a fazer ou provedor sem credencial.
        """
        with self._lock:
            batch = self.get(batch_id)
            if batch.status in ("running", "stopping") or batch_id in self._active:
                raise BatchError("Este lote ainda está em andamento.")
            if self._active:
                raise BatchError("Já há um lote em andamento. Espere terminar ou pare o outro.")
            if batch.mode != self.cfg.execution.mode:
                raise BatchError("Este lote foi criado em outro modo (simulado ou API). Crie outro.")
            try:
                self.runs.models(batch.main_model, batch.fast_model)
            except RunError as e:
                raise BatchError(str(e)) from e
            if batch.status == "receiving":
                batch.items.sort(key=lambda i: (i.folder.lower(), i.file.lower()))
            for item in batch.items:
                if retry and needs_retry(item) and not item.refused:
                    item.status, item.error = "queued", None
            if not any(i.status == "queued" for i in batch.items):
                raise BatchError("Não há nada para analisar neste lote.")
            batch.status, batch.finished_at = "running", None
            self._beat(batch_id)
            self.store.save_batch(batch)
            self._active.add(batch_id)
        threading.Thread(target=self._work, args=(batch_id,), daemon=True, name=f"batch-{batch_id}").start()
        return batch

    def cancel(self, batch_id: str) -> None:
        """Para de pegar relatórios novos; os que estão em análise terminam."""

        def stop(b: Batch) -> None:
            if b.status == "running":
                b.status = "stopping"

        self._edit(batch_id, stop)

    def delete(self, batch_id: str) -> None:
        """Apaga o lote e as comparações dele. Análise em andamento é parada."""
        with self._lock:
            batch = self.get(batch_id)
            self.store.delete_batch(batch_id)
        for item in batch.items:
            if item.comparison_id:
                self._drop(item.comparison_id)

    def drop_comparison(self, comparison: Comparison) -> None:
        """Apaga uma comparação; se veio de um lote, a linha dela sai da base junto."""

        def change(b: Batch) -> None:
            b.items = [i for i in b.items if i.comparison_id != comparison.id]

        self._drop(comparison.id)
        if comparison.batch_id:
            self._edit(comparison.batch_id, change)

    def _drop(self, comparison_id: str) -> None:
        for run in self.store.runs(comparison_id):
            self.runs.cancel(run.id)
        self.store.delete(comparison_id)

    # ------------------------------------------------------------------ lote de processo que morreu
    def _alive(self, batch_id: str) -> Path:
        return self.store.batches_folder / batch_id / "alive"

    def _beat(self, batch_id: str) -> None:
        self._alive(batch_id).parent.mkdir(parents=True, exist_ok=True)
        self._alive(batch_id).touch()

    def close_interrupted(self) -> None:
        """Lotes sem sinal de vida (o processo parou no meio) ficam à espera de alguém continuar.

        Um lote rodando pelo terminal, em outro processo, dá sinal e fica como está.
        """
        with self._lock:
            for batch in self.store.batches():
                if batch.status not in ("running", "stopping") or batch.id in self._active:
                    continue
                alive = self._alive(batch.id)
                if not alive.exists() or time.time() - alive.stat().st_mtime > STALE_S:
                    self.interrupt(batch.id)

    def interrupt(self, batch_id: str) -> None:
        def change(b: Batch) -> None:
            if b.status not in ("running", "stopping"):  # terminou entre a leitura e agora
                return
            b.status = "interrupted"
            for item in b.items:
                if item.status == "running":
                    item.status = "queued"

        self._edit(batch_id, change)

    def _edit(self, batch_id: str, change: Callable[[Batch], object]) -> bool:
        """Lê, altera e grava; False se o lote foi apagado."""
        with self._lock:
            batch = self.store.batch(batch_id)
            if batch is None:
                return False
            change(batch)
            self.store.save_batch(batch)
            return True

    def _edit_item(self, batch_id: str, item_id: str, **fields) -> bool:
        def change(b: Batch) -> None:
            for item in b.items:
                if item.id == item_id:
                    for k, v in fields.items():
                        setattr(item, k, v)

        return self._edit(batch_id, change)

    def _work(self, batch_id: str) -> None:
        log.event("batch_start", batch=batch_id)
        n, ended = self.cfg.pipeline.parallel_pdfs, threading.Event()

        def beat() -> None:
            while not ended.wait(BEAT_S) and self.store.batch(batch_id):
                self._beat(batch_id)

        threading.Thread(target=beat, daemon=True, name=f"beat-{batch_id}").start()
        try:
            with ThreadPoolExecutor(n) as pool:
                list(pool.map(lambda _: self._drain(batch_id), range(n)))
        finally:
            ended.set()

            def close(b: Batch) -> None:
                b.status = "canceled" if any(i.status == "queued" for i in b.items) else "done"
                b.finished_at = datetime.now()

            with self._lock:
                self._edit(batch_id, close)
                self._active.discard(batch_id)
            self._alive(batch_id).unlink(missing_ok=True)
            with suppress(OSError):  # só some se não sobrou arquivo por ler
                self._alive(batch_id).parent.rmdir()
            log.event("batch_end", batch=batch_id)

    def _drain(self, batch_id: str) -> None:
        while item := self._take(batch_id):
            try:
                self._process(batch_id, item)
            except Exception as e:  # noqa: BLE001 — um relatório com erro não para os outros
                if not isinstance(e, IngestError | RunError):
                    log.logger.exception("falha no lote %s, arquivo %s", batch_id, item.id)
                error = str(e)[:800] or type(e).__name__
                self._edit_item(batch_id, item.id, status="error", error=error, finished_at=datetime.now())

    def _take(self, batch_id: str) -> BatchItem | None:
        """O próximo da fila, já marcado como em andamento."""
        with self._lock:
            batch = self.store.batch(batch_id)
            if batch is None or batch.status != "running":
                return None
            item = next((i for i in batch.items if i.status == "queued"), None)
            if item:
                item.status = "running"
                self.store.save_batch(batch)
            return item

    def _process(self, batch_id: str, item: BatchItem) -> None:
        comparison = self.store.comparison(item.comparison_id) if item.comparison_id else None
        if comparison is None:
            comparison = self._ingest(batch_id, item)
        batch = self.store.batch(batch_id)
        if batch:
            req = RunRequest(
                prompt=batch.prompt, main_model=batch.main_model, fast_model=batch.fast_model, effort=batch.effort
            )  # fmt: skip
            self.runs.run_now(comparison, req)  # a linha é atualizada por _run_ended
        if self.store.batch(batch_id) is None:  # apagaram o lote no meio
            self._drop(comparison.id)

    def _ingest(self, batch_id: str, item: BatchItem) -> Comparison:
        path = self._photos(batch_id, item) if item.photos else self._file(batch_id, item)
        if not path.exists():
            raise IngestError("O arquivo enviado não está mais no servidor. Crie outro lote com ele.")
        if item.photos:
            order = sorted(range(len(item.photos)), key=lambda k: photo_order(item.photos[k]))
            files = [(item.photos[k], (path / f"{k:03d}").read_bytes()) for k in order]
        else:
            files = [(item.file, path.read_bytes())]
        now = datetime.now()
        cid = f"{now:%Y%m%d-%H%M%S}-{uuid.uuid4().hex[:6]}"
        folder = self.store.path(cid)
        try:
            images, pdfs = ingest(files, folder, self.cfg.pipeline)
        except Exception:
            shutil.rmtree(folder, ignore_errors=True)
            raise
        title = item.file if item.photos else Path(item.file).stem
        comparison = Comparison(
            id=cid, title=title[:120], created_at=now, images=images, pdfs=pdfs, batch_id=batch_id
        )  # fmt: skip
        self.store.add(comparison)
        self._edit_item(batch_id, item.id, comparison_id=cid, n_images=len(images))
        if item.photos:  # os originais já estão na comparação
            shutil.rmtree(path, ignore_errors=True)
        else:
            path.unlink(missing_ok=True)
        return comparison

    def _run_ended(self, run: Run) -> None:
        """Atualiza a linha do lote, tanto na execução dele quanto numa análise refeita depois, à mão."""
        comparison = self.store.comparison(run.comparison_id)
        if comparison is None or not comparison.batch_id:
            return

        def change(b: Batch) -> None:
            item = next((i for i in b.items if i.comparison_id == run.comparison_id), None)
            if item is None:
                return
            item.cost_brl = round(item.cost_brl + run.cost_brl, 4)
            if run.status == "done":
                item.status, item.error, item.run_id = "done", None, run.id
                item.result, item.n_unpaired = item_result(comparison, run), len(run.unpaired)
                item.duration_s, item.finished_at = run.duration_s, datetime.now()
            elif item.result:  # refazer deu errado: vale o resultado que já havia
                item.status = "done"
            else:
                item.status, item.run_id, item.finished_at = "error", run.id, datetime.now()
                item.error = run.error or "A análise foi parada."

        self._edit(comparison.batch_id, change)
