"""Imagens desenhadas num PDF, na ordem de leitura e com a legenda de cada uma (pdfium).

Diferenças para `pdf_photos` (pypdf), pensado para o relatório em formato checklist:
- a ordem é a da página (linha por linha, da esquerda para a direita), não a dos recursos do PDF: num "antes | depois"
  lado a lado, a da esquerda vem primeiro;
- a mesma foto usada duas vezes aparece duas vezes (é um achado numa comparação); só sai o que se repete como logotipo;
- cada linha de texto vai para a imagem mais próxima, acima, abaixo ou ao lado: "Antes" e "Depois" não se misturam;
- título de seção ("Antes da pintura", "Pós-pintura") acompanha todas as fotos até o próximo, mesmo em outra página;
- PDF sem imagem embutida (desenho vetorial, exportado de CAD ou de tela) vira uma imagem por página.
"""

from __future__ import annotations

import hashlib
import io
import threading
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

from PIL import Image

MIN_SIDE_PX = 120  # menor que isso é ícone, logo ou caixa de marcação
MIN_DRAWN_PT = 50  # desenhada com menos de ~1,8 cm de lado: idem
LOGO_MAX_PT = 100  # repetida e com até ~3,5 cm de altura: logotipo de cabeçalho
BACKGROUND_SHARE = 0.8  # repetida e cobrindo esta fração da página: fundo ou marca-d'água
ABOVE_PT, BELOW_PT, BESIDE_PT = 40, 40, 150  # até onde uma linha de texto ainda é legenda da imagem
CAPTION_MAX_CHARS = 300

_LOCK = threading.Lock()  # o pdfium não aceita chamadas de duas threads ao mesmo tempo

Rect = tuple[float, float, float, float]  # esquerda, base, direita, topo (pontos; y cresce para cima)


@dataclass
class PdfImage:
    """Imagem de um PDF: arquivo (JPEG ou PNG), página (a partir de 1), legenda e se é a página inteira desenhada."""

    data: bytes
    page: int
    caption: str = ""
    section: str = ""  # título da seção em que a imagem está
    full_page: bool = False
    raw_jpeg: bytes | None = field(default=None, repr=False)  # JPEG original, quando há (mantém o EXIF)


class PdfError(ValueError):
    """PDF que não abre: corrompido, protegido por senha ou grande demais."""


def read_pdf_images(
    pdf: Path, max_pages: int = 100, render_scale: float = 2.0, is_section: Callable[[str], bool] = lambda _: False
) -> list[PdfImage]:
    """Imagens do PDF na ordem de leitura; sem imagem embutida, uma por página desenhada.

    Args:
        is_section: diz se uma linha de texto pode ser título de seção.

    Raises:
        PdfError: o arquivo não abre como PDF, pede senha ou passa de `max_pages`.
    """
    import pypdfium2 as pdfium

    with _LOCK:
        try:
            doc = pdfium.PdfDocument(pdf)
        except pdfium.PdfiumError as e:
            raise PdfError("o PDF não abre: pode estar corrompido ou protegido por senha") from e
        try:
            if len(doc) > max_pages:
                raise PdfError(f"o PDF tem {len(doc)} páginas; o limite é {max_pages}")
            found = _embedded(doc, is_section)
            if found:
                return found
            out = []
            for n, page in enumerate(doc, 1):
                out.append(PdfImage(_encode(page.render(scale=render_scale).to_pil()), n, full_page=True))
            return out
        finally:
            doc.close()


def _embedded(doc, is_section: Callable[[str], bool]) -> list[PdfImage]:
    import pypdfium2.raw as raw

    pages = []  # por página: caixas das imagens, linhas de texto e área
    for n, page in enumerate(doc, 1):
        boxes: list[tuple[Rect, Image.Image, bytes | None]] = []
        for obj in page.get_objects(filter=[raw.FPDF_PAGEOBJ_IMAGE], max_depth=8):
            try:
                left, bottom, right, top = obj.get_bounds()
                if min(right - left, top - bottom) < MIN_DRAWN_PT or min(obj.get_px_size()) < MIN_SIDE_PX:
                    continue
                # render=True aplica rotação, espelhamento e máscara da página; o arquivo cru não os tem
                pil = obj.get_bitmap(render=True, scale_to_original=True).to_pil()
                original = bytes(obj.get_data(decode_simple=True))
            except Exception:  # noqa: BLE001 — imagem que o pdfium não decodifica: segue com as outras
                continue
            boxes.append(((left, bottom, right, top), pil, original if original[:3] == b"\xff\xd8\xff" else None))
        boxes = _reading_order(boxes)
        pages.append((n, boxes, _lines(page), page.get_width() * page.get_height()))

    titles = _section_titles(pages, is_section)
    items: list[tuple[PdfImage, str, bool]] = []  # imagem, impressão digital, se tem tamanho de logotipo ou de fundo
    section = ""
    for n, boxes, lines, page_area in pages:
        here = titles.get(n, [])
        captions = _captions([x for x in lines if x not in here], [b[0] for b in boxes])
        for (box, pil, jpeg), caption in zip(boxes, captions, strict=True):
            digest = hashlib.sha1(pil.convert("RGB").tobytes()).hexdigest()
            width, height = box[2] - box[0], box[3] - box[1]
            decorative = height <= LOGO_MAX_PT or width * height >= BACKGROUND_SHARE * page_area
            section = next((t for r, t in reversed(here) if r[1] >= (box[1] + box[3]) / 2), section)
            items.append((PdfImage(_encode(pil), n, caption, section, raw_jpeg=jpeg), digest, decorative))
        section = here[-1][1] if here else section
    repeated = Counter(d for d, _ in {(d, i.page) for i, d, _ in items})
    return [i for i, d, decorative in items if not (decorative and repeated[d] > 1)]


