"""O que não depende de modelo: leitura de arquivos e PDFs, tamanho enviado, encaixe e diferença de pixels."""

import io

import cv2
import numpy as np
import pytest
from conftest import jpeg, scene
from PIL import Image
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

from comparador.alignment import compare_pixels, homography
from comparador.analysis import sequence_groups, stage_labels, to_analysis, to_box
from comparador.ingest import IngestError, caption_groups, ingest, is_section, moment_hint, split_by_moment, subject_of
from comparador.llm_schemas import BoxPx, SequenceOut
from comparador.models import ImageItem, PairSpec
from comparador.vision import HIGH_RES, STANDARD, fit_size, limits


def pdf(draw) -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(595, 842))
    draw(c)
    c.save()
    return buf.getvalue()


def put(c, img, x, y, w=220, h=165):
    c.drawImage(ImageReader(io.BytesIO(jpeg(img))), x, y, w, h)


# ------------------------------------------------------------------ arquivos
def test_two_photos_with_hint_from_the_name(tmp_path, cfg):
    files = [("porta_depois.jpg", jpeg(scene(1))), ("porta_antes.jpg", jpeg(scene(2)))]
    images, pdfs = ingest(files, tmp_path, cfg.pipeline)
    assert [i.hint for i in images] == ["after", "before"] and pdfs == []
    pairs, rest = sequence_groups(images)
    assert (pairs[0].before, pairs[0].after, pairs[0].basis) == ("img02", "img01", "caption") and rest == []


def test_exif_orientation_is_applied_and_date_is_read(tmp_path, cfg):
    exif = Image.Exif()
    exif[0x0112] = 6  # foto em pé gravada deitada
    exif[0x0132] = "2026:10:05 14:30:00"
    images, _ = ingest([("a.jpg", jpeg(scene(), exif=exif)), ("b.jpg", jpeg(scene()))], tmp_path, cfg.pipeline)
    assert (images[0].width, images[0].height) == (675, 900)
    assert images[0].taken_at.isoformat() == "2026-10-05T14:30:00" and images[1].taken_at is None


@pytest.mark.parametrize(
    ("files", "message"),
    [
        ([("a.jpg", b"")], "vazio"),
        ([("a.txt", b"ola")], "não é uma imagem"),
        ([("a.pdf", b"%PDF-1.4 quebrado")], "não abre"),
        ([("a.jpg", jpeg(scene()))], "pelo menos duas"),
    ],
)
def test_bad_files_are_refused_with_a_clear_message(tmp_path, cfg, files, message):
    with pytest.raises(IngestError, match=message):
        ingest(files, tmp_path, cfg.pipeline)


def test_file_names_cannot_leave_the_folder(tmp_path, cfg):
    folder = tmp_path / "c"
    folder.mkdir()
    ingest([("../../fora.jpg", jpeg(scene())), ("..\\fora.jpg", jpeg(scene(2)))], folder, cfg.pipeline)
    assert sorted(p.name for p in (folder / "original").iterdir()) == ["fora.jpg", "fora_2.jpg"]
    assert [p.name for p in tmp_path.iterdir() if p.is_file()] == []


def test_moment_hint_needs_a_single_moment():
    assert moment_hint("Foto 1 - ANTES") == "before" and moment_hint("Situação encontrada") == "before"
    assert moment_hint("Depois do serviço") == "after"
    assert moment_hint("Antes e depois") is None and moment_hint("antesala restante") is None
    assert moment_hint("Durante a pintura") == "during" and moment_hint("Serviço em execução") == "during"
    assert moment_hint("atm 3 pos") == "after" and moment_hint("Pós-obra") == "after" and moment_hint("Pré") == "before"
    assert moment_hint("Registro antes, durante e pós-serviço 1. Corredor Foto 1 - Antes") == "before"
    assert moment_hint("Fotos de antes e depois - Foto 2: Depois") == "after"
    assert moment_hint("Laje pré-moldada") is None and moment_hint("Viga pós-tensionada") is None
    assert moment_hint("Posição 3") is None and moment_hint("Antes, durante e depois") is None


def test_split_by_moment_needs_the_whole_story_in_order():
    b, d, a = "before", "during", "after"
    assert split_by_moment([b, d, a, b, a, b, d, d, a]) == [[0, 1, 2], [3, 4], [5, 6, 7, 8]]
    for hints in ([b, None, a], [d, a], [b, a, d], [b, a, a], [b, b, a], [None, None], []):
        assert split_by_moment(hints) is None


