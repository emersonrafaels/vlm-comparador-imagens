"""A análise: forma os grupos (antes, durantes e depois), encaixa e mede as fotos, compara cada grupo com o modelo e
consolida a conclusão. No código e no que fica gravado, um grupo se chama `pair`, tenha ele duas fotos ou mais."""

from __future__ import annotations

import time
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from threading import RLock
from typing import TypeVar

from llm_gateway import Part, ProviderError, TextPart
from obslog import EventLogger
from pydantic import BaseModel

from . import llm_schemas as s
from .alignment import compare_pixels
from .ingest import caption_groups, subject_of
from .llm import LlmClient
from .models import (
    Box,
    CallTrace,
    Change,
    Comparison,
    DuringState,
    ImageItem,
    KeyPoint,
    PairAnalysis,
    PairResult,
    PairSpec,
    PixelDiff,
    Run,
    Stage,
    Synthesis,
    Unpaired,
    overall_service,
)
from .settings import Settings
from .vision import image_part

log = EventLogger("comparador")
T = TypeVar("T", bound=BaseModel)


SYNTHESIS = "Síntese dos grupos"


class Canceled(Exception):
    """A pessoa parou a análise."""


class Observer:
    """Quem acompanha uma análise de perto. Este não faz nada; o backtest usa um que grava."""

    def stage(self, run: Run) -> None:
        """A análise entrou na etapa `run.stage`."""

    def call(self, call: CallTrace) -> None:
        """Uma chamada entrou na fila, começou ou terminou."""


_ORDER = {"before": 0, "during": 1, "after": 2}


def stage_labels(n: int) -> list[str]:
    """ANTES, DURANTE (numerado quando há mais de um) e DEPOIS para um grupo de `n` fotos."""
    middle = ["DURANTE"] if n == 3 else [f"DURANTE {i}" for i in range(1, n - 1)]
    return ["ANTES", *middle, "DEPOIS"]


def make_spec(ids: list[str], **fields) -> PairSpec:
    return PairSpec(before=ids[0], during=ids[1:-1], after=ids[-1], **fields)


def sequence_groups(images: list[ImageItem], size: int = 2) -> tuple[list[PairSpec], list[Unpaired]]:
    """Grupos na ordem das imagens.

    Se as legendas ou as seções do PDF contam a história inteira, elas definem os grupos (ver `split_by_moment`), que podem
    ter tamanhos diferentes. Senão, cortes de `size` em `size`; dentro de cada um, a legenda acerta a ordem quando pode.
    """
    by_moment, _ = caption_groups(images)
    if by_moment:
        return _caption_specs(images, by_moment)
    specs, rest = [], []
    for start in range(0, len(images), size):
        chunk = images[start : start + size]
        if len(chunk) < 2:
            rest = [Unpaired(image=chunk[0].id, reason="Sobrou sozinha na sequência.")]
            break
        hints = [i.hint for i in chunk]
        known = None not in hints and hints.count("before") == 1 and hints.count("after") == 1
        if known:
            chunk = sorted(chunk, key=lambda i: _ORDER[i.hint])
        reason = "A legenda ou o nome do arquivo diz qual é o antes e o depois." if known else "Pela ordem das imagens."
        specs.append(make_spec([i.id for i in chunk], reason=reason, basis="caption" if known else "sequence"))
    return specs, rest


def _pdf_text(image: ImageItem) -> str:
    """Seção e legenda da imagem, para o rótulo dela no pedido ao modelo."""
    section = f'\nSeção do PDF: "{image.section}"' if image.section else ""
    return section + (f'\nTexto ao lado no PDF: "{image.caption}"' if image.caption else "")


def _caption_specs(images: list[ImageItem], groups: list[list[int]]) -> tuple[list[PairSpec], list[Unpaired]]:
    reason = "As legendas, as seções do PDF ou os nomes dos arquivos dizem o momento de cada foto."
    used = {k for g in groups for k in g}
    specs = [
        make_spec(
            [images[k].id for k in g],
            subject=min((subject_of(images[k].caption) for k in g), key=len),
            reason=reason,
            basis="caption",
        )
        for g in groups
    ]
    return specs, [
        Unpaired(image=i.id, reason="Sem foto correspondente nas outras etapas.") for k, i in enumerate(images) if k not in used
    ]


