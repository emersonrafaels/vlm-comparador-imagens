"""Arquivos enviados → imagens da comparação, na ordem, com a origem de cada uma."""

from __future__ import annotations

import io
import re
from pathlib import Path

from imaging.pdf_images import PdfError, read_pdf_images
from imaging.photo import exif_date
from PIL import Image, ImageOps, UnidentifiedImageError

from .models import ImageItem, Moment
from .settings import Pipeline

VIEW_MAX_SIDE = 3000  # o que fica guardado para a tela; o tamanho enviado ao modelo é calculado em `vision`

# legenda ou nome de arquivo que diz o momento da foto
_BEFORE = re.compile(
    r"(?<![a-zà-ÿ])(antes|before|estado (inicial|anterior)|situa[çc][ãa]o (encontrada|inicial|anterior))(?![a-zà-ÿ])", re.I
)
_AFTER = re.compile(
    r"(?<![a-zà-ÿ])(depois|after|estado final|situa[çc][ãa]o (final|atual)|servi[çc]o conclu[íi]do)(?![a-zà-ÿ])", re.I
)


class IngestError(ValueError):
    """Arquivo recusado; a mensagem vai para a tela."""


def moment_hint(text: str) -> Moment | None:
    """ "before" ou "after" quando o texto cita só um dos momentos."""
    before, after = bool(_BEFORE.search(text)), bool(_AFTER.search(text))
    return None if before == after else ("before" if before else "after")


def safe_name(name: str, used: set[str]) -> str:
    """Nome de arquivo sem caminho nem caracteres especiais, sem repetir os de `used`."""
    base = re.sub(r"[^\w.\- ()]+", "_", Path(name.replace("\\", "/")).name).strip(" .") or "arquivo"
    stem, suffix = Path(base).stem[:80], Path(base).suffix[:10]
    out, n = f"{stem}{suffix}", 2
    while out.lower() in used:
        out, n = f"{stem}_{n}{suffix}", n + 1
    used.add(out.lower())
    return out


def ingest(files: list[tuple[str, bytes]], folder: Path, limits: Pipeline) -> tuple[list[ImageItem], list[str]]:
    """Grava os originais em `folder/original` e as imagens normalizadas em `folder/images`.

    Args:
        files: (nome, conteúdo) na ordem enviada.

    Returns:
        (imagens na ordem dos arquivos e das páginas, nomes dos PDFs).

    Raises:
        IngestError: arquivo vazio, grande demais, de tipo não aceito, ou imagens demais.
    """
    (folder / "original").mkdir(parents=True, exist_ok=True)
    (folder / "images").mkdir(exist_ok=True)
    images: list[ImageItem] = []
    pdfs: list[str] = []
    used: set[str] = set()

    def add(data: bytes, original: bytes | None = None, **fields) -> None:
        if len(images) >= limits.max_images:
            raise IngestError(f"São imagens demais: o limite é {limits.max_images} por comparação. Divida em partes.")
        n = f"img{len(images) + 1:02d}"
        path = folder / "images" / f"{n}.jpg"
        width, height = _normalize(data, path)
        source = folder / "images" / f"{n}.exif"  # só para ler o EXIF do arquivo original
        source.write_bytes(original or data)
        taken = exif_date(source)
        source.unlink()
        images.append(
            ImageItem(
                id=n, file=path.name, width=width, height=height, size_bytes=len(original or data), taken_at=taken, **fields
            )
        )

    for raw_name, data in files:
        name = safe_name(raw_name, used)
        if not data:
            raise IngestError(f"{name}: o arquivo está vazio.")
        if len(data) > limits.max_file_mb * 1024 * 1024:
            raise IngestError(f"{name}: passa do limite de {limits.max_file_mb} MB.")
        original = folder / "original" / name
        original.write_bytes(data)
        if data[:1024].lstrip().startswith(b"%PDF"):
            try:
                found = read_pdf_images(original, limits.max_pdf_pages)
            except PdfError as e:
                raise IngestError(f"{name}: {e}.") from e
            pdfs.append(name)
            per_page: dict[int, int] = {}
            for item in found:
                k = per_page[item.page] = per_page.get(item.page, 0) + 1
                label = f"página {item.page}" + ("" if item.full_page else f", imagem {k}")
                add(
                    item.data, item.raw_jpeg, name=label, source="pdf_page" if item.full_page else "pdf_image",
                    pdf=name, page=item.page, caption=item.caption, hint=moment_hint(item.caption),
                )  # fmt: skip
        else:
            try:
                add(data, name=name, source="upload", hint=moment_hint(Path(raw_name).stem.replace("_", " ")))
            except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as e:
                raise IngestError(
                    f"{name}: não é uma imagem nem um PDF que dê para abrir (use JPG, PNG, WebP, TIFF ou PDF)."
                ) from e
    if len(images) < 2:
        where = "no PDF" if pdfs and len(files) == 1 else "nos arquivos"
        raise IngestError(f"É preciso ter pelo menos duas imagens para comparar; {where} só há {len(images)}.")
    return images, pdfs


def _normalize(data: bytes, target: Path) -> tuple[int, int]:
    """Aplica a orientação do EXIF, põe transparência sobre branco, limita o lado maior e grava em JPEG."""
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(data)))
    if img.mode in ("RGBA", "LA", "PA") or "transparency" in img.info:
        rgba = img.convert("RGBA")
        img = Image.alpha_composite(Image.new("RGBA", rgba.size, "white"), rgba)
    img = img.convert("RGB")
    img.thumbnail((VIEW_MAX_SIDE, VIEW_MAX_SIDE), Image.Resampling.LANCZOS)
    img.save(target, "JPEG", quality=93)
    return img.size
