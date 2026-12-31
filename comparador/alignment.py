"""Encaixe do depois sobre o antes e mapa de diferenças, sem modelo (OpenCV).

Duas fotos do mesmo lugar raramente têm o mesmo enquadramento. Pontos em comum (ORB) dão a homografia que leva o depois
ao quadro do antes; com isso, a cortina e a sobreposição do painel comparam o mesmo ponto, e a diferença de pixels passa
a medir mudança, e não ângulo. Quando não há encaixe confiável, nada é medido: `method="none"`."""

from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
from imaging import compute_hashes, distance

from .models import PixelDiff

WORK_SIDE = 1600
MIN_INLIERS = 25
MIN_INLIER_RATIO = 0.3
MIN_SPREAD = 0.02  # parte do quadro que os pontos ocupam: juntos num objeto só, eles não dizem nada sobre o resto da foto
SAME_FRAME_DISTANCE = 24  # mesma dimensão e hashes próximos: já estão no mesmo quadro (tela, documento, câmera fixa)
MIN_DIFF = 28  # diferença de cor (0–255) abaixo disso é ruído de compressão e de luz


def compare_pixels(before: Path, after: Path, out: Path, key: str) -> PixelDiff:
    """Alinha, mede e grava `<key>_before.jpg`, `<key>_after.jpg` e, com encaixe, `<key>_heat.png` em `out`."""
    out.mkdir(parents=True, exist_ok=True)
    a, b = _read(before), _read(after)
    dist = distance(compute_hashes(before), compute_hashes(after))
    h, w = a.shape[:2]
    mask = np.full((h, w), 255, np.uint8)
    matrix = np.eye(3)  # em frações da largura e da altura
    if before.read_bytes() == after.read_bytes():
        method, warped = "same_file", b
    elif (m := homography(a, b)) is not None:
        method = "homography"
        matrix = np.diag([1 / w, 1 / h, 1]) @ m @ np.diag([b.shape[1], b.shape[0], 1])
        warped = cv2.warpPerspective(b, m, (w, h), flags=cv2.INTER_LINEAR, borderValue=(255, 255, 255))
        mask = cv2.warpPerspective(np.full(b.shape[:2], 255, np.uint8), m, (w, h), flags=cv2.INTER_NEAREST)
    elif a.shape == b.shape and dist <= SAME_FRAME_DISTANCE:
        method, warped = "same_frame", b
    else:
        method, warped = "none", b  # cada uma na sua proporção; o painel avisa que não há encaixe
    aligned = method != "none"
    files = {"before_file": f"{key}_before.jpg", "after_file": f"{key}_after.jpg"}
    _write(out / files["before_file"], a)
    _write(out / files["after_file"], warped)
    diff = PixelDiff(method=method, aligned=aligned, hash_distance=dist, width=w, height=h, **files)
    if aligned:
        strength, changed = difference(a, warped, mask)
        area = max(1, cv2.countNonZero(mask))
        diff.changed_pct = round(100 * cv2.countNonZero(changed) / area, 2)
        diff.overlap_pct = round(100 * area / (w * h), 1)
        diff.after_to_before = [float(v) for v in (matrix / matrix[2, 2]).flat]
        diff.heatmap_file = f"{key}_heat.png"
        _write(out / diff.heatmap_file, _heatmap(strength, changed))
    return diff