class Analyzer:
    """Executa uma `Run`, avisando `save` a cada avanço."""

    def __init__(
        self, cfg: Settings, llm: LlmClient, comparison: Comparison, folder: Path, run: Run,
        save: Callable[[Run], None], canceled: Callable[[], bool] = lambda: False, observer: Observer | None = None,
    ):  # fmt: skip
        self.cfg, self.llm, self.comparison, self.folder, self.run = cfg, llm, comparison, folder, run
        self._save, self._canceled, self._observer = save, canceled, observer or Observer()
        self._traces: dict[str, CallTrace] = {}
        self.images = {i.id: i for i in comparison.images}
        self._lock = RLock()  # os grupos terminam em threads diferentes e gravam na mesma Run

    # ------------------------------------------------------------------ fluxo
    def execute(self, manual: list[PairSpec] | None = None) -> None:
        """Preenche a `Run`. Um grupo que falha não derruba os outros; se todos falham, a análise termina em erro.

        Raises:
            Canceled: a pessoa pediu para parar.
            ProviderError: o modelo falhou ao formar os grupos.
        """
        run = self.run
        with self._stage("pairing"):
            specs, run.unpaired = self._pair(manual)
            self._limit(specs, run.unpaired)
            limit = self.cfg.pipeline.max_pairs
            if len(specs) > limit:
                run.warnings.append(f"Foram formados {len(specs)} grupos; só os {limit} primeiros são analisados.")
                specs = specs[:limit]
            run.pairs = [PairResult(n=n, spec=spec) for n, spec in enumerate(specs, 1)]
        if not run.pairs:
            run.status, run.error = (
                "error",
                "Nenhum grupo de antes e depois foi encontrado. Use Analisar de novo e ajuste os grupos à mão.",
            )
            return
        for pair in run.pairs:  # já na fila: é o que dá o total de chamadas previsto
            self._trace("compare", self._label(pair))
        if len(run.pairs) > 1:
            self._trace("synthesis", SYNTHESIS)
        with self._stage("alignment"):
            for pair in run.pairs:
                self._check()
                self._align(pair)
        with self._stage("comparison"), ThreadPoolExecutor(self.cfg.pipeline.parallel_pairs) as pool:
            list(pool.map(self._compare, run.pairs))
        self._check()
        done = [p for p in run.pairs if p.status == "done"]
        if not done:
            run.status, run.error = "error", run.pairs[0].error
            return
        run.service = overall_service(run.pairs)
        if len(run.pairs) > 1:
            with self._stage("synthesis"):
                self._synthesize()
        run.status = "done"

    def _check(self) -> None:
        if self._canceled():
            raise Canceled

    def save(self) -> None:
        with self._lock:
            self.run.cost_usd = round(sum(c.cost_usd for c in self.run.calls), 6)
            self.run.cost_brl = round(self.run.cost_usd * self.cfg.costs.usd_brl_rate, 4)
            self._save(self.run)

    @contextmanager
    def _stage(self, name: Stage) -> Iterator[None]:
        self._check()
        self.run.stage = name
        self.save()
        self._observer.stage(self.run)
        t0 = time.perf_counter()
        with log.timed("stage", name):
            yield
        self.run.stage_durations_s[name] = round(time.perf_counter() - t0, 2)
        self.run.completed_stages.append(name)
        self.save()

    # ------------------------------------------------------------------ chamadas
    @staticmethod
    def _label(pair: PairResult) -> str:
        return f"Comparação do grupo {pair.n}"

    def _trace(self, task: str, label: str) -> CallTrace:
        """A chamada no acompanhamento, posta na fila na primeira vez."""
        trace = self._traces.get(label)
        if trace is None:
            trace = self._traces[label] = CallTrace(
                id=f"{self.run.id}:{len(self._traces)}", task=task, label=label, queued_at=datetime.now()
            )
            self._observer.call(trace)
        return trace

    def _call(self, task: str, system: str, parts: list[Part], output: type[T], model: str, fallback: str, label: str) -> T:
        """Chama o modelo, guarda o registro na `Run` e avisa quem acompanha.

        Raises:
            ProviderError: falha do provedor, já depois da contingência.
        """
        trace = self._trace(task, label)
        trace.status, trace.started_at, trace.model = "running", datetime.now(), model
        self._observer.call(trace)
        try:
            out, call = self.llm.call(task, system, parts, output, model, fallback, label)
        except Exception as e:
            trace.status, trace.error = "error", str(e)[:500] or type(e).__name__
            raise
        else:
            with self._lock:
                self.run.calls.append(call)
            trace.status, trace.model, trace.from_cache = "done", call.model, call.from_cache
            if not call.from_cache:
                trace.input_tokens = call.input_tokens + call.cache_read_tokens + call.cache_write_tokens
                trace.output_tokens, trace.cost_usd = call.output_tokens, call.cost_usd
            return out
        finally:
            trace.ended_at = datetime.now()
            self._observer.call(trace)

    def close(self) -> None:
        """Fim da análise, com qualquer desfecho: o que não chegou a ser chamado sai da fila."""
        for trace in self._traces.values():
            if trace.status in ("queued", "running"):
                trace.status, trace.ended_at = "canceled", datetime.now()
                self._observer.call(trace)

    # ------------------------------------------------------------------ grupos
    def _pair(self, manual: list[PairSpec] | None) -> tuple[list[PairSpec], list[Unpaired]]:
        images = self.comparison.images
        if self.run.pairing == "manual":
            used = {i for p in manual or [] for i in p.images}
            return manual or [], [Unpaired(image=i.id, reason="Fora dos grupos escolhidos.") for i in images if i.id not in used]
        if self.run.pairing == "sequence" or len(images) == 2:
            return sequence_groups(images, self.run.group_size)
        by_moment, enough = caption_groups(images)
        if enough:  # cada foto diz o lugar e o momento: não há o que perguntar ao modelo
            return _caption_specs(images, by_moment)
        model = self.run.fast_model
        parts: list[Part] = []
        for n, image in enumerate(images, 1):
            origin = f"PDF {image.pdf}, {image.name}" if image.pdf else f"arquivo {image.name}"
            caption = _pdf_text(image)
            parts.append(TextPart(f"IMAGEM {n} ({origin}){caption}"))
            parts.append(image_part(self._path(image.id), model, self.cfg.pipeline.pairing_image_side)[0])
        ask = f"São {len(images)} imagens. Forme os grupos do mesmo local, do antes ao depois."
        parts.append(TextPart(f"{ask}\nPedido da pessoa: {self.run.prompt}"))
        return self._from_model(
            self._call(
                "pairing", self.cfg.prompts.pairing, parts, s.PairingOut, model, self.cfg.models.fallback.fast,
                "Formação dos grupos",
            )
        )  # fmt: skip

    def _from_model(self, out: s.PairingOut) -> tuple[list[PairSpec], list[Unpaired]]:
        """Números do modelo → ids, descartando o que não existe ou se repete; toda imagem de fora fica listada."""
        images = self.comparison.images
        specs, seen = [], set()
        reasons = {images[u.image - 1].id: u.reason for u in out.unpaired if 1 <= u.image <= len(images)}
        for g in out.groups:
            numbers = [k for k in dict.fromkeys(g.images) if 1 <= k <= len(images)]
            if len(numbers) < 2 or tuple(numbers) in seen:
                continue
            seen.add(tuple(numbers))
            specs.append(make_spec([images[k - 1].id for k in numbers], **g.model_dump(exclude={"images"})))
        used = {i for p in specs for i in p.images}
        rest = [Unpaired(image=i.id, reason=reasons.get(i.id, "Sem correspondente.")) for i in images if i.id not in used]
        return specs, rest

    def _limit(self, specs: list[PairSpec], rest: list[Unpaired]) -> None:
        """Corta o grupo que passa do limite de fotos. Sai do meio: o antes e o depois ficam."""
        limit = self.cfg.pipeline.max_group_images
        for spec in specs:
            spec.during, over = spec.during[: limit - 2], spec.during[limit - 2 :]
            rest += [Unpaired(image=i, reason=f"Passou do limite de {limit} fotos por grupo.") for i in over]

    # ------------------------------------------------------------------ um grupo
    def _path(self, image_id: str) -> Path:
        return self.folder / "images" / self.images[image_id].file

    def _align(self, pair: PairResult) -> None:
        ids = pair.spec.images
        pair.diff = self._diff(pair.n, ids[0], ids[-1])
        if len(ids) > 2:
            pair.step_diffs = [self._diff(pair.n, a, b) for a, b in zip(ids, ids[1:], strict=False)]

    def _diff(self, n: int, a: str, b: str) -> PixelDiff | None:
        self._check()
        try:
            return compare_pixels(self._path(a), self._path(b), self.folder / "pairs", f"{a}_{b}")
        except Exception as e:  # noqa: BLE001 — o encaixe é apoio visual: sem ele a comparação continua
            log.event("alignment_failed", 30, pair=n, error=str(e)[:300])
            return None

    def _compare(self, pair: PairResult) -> None:
        if self._canceled():
            return
        pair.status = "running"
        self.save()
        try:
            pair.analysis = self._ask(pair)
            pair.status = "done"
        except Exception as e:  # noqa: BLE001 — um grupo com erro não derruba os outros
            pair.status, pair.error = "error", str(e)[:500]
            log.event("pair_failed", 40, pair=pair.n, error=pair.error)
            if not isinstance(e, ProviderError):
                log.logger.exception("falha inesperada no grupo %s", pair.n)
        self.save()

    def _ask(self, pair: PairResult) -> PairAnalysis:
        model = self.run.main_model
        parts: list[Part] = []
        sizes = []
        ids = pair.spec.images
        many = len(ids) > 2
        for n, (label, image_id) in enumerate(zip(stage_labels(len(ids)), ids, strict=True), 1):
            image = self.images[image_id]
            part, w, h = image_part(self._path(image_id), model)
            taken = f"; foto tirada em {image.taken_at:%d/%m/%Y %H:%M}" if image.taken_at else ""
            caption = _pdf_text(image)
            parts += [TextPart(f"Imagem {f'{n}, ' if many else ''}{label} ({w} x {h} pixels{taken}){caption}"), part]
            sizes.append((w, h))
        subject = f"As imagens mostram: {pair.spec.subject}\n" if pair.spec.subject else ""
        parts.append(TextPart(f"{subject}Pedido da pessoa:\n{self.run.prompt}"))
        out = self._call(
            "compare",
            self.cfg.prompts.compare + (self.cfg.prompts.sequence if many else ""),
            parts,
            s.SequenceOut if many else s.PairOut,
            model,
            self.cfg.models.fallback.main,
            self._label(pair),
        )
        return to_analysis(out, sizes)

    # ------------------------------------------------------------------ síntese
    def _synthesize(self) -> None:
        """Conclusão do conjunto; se falhar, os grupos continuam valendo e a tela avisa."""
        blocks = []
        for p in self.run.pairs:
            title = f"GRUPO {p.n}" + (f": {p.spec.subject}" if p.spec.subject else "") + f" ({len(p.spec.images)} fotos)"
            if p.analysis:
                body = p.analysis.model_dump_json(
                    exclude={
                        "changes": {"__all__": {"before_box": True, "after_box": True, "during": {"__all__": {"box"}}}},
                        "before_description": True,
                        "after_description": True,
                        "during_descriptions": True,
                    }
                )
            else:
                body = f"A comparação deste grupo falhou: {p.error}"
            blocks.append(f"{title}\n{body}")
        verdict = self.run.service
        if verdict != "not_applicable":
            blocks.append(f"PARECER DO CONJUNTO (service): {verdict}")
        parts: list[Part] = [TextPart("\n\n".join(blocks)), TextPart(f"Pedido da pessoa:\n{self.run.prompt}")]
        try:
            out = self._call(
                "synthesis", self.cfg.prompts.synthesis, parts, s.SynthesisOut, self.run.fast_model,
                self.cfg.models.fallback.fast, SYNTHESIS,
            )  # fmt: skip
        except ProviderError as e:
            self.run.warnings.append(f"A síntese do conjunto falhou ({e}); os grupos abaixo estão completos.")
            return
        numbers = {p.n for p in self.run.pairs}
        self.run.synthesis = Synthesis(
            headline=out.headline,
            prompt_answer=out.prompt_answer,
            attention=out.attention,
            key_points=[
                KeyPoint(text=k.text, pairs=[n for n in k.pairs if n in numbers], relevance=k.relevance) for k in out.key_points
            ],
        )


