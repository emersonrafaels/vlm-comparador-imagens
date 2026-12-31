# imaging

Fotos como evidência: detectar foto reaproveitada, ler a data em que foi tirada, preparar a foto para um modelo de
visão e tirar as fotos de dentro de um PDF. Nasceu no Atest.AI e não importa nada dele.

| Função | O que faz |
|---|---|
| `compute_hashes(path)` | hashes perceptuais (phash + dhash) da foto |
| `hashes_with_crops(path, crops)` | os mesmos hashes da foto inteira e de recortes de borda (acha a mesma foto cortada ou com moldura) |
| `distance(h1, h2)` | distância de Hamming entre dois hashes (0 = idênticas) |
| `detail_level(path)` | nível de detalhe; foto escura ou tremida parece com qualquer outra e pede limite mais estrito |
| `HashCache(arquivo)` | cache em disco dos hashes e do detalhe; a chave tem caminho, tamanho, data de modificação e recortes, então foto alterada é recalculada (`get`, `save`) |
| `exif_date(path)` | data em que a foto foi tirada, quando a câmera grava |
| `jpeg_bytes(path, max_side=1568)` | JPEG reduzido ao lado máximo aceito pelos modelos (menos tokens, mesmo conteúdo) |
| `pdf_photos.extract_pdf_photos(pdf)` | fotos embutidas no PDF, com a página e o texto ao lado (precisa do extra `pdf`) |

## Instalar

```bash
pip install "imaging @ git+<url-do-repositório>#subdirectory=libs/imaging"         # "imaging[pdf] @ ..." para fotos de PDF
```

## Exemplo

```python
from pathlib import Path

from imaging import HashCache, compute_hashes, distance, exif_date, hashes_with_crops

nova, antiga = Path("nova.jpg"), Path("antiga.jpg")
# compara com a foto antiga inteira e com recortes de borda dela: acha a mesma foto cortada ou com moldura
recortes = hashes_with_crops(antiga, [0.02, 0.05, 0.1])
if min(distance(compute_hashes(nova), h) for h in recortes) <= 8:
    print("provável foto reaproveitada")
print("tirada em", exif_date(nova))

cache = HashCache(Path(".cache/hashes.json"))
hashes, detalhe = cache.get(antiga, crops=[0.02, 0.05, 0.1])
cache.save()
```

Eventos (foto de PDF extraída ou ignorada) saem no logger `imaging` do `logging` padrão.

## Testes

```bash
python -m pytest libs/imaging/tests
```

## `pdf_images`: imagens na ordem de leitura, com legenda (pdfium)

`read_pdf_images(pdf)` devolve as imagens como aparecem na página (linha por linha, da esquerda para a direita), já com a
rotação aplicada e a legenda mais próxima. Mantém a mesma foto repetida, descarta logotipos e, em PDF sem imagem embutida,
desenha cada página. Requer `pypdfium2`.