def _read(path: Path) -> np.ndarray:
    # imdecode em vez de imread: no Windows, o imread não abre caminho com acento
    img = cv2.imdecode(np.frombuffer(path.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
    k = WORK_SIDE / max(img.shape[:2])
    return cv2.resize(img, None, fx=k, fy=k, interpolation=cv2.INTER_AREA) if k < 1 else img


def _write(path: Path, img: np.ndarray) -> None:
    ok, data = cv2.imencode(path.suffix, img, [cv2.IMWRITE_JPEG_QUALITY, 90] if path.suffix == ".jpg" else [])
    if not ok:
        raise OSError(f"não foi possível gravar {path.name}")
    path.write_bytes(data.tobytes())


def homography(a: np.ndarray, b: np.ndarray) -> np.ndarray | None:
    """Matriz que leva `b` ao quadro de `a`; None sem pontos em comum suficientes ou com deformação implausível."""
    cv2.setRNGSeed(7)  # o RANSAC sorteia: mesma entrada, mesmo encaixe
    orb = cv2.ORB_create(nfeatures=5000)
    ka, da = orb.detectAndCompute(cv2.cvtColor(a, cv2.COLOR_BGR2GRAY), None)
    kb, db = orb.detectAndCompute(cv2.cvtColor(b, cv2.COLOR_BGR2GRAY), None)
    if da is None or db is None or min(len(ka), len(kb)) < MIN_INLIERS:
        return None
    pairs = cv2.BFMatcher(cv2.NORM_HAMMING).knnMatch(db, da, k=2)
    good = [p[0] for p in pairs if len(p) == 2 and p[0].distance < 0.75 * p[1].distance]
    if len(good) < MIN_INLIERS:
        return None
    src = np.float32([kb[m.queryIdx].pt for m in good]).reshape(-1, 1, 2)
    dst = np.float32([ka[m.trainIdx].pt for m in good]).reshape(-1, 1, 2)
    m, inliers = cv2.findHomography(src, dst, cv2.RANSAC, 4.0)
    if m is None:
        return None
    n = int(inliers.sum())
    if n < MIN_INLIERS or n / len(good) < MIN_INLIER_RATIO:
        return None
    low, high = np.percentile(dst[inliers.ravel() > 0].reshape(-1, 2), [5, 95], axis=0)
    if np.prod((high - low) / (a.shape[1], a.shape[0])) < MIN_SPREAD:
        return None
    # o quadro projetado precisa continuar um quadrilátero convexo, de tamanho parecido e cobrir boa parte do antes
    (h, w), (hb, wb) = a.shape[:2], b.shape[:2]
    quad = cv2.perspectiveTransform(np.float32([[[0, 0]], [[wb, 0]], [[wb, hb]], [[0, hb]]]), m)
    area = cv2.contourArea(quad) / (w * h)
    if not cv2.isContourConvex(quad) or not 0.2 < area < 5:
        return None
    cover = cv2.warpPerspective(np.full((hb, wb), 255, np.uint8), m, (w, h), flags=cv2.INTER_NEAREST)
    return m if cv2.countNonZero(cover) > 0.3 * w * h else None


def difference(a: np.ndarray, b: np.ndarray, mask: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """(intensidade 0–255, máscara do que mudou), já descontada a diferença geral de luz e cor."""
    la = cv2.cvtColor(cv2.GaussianBlur(a, (7, 7), 0), cv2.COLOR_BGR2LAB).astype(np.float32)
    lb = cv2.cvtColor(cv2.GaussianBlur(b, (7, 7), 0), cv2.COLOR_BGR2LAB).astype(np.float32)
    delta = la - lb
    inside = mask > 0
    if inside.any():
        delta -= np.median(delta[inside], axis=0)
    # um pixel de desencaixe acende todas as bordas: cada ponto vale o menor valor da vizinhança
    strength = cv2.erode(np.abs(delta).max(axis=2), np.ones((3, 3)))
    # a borda do quadro projetado não conta
    strength[cv2.erode(mask, np.ones((9, 9), np.uint8), borderType=cv2.BORDER_REPLICATE) == 0] = 0
    strength = np.clip(strength, 0, 255).astype(np.uint8)
    changed = ((strength >= MIN_DIFF) * 255).astype(np.uint8)
    changed = cv2.morphologyEx(changed, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    return strength, cv2.morphologyEx(changed, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))


def _heatmap(strength: np.ndarray, changed: np.ndarray) -> np.ndarray:
    """PNG transparente: amarelo (diferença leve) a vermelho (forte), só onde mudou."""
    level = np.clip((strength.astype(np.float32) - MIN_DIFF) / 90, 0, 1)
    out = np.zeros((*strength.shape, 4), np.uint8)
    out[..., 0] = 30
    out[..., 1] = (200 * (1 - level)).astype(np.uint8)
    out[..., 2] = 235
    out[..., 3] = np.where(changed > 0, 120 + 110 * level, 0).astype(np.uint8)
    return out