def test_split_by_moment_joins_sections_by_subject():
    b, d, a = "before", "during", "after"
    hints = [b, b, b, d, d, d, a, a, a]
    assert split_by_moment(hints) == [[0, 3, 6], [1, 4, 7], [2, 5, 8]]  # sem legenda, pela posição
    names = ["Hall", "Frontal", "Lateral", "Lateral", "Hall", "Hall", "Frontal", "hall", "Lateral"]
    assert split_by_moment(hints, names) == [[0, 4, 5, 7], [1, 6], [2, 3, 8]]
    # texto vizinho colado na legenda; "atm" não rouba a foto de "lateral do atm"
    names = ["atm", "lateral do atm", "lateral do atm observações: sem ocorrências", "atm"]
    assert split_by_moment([b, b, a, a], names) == [[0, 3], [1, 2]]
    # dois locais em seguida, e uma foto sem par no depois
    assert split_by_moment([b, b, a, a, b, b, a], ["x", "y", "y", "x", "x", "y", "y"]) == [[0, 3], [1, 2], [5, 6]]


def test_subject_drops_the_number_and_the_moment():
    assert subject_of("Foto 3 - Hall de entrada (antes)") == "Hall de entrada"
    assert subject_of("Relatório antes e depois 1. Itens Foto nº 12: Lateral do ATM após a pintura") == "Lateral do ATM"
    assert subject_of("Antes: fachada") == "fachada" and subject_of("Depois") == ""


def test_section_title_is_a_short_line_that_starts_with_the_moment():
    for line in ("ANTES", "2. Durante a pintura", "Pós-pintura", "Fotos antes da pintura", "3 - DEPOIS"):
        assert is_section(line), line
    for line in ("Foto 1 - Hall", "Hall antes", "Antes da pintura o terminal tinha ferrugem.", "Posição do ATM", "Depósito"):
        assert not is_section(line), line


def items(*hints):
    return [
        ImageItem(id=f"i{n}", name=f"{n}.jpg", file=f"{n}.jpg", source="upload", width=9, height=9, size_bytes=9, hint=h)
        for n, h in enumerate(hints, 1)
    ]


def test_sequence_uses_the_captions_or_the_group_size():
    specs, rest = sequence_groups(items("before", "during", "after", "before", "after"))
    assert [s.images for s in specs] == [["i1", "i2", "i3"], ["i4", "i5"]] and rest == [] and specs[0].basis == "caption"
    specs, rest = sequence_groups(items(*[None] * 7), 3)
    assert [s.images for s in specs] == [["i1", "i2", "i3"], ["i4", "i5", "i6"]] and [u.image for u in rest] == ["i7"]
    specs, _ = sequence_groups(items("after", "during", "before"), 3)  # legenda fora de ordem
    assert specs[0].images == ["i3", "i2", "i1"]


def test_what_the_model_says_of_each_photo_goes_to_its_place():
    base = {
        "same_scene": "yes", "same_scene_reason": "", "order_plausible": "yes", "order_reason": "", "before_description": "a",
        "after_description": "d", "change_level": "major", "summary": "", "prompt_answer": "", "unchanged": [],
        "capture_differences": [], "limitations": [], "answer_points": ["trocou"], "service": "partial",
        "service_reason": "falta pintar", "pending": ["pintura"],
    }  # fmt: skip
    change = {
        "title": "Porta", "kind": "repaired", "description": "", "before_state": "velha", "after_state": "nova",
        "relevance": "high", "confidence": "high", "before_box": None, "after_box": {"x1": 0, "y1": 0, "x2": 200, "y2": 100},
        "during": [{"image": 3, "state": "lixada", "box": {"x1": 0, "y1": 0, "x2": 50, "y2": 50}},
                   {"image": 9, "state": "?", "box": None}],
        "first_image": 3,
    }  # fmt: skip
    out = SequenceOut(
        **base, changes=[change], during_descriptions=[{"image": 3, "description": "c"}],
        steps=[{"from_image": 3, "to_image": 4, "summary": "pintou"}],
    )  # fmt: skip
    a = to_analysis(out, [(100, 100), (100, 100), (100, 100), (400, 200)])
    c = a.changes[0]
    assert [d.state for d in c.during] == ["", "lixada"] and c.during[1].box.w == 0.5 and c.after_box.w == 0.5
    assert a.during_descriptions == ["", "c"] and a.steps == ["", "", "pintou"] and c.first_image == 3
    assert a.service == "partial" and a.pending == ["pintura"] and a.answer_points == ["trocou"]


def test_labels_and_pairs_saved_before_groups_existed():
    assert stage_labels(2) == ["ANTES", "DEPOIS"] and stage_labels(3) == ["ANTES", "DURANTE", "DEPOIS"]
    assert stage_labels(4) == ["ANTES", "DURANTE 1", "DURANTE 2", "DEPOIS"]
    assert PairSpec.model_validate_json('{"before": "a", "after": "b"}').images == ["a", "b"]


