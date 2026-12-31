"""imaging: fotos como evidência, reutilizável em qualquer projeto.

- `hashes`: hashes perceptuais com recortes de borda, nível de detalhe, distância e cache em disco (foto reaproveitada).
- `photo`: data do EXIF e JPEG reduzido para modelos de visão.
- `pdf_photos`: fotos embutidas em PDF (relatório em formato checklist), com a página e o texto ao lado.

Eventos saem no logger "imaging" do `logging` padrão.
"""

from .hashes import HashCache, Hashes, compute_hashes, detail_level, distance, hashes_with_crops
from .photo import exif_date, jpeg_bytes

__all__ = [
    "HashCache",
    "Hashes",
    "compute_hashes",
    "detail_level",
    "distance",
    "exif_date",
    "hashes_with_crops",
    "jpeg_bytes",
]
