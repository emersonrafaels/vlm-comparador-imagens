"""Cenas sintéticas e configuração isolada (pasta temporária, sem chave, sem rede)."""

import io
import random

import pytest
from PIL import Image, ImageDraw

import comparador  # noqa: F401 — põe libs/ no caminho
from comparador.settings import KEY_ENV_VAR, load_settings


def scene(seed: int = 1, extra: tuple[int, int, int, int] | None = None, size=(900, 675)) -> Image.Image:
    """Cena com textura suficiente para achar pontos em comum; `extra` acrescenta um objeto vermelho."""
    rnd = random.Random(seed)
    img = Image.new("RGB", size, (205, 210, 215))
    d = ImageDraw.Draw(img)
    for _ in range(140):
        x, y = rnd.randrange(size[0]), rnd.randrange(size[1])
        w, h = rnd.randrange(15, 80), rnd.randrange(15, 80)
        d.rectangle((x, y, x + w, y + h), fill=tuple(rnd.randrange(40, 230) for _ in range(3)), outline=(20, 20, 20))
    if extra:
        d.rectangle(extra, fill=(220, 20, 30))
    return img


def jpeg(img: Image.Image, **kw) -> bytes:
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=92, **kw)
    return buf.getvalue()


@pytest.fixture
def cfg(tmp_path, monkeypatch):
    c = load_settings("development").model_copy(deep=True)
    # depois de carregar, que é quando as chaves de config/.secrets.toml vão para o ambiente
    for name in {"ANTHROPIC_AUTH_TOKEN", *(v for names in KEY_ENV_VAR.values() for v in names)}:
        monkeypatch.delenv(name, raising=False)
    c.execution.mode = "simulated"
    c.paths.data, c.paths.cache = str(tmp_path / "data"), str(tmp_path / "cache")
    return c
