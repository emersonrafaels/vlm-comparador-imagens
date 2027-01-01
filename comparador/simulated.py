"""Provedor simulado: responde no formato certo sem chamar modelo nenhum (demonstração sem chave e testes).

As regiões vêm da diferença de pixels, só para a tela ter o que mostrar; os textos dizem que são simulados. Não serve para
medir qualidade."""

from __future__ import annotations

import re

import cv2
import numpy as np
from llm_gateway import ImagePart, Provider, ProviderResponse, Request, TextPart, Usage

from . import llm_schemas as s
from .alignment import difference, homography
from .ingest import moment_hint, split_by_moment, subject_of


class SimulatedProvider(Provider):
    name = "simulated"

    def generate(self, req: Request, output):
        images = [p.data for p in req.parts if isinstance(p, ImagePart)]
        if output is s.SequenceOut:
            obj = _sequence(images)
        elif output is s.PairOut:
            obj = _pair(*images)
        elif output is s.PairingOut:
            obj = _pairing([p.text for p in req.parts if isinstance(p, TextPart)][: len(images)])
        else:
            obj = _synthesis(" ".join(p.text for p in req.parts if isinstance(p, TextPart)))
        return ProviderResponse(obj=obj, usage=Usage(), resolved_model="simulado")


def _regions(before: bytes, after: bytes) -> tuple[list[tuple[s.BoxPx, s.BoxPx]], float]:
    """Regiões que diferem, em pixels de cada imagem, e a parte da área que mudou."""
    a, b = (cv2.imdecode(np.frombuffer(x, np.uint8), cv2.IMREAD_COLOR) for x in (before, after))
    (h, w), (hb, wb) = a.shape[:2], b.shape[:2]
    m = homography(a, b)
    if m is None:  # sem encaixe: estica o depois sobre o antes
        m = np.diag([w / wb, h / hb, 1.0])
    mask = cv2.warpPerspective(np.full((hb, wb), 255, np.uint8), m, (w, h), flags=cv2.INTER_NEAREST)
    _, changed = difference(a, cv2.warpPerspective(b, m, (w, h)), mask)
    side = max(9, max(w, h) // 40)  # junta pedaços próximos do mesmo objeto
    joined = cv2.morphologyEx(changed, cv2.MORPH_CLOSE, np.ones((side, side), np.uint8))
    contours, _ = cv2.findContours(joined, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    rects = sorted((cv2.boundingRect(c) for c in contours), key=lambda r: -r[2] * r[3])
    back = np.linalg.inv(m)

    def box(points: np.ndarray, width: int, height: int) -> s.BoxPx:
        x, y = np.clip(points[:, 0], 0, width), np.clip(points[:, 1], 0, height)
        return s.BoxPx(x1=round(x.min()), y1=round(y.min()), x2=round(x.max()), y2=round(y.max()))

    out = []
    for x, y, rw, rh in rects[:6]:
        if rw * rh < 0.001 * w * h:
            continue
        corners = np.float32([[x, y], [x + rw, y], [x + rw, y + rh], [x, y + rh]])
        out.append((box(corners, w, h), box(cv2.perspectiveTransform(corners[None], back)[0], wb, hb)))
    return out, cv2.countNonZero(changed) / (w * h)


def _pair(before: bytes, after: bytes) -> s.PairOut:
    regions, share = _regions(before, after)
    changes = [
        s.ChangeOut(
            title=f"Região {i} com diferença",
            kind="modified",
            description="Resposta simulada: nesta região os pixels diferem. Um modelo descreveria aqui o que mudou.",
            before_state="aparência do antes",
            after_state="aparência do depois",
            relevance="high" if i == 1 else "medium" if i == 2 else "low",
            confidence="low",
            before_box=a,
            after_box=b,
        )
        for i, (a, b) in enumerate(regions, 1)
    ]
    level = "none" if not changes else "minor" if share < 0.03 else "moderate" if share < 0.15 else "major"
    n = len(changes)
    text = f"Resposta simulada: {n} regiões com diferença de pixels." if n else "Resposta simulada: nenhuma região com diferença."
    return s.PairOut(
        before_description="Resposta simulada: descrição da imagem do antes.",
        after_description="Resposta simulada: descrição da imagem do depois.",
        same_scene="undetermined",
        same_scene_reason="O modo simulado não reconhece a cena.",
        order_plausible="undetermined",
        order_reason="O modo simulado não avalia a ordem.",
        changes=changes,
        unchanged=[],
        capture_differences=[],
        limitations=["Modo simulado: nenhum modelo analisou as imagens."],
        change_level=level,
        summary=text,
        service_reason="Resposta simulada: nenhum modelo avaliou o serviço.",
        service="undetermined",
        pending=[],
        prompt_answer=text + " Para uma resposta ao seu pedido, use o modo API.",
        answer_points=[f"Resposta simulada: tópico sobre a região {i}." for i in range(1, min(n, 3) + 1)],
    )


def _sequence(images: list[bytes]) -> s.SequenceOut:
    """O par do antes com o depois, com cada região projetada nas fotos do durante."""
    base = _pair(images[0], images[-1])
    middle = [(k, _to_frame(images[0], images[k - 1])) for k in range(2, len(images))]
    changes = [
        s.SequenceChangeOut(
            **c.model_dump(),
            during=[s.DuringOut(image=k, state=f"aparência na foto {k}", box=project(c.before_box)) for k, project in middle],
            first_image=2,
        )
        for c in base.changes
    ]
    return s.SequenceOut(
        **base.model_dump(exclude={"changes"}),
        changes=changes,
        during_descriptions=[
            s.DuringDescriptionOut(image=k, description="Resposta simulada: descrição da foto.") for k, _ in middle
        ],
        steps=[
            s.StepOut(from_image=k, to_image=k + 1, summary="Resposta simulada: um modelo contaria aqui o que foi feito.")
            for k in range(1, len(images))
        ],
    )


def _to_frame(first: bytes, other: bytes):
    """Função que leva uma caixa da primeira foto à outra."""
    a, b = (cv2.imdecode(np.frombuffer(x, np.uint8), cv2.IMREAD_COLOR) for x in (first, other))
    (h, w), (hb, wb) = a.shape[:2], b.shape[:2]
    m = homography(b, a)
    if m is None:
        m = np.diag([wb / w, hb / h, 1.0])

    def project(box: s.BoxPx) -> s.BoxPx:
        corners = np.float32([[box.x1, box.y1], [box.x2, box.y1], [box.x2, box.y2], [box.x1, box.y2]])
        x, y = cv2.perspectiveTransform(corners[None], m)[0].T
        x, y = np.clip(x, 0, wb), np.clip(y, 0, hb)
        return s.BoxPx(x1=round(x.min()), y1=round(y.min()), x2=round(x.max()), y2=round(y.max()))

    return project


def _pairing(labels: list[str]) -> s.PairingOut:
    """Pela legenda, quando ela conta a história inteira; senão, de duas em duas."""
    n = len(labels)
    quoted = [dict(re.findall(r'^(Seção|Texto)[^:\n]*: "(.*)"$', x, re.M)) for x in labels]
    hints = [moment_hint(q.get("Seção", "")) or moment_hint(x) for q, x in zip(quoted, labels, strict=True)]
    groups = split_by_moment(hints, [subject_of(q.get("Texto", "")) for q in quoted])
    groups = groups or [[i, i + 1] for i in range(0, n - 1, 2)]
    used = {i for g in groups for i in g}
    return s.PairingOut(
        groups=[
            s.GroupItem(
                images=[i + 1 for i in g], subject=f"Imagens {g[0] + 1} a {g[-1] + 1}",
                reason="Resposta simulada: pelas legendas ou em sequência.", basis="sequence", confidence="low",
            )
            for g in groups
        ],
        unpaired=[s.UnpairedItem(image=i + 1, reason="Resposta simulada: sobrou sozinha.") for i in range(n) if i not in used],
    )  # fmt: skip


def _synthesis(text: str) -> s.SynthesisOut:
    numbers = sorted({int(x) for x in re.findall(r"^GRUPO (\d+)", text, re.M)})
    return s.SynthesisOut(
        headline=f"Resposta simulada: {len(numbers)} grupos comparados",
        prompt_answer="Resposta simulada: use o modo API para uma conclusão sobre o conjunto.",
        key_points=[s.KeyPointOut(text="Resposta simulada: ponto que reúne os grupos.", pairs=numbers, relevance="medium")],
        attention=["Modo simulado: nenhum modelo analisou as imagens."],
    )
