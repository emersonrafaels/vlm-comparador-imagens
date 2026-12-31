"""Impressão digital de fotos: hashes perceptuais (phash + dhash), recortes de borda e nível de detalhe.

Serve para achar a mesma foto reenviada (WhatsApp, print de tela, recorte, moldura) mesmo com bytes diferentes.
"""

from __future__ import annotations

import json
import threading
from pathlib import Path

import imagehash
from PIL import Image, ImageFilter, ImageOps, ImageStat

Hashes = tuple[imagehash.ImageHash, imagehash.ImageHash]


def _open_rgb(path: Path) -> Image.Image:
    return ImageOps.exif_transpose(Image.open(path)).convert("RGB")


def compute_hashes(path: Path) -> Hashes:
    """Hashes perceptuais (phash, dhash) da foto inteira, já com a orientação do EXIF aplicada."""
    img = _open_rgb(path)
    return imagehash.phash(img), imagehash.dhash(img)


def hashes_with_crops(path: Path, crops: list[float]) -> list[Hashes]:
    """Hashes da foto inteira e de recortes centrais (fração tirada de cada borda). Foto reenviada por WhatsApp, print
    de tela ou foto recortada perde as bordas, e o dhash é sensível a esse deslocamento: comparar também com os recortes
    da foto original pega a cópia sem afrouxar o limite de distância."""
    img = _open_rgb(path)
    w, h = img.size
    out = []
    for c in [0.0, *crops]:
        r = img.crop((int(w * c), int(h * c), int(w * (1 - c)), int(h * (1 - c)))) if c else img
        out.append((imagehash.phash(r), imagehash.dhash(r)))
    return out


def detail_level(path: Path) -> float:
    """Quantidade de detalhe (desvio das bordas numa miniatura em cinza). Foto escura ou tremida fica abaixo de ~8;
    foto normal de celular fica acima de ~12. Em foto sem detalhe o hash perceptual perde poder de distinção:
    duas fotos borradas diferentes viram hashes parecidos, então vale exigir distância bem menor nesses casos.
    """
    g = ImageOps.exif_transpose(Image.open(path)).convert("L")
    g.thumbnail((256, 256))
    return float(ImageStat.Stat(g.filter(ImageFilter.FIND_EDGES)).stddev[0])


def distance(h1: Hashes, h2: Hashes) -> int:
    """Soma das distâncias de Hamming de phash e dhash (0 = idênticas; 128 = máximo)."""
    return int((h1[0] - h2[0]) + (h1[1] - h2[1]))


class HashCache:
    """Hashes (com recortes) e detalhe de cada foto, calculados uma vez só: em memória e, se houver arquivo, em disco.
    A chave inclui tamanho e data de modificação do arquivo e os recortes usados, então foto alterada é recalculada.
    Em produção, o mesmo papel pode ser de uma tabela no banco preenchida quando a foto chega.
    """

    def __init__(self, file: Path | None = None):
        self.file = file
        self.data: dict[str, dict] = {}
        self.changed = False
        self._lock = threading.Lock()  # várias execuções podem gravar em paralelo
        if file and file.exists():
            try:
                self.data = json.loads(file.read_text())
            except (OSError, ValueError):
                self.data = {}

    def get(self, path: Path, crops: list[float]) -> tuple[list[Hashes], float]:
        """Hashes (foto inteira + recortes) e nível de detalhe da foto, calculando só se não estiverem no cache."""
        st = path.stat()
        key = f"{path.resolve()}|{st.st_size}|{st.st_mtime_ns}|{','.join(map(str, crops))}"
        if (item := self.data.get(key)) is None:
            hs = hashes_with_crops(path, crops)
            item = {"h": [[str(a), str(b)] for a, b in hs], "d": detail_level(path)}
            self.data[key] = item
            self.changed = True
        return [(imagehash.hex_to_hash(a), imagehash.hex_to_hash(b)) for a, b in item["h"]], item["d"]

    def save(self) -> None:
        """Grava o cache em disco, se houve mudança."""
        with self._lock:
            if self.file and self.changed:
                self.file.parent.mkdir(parents=True, exist_ok=True)
                self.file.write_text(json.dumps(self.data))
                self.changed = False