# ------------------------------------------------------------------ PDF
def test_pdf_side_by_side_keeps_reading_order_and_captions(tmp_path, cfg):
    def draw(c):
        # desenha a da direita primeiro: a ordem tem de ser a da página, não a do arquivo
        put(c, scene(2), 320, 560)
        put(c, scene(1), 50, 560)
        c.drawString(50, 732, "Antes")
        c.drawString(320, 732, "Depois")
        put(c, scene(3), 50, 250)
        put(c, scene(4), 320, 250)
        c.drawString(50, 235, "Foto 3 - antes")
        c.drawString(320, 235, "Foto 4 - depois")

    images, pdfs = ingest([("laudo.pdf", pdf(draw))], tmp_path, cfg.pipeline)
    assert pdfs == ["laudo.pdf"] and [i.caption for i in images] == ["Antes", "Depois", "Foto 3 - antes", "Foto 4 - depois"]
    assert [i.hint for i in images] == ["before", "after"] * 2
    assert {(i.source, i.page) for i in images} == {("pdf_image", 1)}


def test_pdf_with_sections_down_the_pages(tmp_path, cfg):
    """O título da seção vale para todas as fotos até o próximo, mesmo em outra página."""

    def draw(c):
        c.drawString(50, 800, "Relatório de atendimento: registro antes, durante e depois")
        c.drawString(50, 770, "1. ANTES")
        c.drawString(50, 745, "Foto 1 - Hall")
        put(c, scene(1), 50, 575)
        c.drawString(50, 555, "Foto 2 - Lateral")
        put(c, scene(2), 50, 385)
        c.drawString(50, 370, "2. DURANTE A PINTURA")  # encostado na foto de cima, com as fotos na outra página
        c.showPage()
        c.drawString(50, 745, "Foto 3 - Hall")
        put(c, scene(3), 50, 575)
        c.drawString(50, 555, "Foto 4 - Lateral")
        put(c, scene(4), 50, 385)
        c.drawString(50, 340, "3. PÓS-PINTURA")
        c.drawString(50, 320, "Foto 5 - Hall")
        put(c, scene(5), 50, 150)
        c.showPage()
        c.drawString(50, 745, "Foto 6 - Lateral")
        put(c, scene(6), 50, 575)
        c.drawString(50, 550, "Observações: área isolada durante a pintura")

    images, _ = ingest([("r.pdf", pdf(draw))], tmp_path, cfg.pipeline)
    assert [i.hint for i in images] == ["before", "before", "during", "during", "after", "after"]
    assert images[3].section == "2. DURANTE A PINTURA" and images[1].caption == "Foto 2 - Lateral"
    assert caption_groups(images) == ([[0, 2, 4], [1, 3, 5]], True)


def test_pdf_caption_below_the_photo_is_not_a_section(tmp_path, cfg):
    def draw(c):
        for k, text in enumerate(("Antes", "Depois")):
            put(c, scene(k + 1), 50, 585 - k * 200)
            c.drawString(50, 570 - k * 200, text)
        put(c, scene(3), 50, 150)

    images, _ = ingest([("r.pdf", pdf(draw))], tmp_path, cfg.pipeline)
    assert [(i.hint, i.section) for i in images] == [("before", ""), ("after", ""), (None, "")]


def test_pdf_stacked_photos_do_not_share_the_caption_between_them(tmp_path, cfg):
    def draw(c):
        c.drawString(50, 760, "Antes")
        put(c, scene(1), 50, 585)
        c.drawString(50, 565, "Depois")
        put(c, scene(2), 50, 392)

    images, _ = ingest([("a.pdf", pdf(draw))], tmp_path, cfg.pipeline)
    assert [i.caption for i in images] == ["Antes", "Depois"]


def test_pdf_repeated_photo_is_kept_and_logo_and_background_are_dropped(tmp_path, cfg):
    reference, logo, background = scene(1), scene(9, size=(400, 200)), scene(8)

    def draw(c):
        for n in range(3):  # o mesmo "antes" comparado com três "depois"
            put(c, background, 0, 0, 595, 842)
            put(c, logo, 450, 780, 110, 55)
            put(c, reference, 50, 400)
            put(c, scene(20 + n), 320, 400)
            c.showPage()

    images, _ = ingest([("a.pdf", pdf(draw))], tmp_path, cfg.pipeline)
    assert [i.page for i in images] == [1, 1, 2, 2, 3, 3]
    first = [(tmp_path / "images" / i.file).read_bytes() for i in images]
    assert first[0] == first[2] == first[4] and first[1] != first[3]


def test_pdf_without_images_uses_the_pages(tmp_path, cfg):
    def draw(c):
        for n in (1, 2):
            c.rect(100, 300, 200 * n, 200)
            c.showPage()

    images, _ = ingest([("planta.pdf", pdf(draw))], tmp_path, cfg.pipeline)
    assert [(i.source, i.page, i.name) for i in images] == [("pdf_page", 1, "página 1"), ("pdf_page", 2, "página 2")]


