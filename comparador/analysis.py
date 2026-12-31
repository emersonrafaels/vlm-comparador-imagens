"""A análise: forma os pares, encaixa e mede as fotos, compara cada par com o modelo e consolida a conclusão."""

from __future__ import annotations

import time
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from threading import RLock

from llm_gateway import Part, ProviderError, TextPart
from obslog import EventLogger

from . import llm_schemas as s
from .alignment import compare_pixels
from .llm import LlmClient
from .models import (
    Box,
    Change,
    Comparison,
    ImageItem,
    KeyPoint,
    LlmCall,
    PairAnalysis,
    PairResult,
    PairSpec,
    Run,
    Stage,
    Synthesis,
    Unpaired,
)
from .settings import Settings
from .vision import image_part

log = EventLogger("comparador")


class Canceled(Exception):
    """A pessoa parou a análise."""


def sequence_pairs(images: list[ImageItem]) -> tuple[list[PairSpec], list[Unpaired]]:
    """Pares na ordem: 1 e 2, 3 e 4... Se a legenda diz que a ordem do par é a contrária, inverte."""
    pairs = []
    for a, b in zip(images[::2], images[1::2], strict=False):
        by_caption = {a.hint, b.hint} == {"before", "after"}
        if by_caption and a.hint == "after":
            a, b = b, a
        reason = "A legenda ou o nome do arquivo diz qual é o antes e o depois." if by_caption else "Pela ordem das imagens."
        pairs.append(PairSpec(before=a.id, after=b.id, reason=reason, basis="caption" if by_caption else "sequence"))
    rest = [Unpaired(image=images[-1].id, reason="Sobrou sem par na sequência.")] if len(images) % 2 else []
    return pairs, rest


