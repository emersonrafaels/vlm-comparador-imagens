"""Imagem no tamanho exato que o modelo processa, para as coordenadas em pixels voltarem certas.

O Claude reduz imagens acima do limite antes de ler, e as coordenadas saem nesse tamanho reduzido. Enviando já nele, a
conversão para frações da imagem é direta."""

from __future__ import annotations

import io
import math
import re
from pathlib import Path

from llm_gateway import ImagePart
from PIL import Image

HIGH_RES = (2576, 4784)  # Claude 4.7 em diante: lado maior e tokens visuais
STANDARD = (1568, 1568)  # demais modelos


def limits(model: str) -> tuple[int, int]:
    """Limite de tamanho do modelo ("provedor:modelo")."""
    m = re.search(r"claude-(?:opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2})(?!\d))?", model)
    return HIGH_RES if m and (int(m[1]), int(m[2] or 0)) >= (4, 7) else STANDARD


def fit_size(width: int, height: int, max_edge: int, max_tokens: int) -> tuple[int, int]:
    """Maior tamanho com a mesma proporção que cabe no lado e nos tokens (blocos de 28 px), como a API calcula."""

    def fits(w: int, h: int) -> bool:
        cols, rows = math.ceil(w / 28), math.ceil(h / 28)
        return cols * 28 <= max_edge and rows * 28 <= max_edge and cols * rows <= max_tokens

    if fits(width, height):
        return width, height
    if height > width:
        h, w = fit_size(height, width, max_edge, max_tokens)
        return w, h
    aspect = width / height
    lo, hi = 1, width
    while lo + 1 < hi:
        mid = (lo + hi) // 2
        if fits(mid, max(round(mid / aspect), 1)):
            lo = mid
        else:
            hi = mid
    return lo, max(round(lo / aspect), 1)


def image_part(path: Path, model: str, max_side: int | None = None) -> tuple[ImagePart, int, int]:
    """(parte da requisição, largura, altura) da imagem no tamanho enviado; `max_side` reduz mais (miniaturas)."""
    edge, tokens = limits(model)
    with Image.open(path) as img:
        size = fit_size(*img.size, min(edge, max_side or edge), tokens)
        out = img if size == img.size else img.resize(size, Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        out.convert("RGB").save(buf, "JPEG", quality=90)
    return ImagePart(buf.getvalue()), *size
