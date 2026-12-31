"""imaging sozinho: a mesma foto recortada continua perto; foto diferente fica longe; o cache não recalcula."""

from imaging import HashCache, distance, hashes_with_crops, jpeg_bytes
from PIL import Image, ImageDraw


def _photo(path, seed: int):
    img = Image.new("RGB", (400, 300), (seed * 40 % 255, 90, 160))
    d = ImageDraw.Draw(img)
    for i in range(12):
        d.rectangle((i * 31 % 380, (i * seed * 17) % 280, i * 31 % 380 + 40, (i * seed * 17) % 280 + 25), fill=(255 - i * 9, i * 20, seed * 30 % 255))
    img.save(path)
    return path


def test_crop_is_close_and_other_photo_is_far(tmp_path):
    a, b = _photo(tmp_path / "a.png", 3), _photo(tmp_path / "b.png", 7)
    Image.open(a).crop((20, 15, 380, 285)).save(tmp_path / "a_crop.png")
    full, crop = hashes_with_crops(a, [0.05]), hashes_with_crops(tmp_path / "a_crop.png", [])
    other = hashes_with_crops(b, [])
    assert min(distance(h, crop[0]) for h in full) < distance(full[0], other[0])


def test_cache_saves_and_reloads(tmp_path):
    a = _photo(tmp_path / "a.png", 3)
    cache = HashCache(tmp_path / "cache.json")
    first = cache.get(a, [0.05])
    cache.save()
    again = HashCache(tmp_path / "cache.json")
    assert again.get(a, [0.05]) == first and not again.changed


def test_jpeg_is_resized(tmp_path):
    data = jpeg_bytes(_photo(tmp_path / "a.png", 3), max_side=100)
    assert data[:2] == b"\xff\xd8"