def to_box(px: s.BoxPx | None, size: tuple[int, int]) -> Box | None:
    """Pixels da imagem enviada → frações, dentro da imagem; None para caixa vazia."""
    if px is None:
        return None
    w, h = size
    x1, x2 = sorted(min(max(v, 0), w) for v in (px.x1, px.x2))
    y1, y2 = sorted(min(max(v, 0), h) for v in (px.y1, px.y2))
    if x2 - x1 < 2 or y2 - y1 < 2:
        return None
    return Box(x=round(x1 / w, 4), y=round(y1 / h, 4), w=round((x2 - x1) / w, 4), h=round((y2 - y1) / h, 4))


def to_analysis(out: s.PairOut, sizes: list[tuple[int, int]]) -> PairAnalysis:
    """Resposta do modelo → resultado do grupo, com as mudanças numeradas e as caixas em frações.

    O que o modelo diz de cada foto do durante vem com o número dela; aqui vira posição, e o que faltar fica vazio.
    """
    middle = range(2, len(sizes))  # números das fotos do durante
    changes = []
    for n, c in enumerate(out.changes, 1):
        extra = {}
        if isinstance(c, s.SequenceChangeOut):
            seen = {d.image: d for d in c.during}
            extra["during"] = [
                DuringState(state=seen[k].state, box=to_box(seen[k].box, sizes[k - 1])) if k in seen else DuringState()
                for k in middle
            ]
            extra["first_image"] = c.first_image if 2 <= c.first_image <= len(sizes) else None
        changes.append(
            Change(
                n=n,
                before_box=to_box(c.before_box, sizes[0]),
                after_box=to_box(c.after_box, sizes[-1]),
                **c.model_dump(exclude={"before_box", "after_box", "during", "first_image"}),
                **extra,
            )
        )
    data = out.model_dump(exclude={"changes", "during_descriptions", "steps"})
    if isinstance(out, s.SequenceOut):
        texts = {d.image: d.description for d in out.during_descriptions}
        steps = {x.from_image: x.summary for x in out.steps}
        data["during_descriptions"] = [texts.get(k, "") for k in middle]
        data["steps"] = [steps.get(k, "") for k in range(1, len(sizes))]
    if not changes:
        data["change_level"] = "none"
    return PairAnalysis(**data, changes=changes)
