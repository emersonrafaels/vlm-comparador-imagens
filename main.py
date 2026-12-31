"""Comparador de Imagens — ponto de entrada.

python main.py                                   sobe o painel (config/settings.toml, seção [panel])
python main.py --port 8080 --simulated           outra porta; sem chave de API e sem custo
python main.py --compare antes.jpg depois.jpg    compara pelo terminal e escreve o resultado em JSON
python main.py --compare relatorio.pdf --prompt "O serviço foi executado?"
"""

from __future__ import annotations

import argparse
import sys
import time
from datetime import datetime
from pathlib import Path


def main() -> int:
    parser = argparse.ArgumentParser(description="Compara imagens de antes e depois com um modelo de visão.")
    parser.add_argument("--host")
    parser.add_argument("--port", type=int)
    parser.add_argument("--simulated", action="store_true", help="responde sem chamar modelo nenhum")
    parser.add_argument("--compare", nargs="+", metavar="ARQUIVO", help="imagens ou PDFs a comparar pelo terminal")
    parser.add_argument("--prompt", help="o que você quer saber (padrão: o primeiro pedido pronto de config/prompts.toml)")
    args = parser.parse_args()

    from comparador.logs import configure_logging
    from comparador.settings import load_settings

    cfg = load_settings()
    if args.simulated:
        cfg.execution.mode = "simulated"
    configure_logging(cfg)
    if args.compare:
        return compare(cfg, args.compare, args.prompt)

    import uvicorn

    from comparador.api import DIST, create_app

    host, port = args.host or cfg.panel.host, args.port or cfg.panel.port
    if not DIST.exists():
        print("O painel não está compilado: rode  cd panel && npm ci && npm run build", file=sys.stderr)
    print(f"Comparador de Imagens em http://{'localhost' if host in ('0.0.0.0', '127.0.0.1') else host}:{port}")
    uvicorn.run(create_app(cfg), host=host, port=port, log_level="warning")
    return 0


def compare(cfg, files: list[str], prompt: str | None) -> int:
    """Uma comparação pelo terminal; fica gravada e aparece também no painel."""
    from comparador.ingest import IngestError, ingest
    from comparador.models import Comparison
    from comparador.runs import RunError, RunManager, RunRequest
    from comparador.store import Store

    if missing := [f for f in files if not Path(f).is_file()]:
        print(f"Arquivo não encontrado: {', '.join(missing)}", file=sys.stderr)
        return 2
    manager = RunManager(cfg, Store(cfg.data_dir))
    now = datetime.now()
    cid = f"{now:%Y%m%d-%H%M%S}-cli{now.microsecond % 1000:03d}"
    try:
        images, pdfs = ingest([(Path(f).name, Path(f).read_bytes()) for f in files], manager.store.path(cid), cfg.pipeline)
        comparison = Comparison(id=cid, title=Path(files[0]).stem, created_at=now, images=images, pdfs=pdfs)
        manager.store.add(comparison)
        run = manager.start(comparison, RunRequest(prompt=prompt or cfg.presets[0].prompt))
    except (IngestError, RunError) as e:
        manager.store.delete(cid)
        print(e, file=sys.stderr)
        return 2
    while (state := manager.store.run(run.id)).status == "running":
        time.sleep(0.3)
    sys.stdout.reconfigure(encoding="utf-8")
    print(state.model_dump_json(indent=2, exclude={"calls": {"__all__": {"response"}}}))
    return 0 if state.status == "done" else 1


if __name__ == "__main__":
    sys.exit(main())
