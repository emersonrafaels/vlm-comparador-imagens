"""Leitura de fotos: data do EXIF e JPEG reduzido para envio a modelos de visão."""

from __future__ import annotations

import io
from datetime import datetime
from pathlib import Path

from PIL import ExifTags, Image, ImageOps


def exif_date(path: Path) -> datetime | None:
    """Data e hora em que a foto foi tirada, pelo EXIF; None se não houver."""
    try:
        exif = Image.open(path).getexif()
        text = exif.get_ifd(ExifTags.IFD.Exif).get(ExifTags.Base.DateTimeOriginal) or exif.get(ExifTags.Base.DateTime)
        return datetime.strptime(text, "%Y:%m:%d %H:%M:%S") if text else None
    except (OSError, ValueError, TypeError):
        return None


def jpeg_bytes(path: Path, max_side: int = 1568, quality: int = 85) -> bytes:
    """JPEG com a orientação do EXIF aplicada e reduzido ao lado máximo (menos tokens no modelo, mesmo conteúdo)."""
    img = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    if max(img.size) > max_side:
        img.thumbnail((max_side, max_side))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=quality)
    return buf.getvalue()