# ------------------------------------------------------------------ tamanho e coordenadas
def test_sent_size_matches_the_documented_examples():
    assert fit_size(1920, 1080, *STANDARD) == (1456, 819)
    assert fit_size(1075, 1520, *STANDARD) == (924, 1307)
    assert fit_size(800, 600, *STANDARD) == (800, 600)


def test_high_resolution_only_where_the_model_has_it():
    high = ["anthropic:claude-opus-5-6", "claude-haiku-5-5", "iara:claude-sonnet-5", "claude-opus-4-8", "claude-opus-4-7"]
    low = ["claude-sonnet-4-6", "claude-haiku-4-5", "iara:claude-opus-4-1-20250805", "openai:gpt-5.5", "google:gemini-2.5-pro"]
    assert all(limits(m) == HIGH_RES for m in high) and all(limits(m) == STANDARD for m in low)


def test_box_becomes_a_fraction_inside_the_image():
    b = to_box(BoxPx(x1=900, y1=50, x2=1200, y2=250), (1000, 500))
    assert (b.x, b.y, b.w, b.h) == (0.9, 0.1, 0.1, 0.4)
    assert to_box(BoxPx(x1=5, y1=5, x2=5, y2=5), (1000, 500)) is None and to_box(None, (1, 1)) is None


# ------------------------------------------------------------------ encaixe
def saved(tmp_path, name, img):
    img.save(tmp_path / name, quality=92)
    return tmp_path / name


def test_shifted_and_rotated_photo_is_aligned_and_only_the_new_object_counts(tmp_path):
    extra = (400, 300, 520, 400)
    before = saved(tmp_path, "a.jpg", scene(1))
    moved = (
        scene(1, extra)
        .rotate(4, resample=Image.Resampling.BICUBIC, translate=(25, -15), fillcolor=(0, 0, 0))
        .crop((40, 40, 860, 640))
    )
    d = compare_pixels(before, saved(tmp_path, "b.jpg", moved), tmp_path / "out", "k")
    assert d.method == "homography" and d.aligned
    real = 100 * (120 * 100) / (900 * 675)
    assert 0.5 * real < d.changed_pct < 2.5 * real
    heat = Image.open(tmp_path / "out" / d.heatmap_file).getchannel("A")
    assert heat.getpixel((460, 350)) > 0 and heat.getpixel((150, 500)) == 0
    # a matriz leva o objeto, achado na foto do depois, ao lugar dele no quadro do antes
    red = np.argwhere((np.asarray(moved).astype(int) @ [1, -1, -1]) > 150).mean(axis=0)  # y, x
    x, y, k = np.array(d.after_to_before).reshape(3, 3) @ [red[1] / 820, red[0] / 600, 1]
    assert (x / k, y / k) == pytest.approx((460 / 900, 350 / 675), abs=0.01)


def test_brighter_photo_is_not_a_change(tmp_path):
    a = saved(tmp_path, "a.jpg", scene(1))
    b = saved(tmp_path, "b.jpg", Image.eval(scene(1), lambda v: min(255, v + 18)))
    assert compare_pixels(a, b, tmp_path, "k").changed_pct < 1


def test_unrelated_photos_are_not_forced_together(tmp_path):
    d = compare_pixels(saved(tmp_path, "a.jpg", scene(1)), saved(tmp_path, "b.jpg", scene(50)), tmp_path, "k")
    assert (d.method, d.aligned, d.changed_pct, d.heatmap_file, d.after_to_before) == ("none", False, None, None, None)


def test_one_small_object_in_common_is_not_enough_to_align(tmp_path):
    # antes e depois de uma reforma total: só uma caixinha na parede continua igual
    box = np.random.default_rng(3).integers(0, 255, (130, 110, 3), np.uint8)
    for name, wall, at in (("a.png", 90, (500, 900)), ("b.png", 220, (520, 880))):
        img = np.full((900, 1200, 3), wall, np.uint8)
        img[at[0] : at[0] + 130, at[1] : at[1] + 110] = cv2.GaussianBlur(box, (5, 5), 0)
        cv2.imwrite(str(tmp_path / name), img)
    a, b = cv2.imread(str(tmp_path / "a.png")), cv2.imread(str(tmp_path / "b.png"))
    assert homography(a, b) is None


def test_same_file_has_zero_difference(tmp_path):
    a = saved(tmp_path, "a.jpg", scene(1))
    d = compare_pixels(a, a, tmp_path, "k")
    assert (d.method, d.hash_distance, d.changed_pct) == ("same_file", 0, 0)
