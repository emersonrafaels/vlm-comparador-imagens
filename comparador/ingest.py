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

# legenda ou nome de arquivo que diz o momento da foto. "Pré" e "pós" só contam sozinhos ou antes de um serviço:
# "laje pré-moldada" e "viga pós-tensionada" não falam de momento
_JOB = r"(obra|servi[çc]o|pintura|reforma|interven|manuten|limpeza|reciclagem|troca|reparo|instala)"
_WORK = rf"(?=\W*($|[:–—]|-\s|(d?[aeo]s? )?{_JOB}))"
_BEFORE = re.compile(
    r"(?<![a-zà-ÿ])(antes|before|estado (inicial|anterior)|situa[çc][ãa]o (encontrada|inicial|anterior)|"
    rf"pr[ée]{_WORK})(?![a-zà-ÿ])",
    re.I,
)
_DURING = re.compile(r"(?<![a-zà-ÿ])(durante|during|em (andamento|execu[çc][ãa]o)|in progress)(?![a-zà-ÿ])", re.I)
_AFTER = re.compile(
    r"(?<![a-zà-ÿ])(depois|after|estado final|situa[çc][ãa]o (final|atual)|servi[çc]o conclu[íi]do|"
    rf"a?p[óo]s{_WORK})(?![a-zà-ÿ])",
    re.I,
)


class IngestError(ValueError):
    """Arquivo recusado; a mensagem vai para a tela."""


# "Registro antes, durante e depois", no título do relatório, fala do conjunto e não da foto
_WHOLE_STORY = re.compile(r"(?<![a-zà-ÿ])antes\W+(durante\W+)?((e|ou|x|×)\W+)?(depois|a?p[óo]s)(?![a-zà-ÿ])", re.I)


def moment_hint(text: str) -> Moment | None:
    """O momento da foto, quando o texto cita só um deles (sem contar menções ao conjunto)."""
    text = _WHOLE_STORY.sub(" ", text)
    found: list[Moment] = [m for m, r in (("before", _BEFORE), ("during", _DURING), ("after", _AFTER)) if r.search(text)]
    return found[0] if len(found) == 1 else None


# linha curta que abre uma parte do relatório: "ANTES", "2. Durante a pintura", "Fotos pós-pintura"
_SECTION = re.compile(r"^[\W\d]*((fotos?|imagens|registros?|etapa|fase)( fotogr[áa]ficos?)?[\W\d]*(d[eoa]s? )?)?", re.I)


def is_section(line: str) -> bool:
    """Se a linha tem jeito de título de seção: curta, sem ponto final e começando pelo momento."""
    rest = line[_SECTION.match(line).end() :]
    return len(line) <= 60 and not line.endswith(".") and any(r.match(rest) for r in (_BEFORE, _DURING, _AFTER))


_LABEL = re.compile(r"(?<![a-zà-ÿ])(foto|imagem|figura|fig\.?|registro)s?\s*(n[º°o.]+\s*)?\d+\W*", re.I)
_JOB_NAME = re.compile(rf"^\W*(d?[aeo]s? )?{_JOB}[a-zà-ÿ]*", re.I)


def subject_of(caption: str) -> str:
    """O que a legenda diz que a foto mostra, sem o número e sem o momento: "Foto 3 - Hall (antes)" → "Hall"."""
    text = _WHOLE_STORY.sub(" ", caption)
    labels = [m for m in _LABEL.finditer(text) if text[m.end() :].strip()]
    if labels:  # o que vem antes do último "Foto 3" é título ou cabeçalho
        text = text[labels[-1].end() :]
    for r in (_BEFORE, _DURING, _AFTER):
        if m := r.search(text):
            text = f"{text[: m.start()]} {_JOB_NAME.sub('', text[m.end() :])}"  # "Hall após a pintura" → "Hall"
    return re.sub(r"\s+", " ", re.sub(r"\(\W*\)", " ", text)).strip(" -–—:;,.()")


def split_by_moment(hints: list[Moment | None], subjects: list[str] | None = None) -> list[list[int]] | None:
    """Índices agrupados quando os momentos contam a história inteira na ordem: antes, durante(s), depois, antes...

    Vale foto a foto (antes, durante, depois de um local e só então o próximo) e por seção (todos os antes, todos os
    durantes, todos os depois). Por seção, juntam-se as fotos de mesma legenda; as que sobram, pela posição na seção,
    se as seções têm o mesmo tamanho. Uma foto sem correspondente fica fora dos grupos.

    None se falta algum momento ou se a ordem não fecha (ex.: um depois seguido de durante); aí a decisão é de outro
    critério.
    """
    names = [s.casefold() for s in subjects or [""] * len(hints)]
    cycles: list[dict[Moment, list[int]]] = []
    for i, h in enumerate(hints):
        if h is None:
            return None
        if h == "before" and (not cycles or len(cycles[-1]) > 1):
            cycles.append({})
        if not cycles or (h == "during" and "after" in cycles[-1]):
            return None
        cycles[-1].setdefault(h, []).append(i)
    groups: list[list[int]] = []
    for c in cycles:
        if "after" not in c:
            return None
        found = _match_sections(c, names)
        if not found:
            return None
        groups += found
    return groups or None