class Analyzer:
    """Executa uma `Run`, avisando `save` a cada avanço."""

    def __init__(
        self, cfg: Settings, llm: LlmClient, comparison: Comparison, folder: Path, run: Run,
        save: Callable[[Run], None], canceled: Callable[[], bool] = lambda: False,
    ):  # fmt: skip
        self.cfg, self.llm, self.comparison, self.folder, self.run = cfg, llm, comparison, folder, run
        self._save, self._canceled = save, canceled
        self.images = {i.id: i for i in comparison.images}
        self._lock = RLock()  # os pares terminam em threads diferentes e gravam na mesma Run

    # ------------------------------------------------------------------ fluxo
    def execute(self, manual: list[PairSpec] | None = None) -> None:
        """Preenche a `Run`. Um par que falha não derruba os outros; se todos falham, a análise termina em erro.

        Raises:
            Canceled: a pessoa pediu para parar.
            ProviderError: o modelo falhou ao formar os pares.
        """
        run = self.run
        with self._stage("pairing"):
            specs, run.unpaired = self._pair(manual)
            limit = self.cfg.pipeline.max_pairs
            if len(specs) > limit:
                run.warnings.append(f"Foram formados {len(specs)} pares; só os {limit} primeiros são analisados.")
                specs = specs[:limit]
            run.pairs = [PairResult(n=n, spec=spec) for n, spec in enumerate(specs, 1)]
        if not run.pairs:
            run.status, run.error = (
                "error",
                "Nenhum par de antes e depois foi encontrado. Forme os pares à mão e analise de novo.",
            )
            return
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
        t0 = time.perf_counter()
        with log.timed("stage", name):
            yield
        self.run.stage_durations_s[name] = round(time.perf_counter() - t0, 2)
        self.run.completed_stages.append(name)
        self.save()

    def _add_call(self, call: LlmCall) -> None:
        with self._lock:
            self.run.calls.append(call)

    # ------------------------------------------------------------------ pares
    def _pair(self, manual: list[PairSpec] | None) -> tuple[list[PairSpec], list[Unpaired]]:
        images = self.comparison.images
        if self.run.pairing == "manual":
            used = {i for p in manual or [] for i in (p.before, p.after)}
            return manual or [], [Unpaired(image=i.id, reason="Fora dos pares escolhidos.") for i in images if i.id not in used]
        if self.run.pairing == "sequence" or len(images) == 2:
            return sequence_pairs(images)
        model = self.run.fast_model
        parts: list[Part] = []
        for n, image in enumerate(images, 1):
            origin = f"PDF {image.pdf}, {image.name}" if image.pdf else f"arquivo {image.name}"
            caption = f'\nTexto ao lado no PDF: "{image.caption}"' if image.caption else ""
            parts.append(TextPart(f"IMAGEM {n} ({origin}){caption}"))
            parts.append(image_part(self._path(image.id), model, self.cfg.pipeline.pairing_image_side)[0])
        parts.append(
            TextPart(f"São {len(images)} imagens. Forme os pares de antes e depois.\nPedido da pessoa: {self.run.prompt}")
        )
        out, call = self.llm.call(
            "pairing", self.cfg.prompts.pairing, parts, s.PairingOut, model, self.cfg.models.fallback.fast, "Formação dos pares"
        )
        self._add_call(call)
        return self._from_model(out)

    def _from_model(self, out: s.PairingOut) -> tuple[list[PairSpec], list[Unpaired]]:
        """Números do modelo → ids, descartando o que não existe ou se repete; toda imagem sem par fica listada."""
        images = self.comparison.images
        specs, seen = [], set()
        for p in out.pairs:
            key = (p.before_image, p.after_image)
            if p.before_image == p.after_image or key in seen or not all(1 <= k <= len(images) for k in key):
                continue
            seen.add(key)
            before, after = (images[k - 1].id for k in key)
            specs.append(
                PairSpec(before=before, after=after, subject=p.subject, reason=p.reason, basis=p.basis, confidence=p.confidence)
            )
        used = {i for p in specs for i in (p.before, p.after)}
        reasons = {images[u.image - 1].id: u.reason for u in out.unpaired if 1 <= u.image <= len(images)}
        rest = [Unpaired(image=i.id, reason=reasons.get(i.id, "Sem correspondente.")) for i in images if i.id not in used]
        return specs, rest

    # ------------------------------------------------------------------ um par
    def _path(self, image_id: str) -> Path:
        return self.folder / "images" / self.images[image_id].file

    def _align(self, pair: PairResult) -> None:
        a, b = pair.spec.before, pair.spec.after
        try:
            pair.diff = compare_pixels(self._path(a), self._path(b), self.folder / "pairs", f"{a}_{b}")
        except Exception as e:  # noqa: BLE001 — o encaixe é apoio visual: sem ele a comparação continua
            log.event("alignment_failed", 30, pair=pair.n, error=str(e)[:300])

    def _compare(self, pair: PairResult) -> None:
        if self._canceled():
            return
        pair.status = "running"
        self.save()
        try:
            pair.analysis = self._ask(pair)
            pair.status = "done"
        except Exception as e:  # noqa: BLE001 — um par com erro não derruba os outros
            pair.status, pair.error = "error", str(e)[:500]
            log.event("pair_failed", 40, pair=pair.n, error=pair.error)
            if not isinstance(e, ProviderError):
                log.logger.exception("falha inesperada no par %s", pair.n)
        self.save()

    def _ask(self, pair: PairResult) -> PairAnalysis:
        model = self.run.main_model
        parts: list[Part] = []
        sizes = []
        for label, image_id in (("ANTES", pair.spec.before), ("DEPOIS", pair.spec.after)):
            image = self.images[image_id]
            part, w, h = image_part(self._path(image_id), model)
            taken = f"; foto tirada em {image.taken_at:%d/%m/%Y %H:%M}" if image.taken_at else ""
            caption = f'\nTexto ao lado no PDF: "{image.caption}"' if image.caption else ""
            parts += [TextPart(f"Imagem {label} ({w} x {h} pixels{taken}){caption}"), part]
            sizes.append((w, h))
        subject = f"O par mostra: {pair.spec.subject}\n" if pair.spec.subject else ""
        parts.append(TextPart(f"{subject}Pedido da pessoa:\n{self.run.prompt}"))
        out, call = self.llm.call(
            "compare",
            self.cfg.prompts.compare,
            parts,
            s.PairOut,
            model,
            self.cfg.models.fallback.main,
            f"Comparação do par {pair.n}",
        )
        self._add_call(call)
        return to_analysis(out, *sizes)

    # ------------------------------------------------------------------ síntese
    def _synthesize(self) -> None:
        """Conclusão do conjunto; se falhar, os pares continuam valendo e a tela avisa."""
        blocks = []
        for p in self.run.pairs:
            title = f"PAR {p.n}" + (f": {p.spec.subject}" if p.spec.subject else "")
            if p.analysis:
                body = p.analysis.model_dump_json(
                    exclude={
                        "changes": {"__all__": {"before_box", "after_box"}},
                        "before_description": True,
                        "after_description": True,
                    }
                )
            else:
                body = f"A comparação deste par falhou: {p.error}"
            blocks.append(f"{title}\n{body}")
        parts: list[Part] = [TextPart("\n\n".join(blocks)), TextPart(f"Pedido da pessoa:\n{self.run.prompt}")]
        try:
            out, call = self.llm.call(
                "synthesis", self.cfg.prompts.synthesis, parts, s.SynthesisOut, self.run.fast_model,
                self.cfg.models.fallback.fast, "Síntese dos pares",
            )  # fmt: skip
        except ProviderError as e:
            self.run.warnings.append(f"A síntese do conjunto falhou ({e}); os pares abaixo estão completos.")
            return
        self._add_call(call)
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


def to_analysis(out: s.PairOut, before: tuple[int, int], after: tuple[int, int]) -> PairAnalysis:
    """Resposta do modelo → resultado do par, com as mudanças numeradas e as caixas em frações."""
    changes = [
        Change(
            n=n,
            before_box=to_box(c.before_box, before),
            after_box=to_box(c.after_box, after),
            **c.model_dump(exclude={"before_box", "after_box"}),
        )
        for n, c in enumerate(out.changes, 1)
    ]
    data = out.model_dump(exclude={"changes"})
    if not changes:
        data["change_level"] = "none"
    return PairAnalysis(**data, changes=changes)
