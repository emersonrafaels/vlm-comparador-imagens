"""Comparador de Imagens: o que mudou entre o antes e o depois, com um modelo de visão.

- `ingest`: arquivos enviados → imagens (soltas ou de dentro de PDF).
- `alignment`: encaixa o depois no antes e mede a diferença de pixels (sem modelo).
- `analysis`: forma os grupos, compara cada um e consolida a conclusão (com o modelo).
- `runs`: roda as análises em segundo plano; `store`: arquivos e SQLite; `api`: rotas e painel.

As libs de `libs/` (llm_gateway, imaging, obslog) vêm do Atest.AI. Sem instalar, as linhas abaixo as põem no caminho.
"""

import sys as _sys
from pathlib import Path as _Path

for _src in sorted((_Path(__file__).resolve().parent.parent / "libs").glob("*/src")):
    if str(_src) not in _sys.path:
        _sys.path.append(str(_src))