def _section_titles(pages: list, is_section: Callable[[str], bool]) -> dict[int, list[tuple[Rect, str]]]:
    """Títulos de seção por página, de cima para baixo; vazio quando as linhas achadas são legenda, e não título.

    "Antes" escrito junto de uma foto também parece título. Só vale como seção quando vem antes da primeira foto, sozinho
    na sua altura da página, e quando há menos títulos do que fotos (algum deles cobre mais de uma).
    """
    titles = {n: sorted((x for x in lines if is_section(x[1])), key=lambda x: -x[0][3]) for n, _, lines, _ in pages}
    titles = {n: t for n, t in titles.items() if t}
    photos = [(n, b[0]) for n, boxes, _, _ in pages for b in boxes if b[0][3] - b[0][1] > LOGO_MAX_PT]
    if not titles or not photos:
        return {}
    first, (rect, _) = next((n, t[0]) for n, t in titles.items())
    if (first, -rect[1]) > (photos[0][0], -photos[0][1][3]):
        return {}
    if any(a[0][1] < b[0][3] for t in titles.values() for a, b in zip(t, t[1:], strict=False)):
        return {}
    return titles if sum(map(len, titles.values())) < len(photos) else {}


def _encode(pil: Image.Image) -> bytes:
    if pil.mode in ("RGBA", "LA", "P"):  # transparência sobre branco, como no papel
        rgba = pil.convert("RGBA")
        white = Image.new("RGBA", rgba.size, "white")
        pil = Image.alpha_composite(white, rgba)
    buf = io.BytesIO()
    pil.convert("RGB").save(buf, "JPEG", quality=93)
    return buf.getvalue()


def _reading_order(boxes: list) -> list:
    """Agrupa em linhas (caixas que se sobrepõem na vertical em mais da metade) e ordena cada uma da esquerda à direita."""
    rows: list[list] = []
    for b in sorted(boxes, key=lambda b: -b[0][3]):
        for row in rows:
            ref, cur = row[0][0], b[0]
            overlap = min(ref[3], cur[3]) - max(ref[1], cur[1])
            if overlap > 0.5 * min(ref[3] - ref[1], cur[3] - cur[1]):
                row.append(b)
                break
        else:
            rows.append([b])
    return [b for row in rows for b in sorted(row, key=lambda b: b[0][0])]


def _lines(page) -> list[tuple[Rect, str]]:
    tp = page.get_textpage()
    out = []
    for i in range(tp.count_rects()):
        rect = tp.get_rect(i)
        text = " ".join(tp.get_text_bounded(*rect).split())
        if text:
            out.append((rect, text))
    return out


def _captions(lines: list[tuple[Rect, str]], boxes: list[Rect]) -> list[str]:
    """Legenda de cada caixa: cada linha de texto vai só para a caixa mais próxima dela."""
    mine: list[list[tuple[Rect, str]]] = [[] for _ in boxes]
    for rect, text in lines:
        gaps = [(g, k) for k, box in enumerate(boxes) if (g := _gap(rect, box)) is not None]
        if gaps:
            mine[min(gaps)[1]].append((rect, text))
    return [" ".join(t for _, t in sorted(m, key=lambda x: (-round(x[0][3]), x[0][0])))[:CAPTION_MAX_CHARS].strip() for m in mine]


def _gap(line: Rect, box: Rect) -> float | None:
    """Distância da linha à caixa, relativa ao alcance de cada lado (0 a 1); None quando está longe demais."""
    if min(line[2], box[2]) - max(line[0], box[0]) > 0:  # mesma coluna
        middle = (line[1] + line[3]) / 2
        if middle >= box[3]:
            gap = max(0.0, line[1] - box[3]) / ABOVE_PT
        elif middle <= box[1]:
            gap = max(0.0, box[1] - line[3]) / BELOW_PT
        else:
            gap = 0.0  # texto por cima da imagem
    elif min(line[3], box[3]) - max(line[1], box[1]) > 0:  # mesma altura
        gap = (line[0] - box[2] if line[0] >= box[2] else box[0] - line[2]) / BESIDE_PT
    else:
        return None
    return gap if gap <= 1 else None