def _alike(a: str, b: str) -> bool:
    """Mesmo assunto, ainda que um texto vizinho tenha colado antes ou depois: "lateral" e "lateral observações: ..."."""
    short, long = sorted((a, b), key=len)
    return bool(short) and (short == long or long.startswith(short + " ") or long.endswith(" " + short))


def _match_sections(cycle: dict[Moment, list[int]], names: list[str]) -> list[list[int]]:
    """Um grupo por foto do antes que tem um depois correspondente."""
    before, during, after = cycle["before"], cycle.get("during", []), cycle["after"]
    if len(before) == len(after) == 1:
        return [[*before, *during, *after]]

    def match(block: list[int], repeat: bool) -> dict[int, list[int]]:
        out: dict[int, list[int]] = {}
        placed: set[int] = set()
        for equal in (str.__eq__, _alike):  # a legenda idêntica escolhe primeiro
            free = [i for i in before if i not in out or (repeat and equal is str.__eq__)]
            for j in block:
                same = [i for i in free if j not in placed and names[j] and equal(names[i], names[j])]
                if len(same) == 1 and (repeat or same[0] not in out):
                    out.setdefault(same[0], []).append(j)
                    placed.add(j)
        if len(block) == len(before):
            for i, j in zip(before, block, strict=True):
                if i not in out and j not in placed:
                    out[i] = [j]
        return out

    middle, last = match(during, True), match(after, False)
    return [[i, *middle.get(i, []), *last[i]] for i in before if i in last]


def caption_groups(images: list[ImageItem]) -> tuple[list[list[int]], bool]:
    """Grupos que as legendas e as seções definem, e se elas bastam: toda foto agrupada com outras de mesma legenda."""
    subjects = [subject_of(i.caption) for i in images]
    groups = split_by_moment([i.hint for i in images], subjects) or []
    same = all(all(_alike(subjects[g[0]].casefold(), subjects[k].casefold()) for k in g) for g in groups)
    return groups, bool(groups) and same and sum(map(len, groups)) == len(images)


def safe_name(name: str, used: set[str]) -> str:
    """Nome de arquivo sem caminho nem caracteres especiais, sem repetir os de `used`."""
    base = re.sub(r"[^\w.\- ()]+", "_", Path(name.replace("\\", "/")).name).strip(" .") or "arquivo"
    stem, suffix = Path(base).stem[:80], Path(base).suffix[:10]
    out, n = f"{stem}{suffix}", 2
    while out.lower() in used:
        out, n = f"{stem}_{n}{suffix}", n + 1
    used.add(out.lower())
    return out


def photo_order(name: str) -> tuple:
    """Chave para pôr as fotos de uma pasta por lugar e, em cada um, do antes ao depois.

    O nome diz o lugar antes do momento ("hall_antes_1") ou, se começa por ele, depois ("antes_hall"). Sem momento, vale a
    ordem dos nomes, com 2 antes de 10.
    """

    def natural(text: str) -> list[tuple[int, int, str]]:
        parts = re.split(r"(\d+)", text.casefold())
        return [(0, int(p), "") if p.isdecimal() else (1, 0, p) for p in parts if p.strip(" -–—.,()")]

    stem = re.sub(r"[\s_]+", " ", Path(name).stem)
    moment = moment_hint(stem)
    if moment is None:
        return natural(stem), 0, []
    found = {"before": _BEFORE, "during": _DURING, "after": _AFTER}[moment].search(stem)
    head, tail = natural(stem[: found.start()]), natural(stem[found.end() :])
    return head or tail, ("before", "during", "after").index(moment), tail


def is_photo(data: bytes) -> bool:
    """Se é uma imagem que dá para abrir."""
    try:
        with Image.open(io.BytesIO(data)) as img:
            return img.width > 0
    except Exception:  # noqa: BLE001 — cada formato falha de um jeito
        return False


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
                found = read_pdf_images(original, limits.max_pdf_pages, is_section=is_section)
            except PdfError as e:
                raise IngestError(f"{name}: {e}.") from e
            pdfs.append(name)
            per_page: dict[int, int] = {}
            for item in found:
                k = per_page[item.page] = per_page.get(item.page, 0) + 1
                label = f"página {item.page}" + ("" if item.full_page else f", imagem {k}")
                add(
                    item.data, item.raw_jpeg, name=label, source="pdf_page" if item.full_page else "pdf_image",
                    pdf=name, page=item.page, caption=item.caption, section=item.section,
                    hint=moment_hint(item.section) or moment_hint(item.caption),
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
