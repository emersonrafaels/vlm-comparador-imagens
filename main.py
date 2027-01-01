"""Comparador de Imagens — ponto de entrada.

python main.py                                   sobe o painel (config/settings.toml, seção [panel])
python main.py --port 8080 --simulated           outra porta; sem chave de API e sem custo
python main.py --compare antes.jpg depois.jpg    compara pelo terminal e escreve o resultado em JSON
python main.py --compare relatorio.pdf --prompt "O serviço foi executado?"
python main.py --backtest pasta                  analisa os PDFs e as fotos da pasta e grava a base em Excel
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
    parser.add_argument("--backtest", "--batch", dest="batch", metavar="PASTA", help="analisa os PDFs e as fotos da pasta toda")
    parser.add_argument("--output", metavar="ARQUIVO", help="com --backtest: onde gravar o Excel (padrão: output/lotes/)")
    parser.add_argument("--prompt", help="o que você quer saber (padrão: um pedido pronto de config/prompts.toml)")
    args = parser.parse_args()

    from comparador.logs import configure_logging
    from comparador.settings import load_settings

    cfg = load_settings()
    if args.simulated:
        cfg.execution.mode = "simulated"
    configure_logging(cfg)
    if args.compare:
        return compare(cfg, args.compare, args.prompt)
    if args.batch:
        return run_batch(cfg, Path(args.batch), args.prompt, args.output)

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


def run_batch(cfg, folder: Path, prompt: str | None, output: str | None) -> int:
    """Um backtest pelo terminal; aparece também na seção Backtest do painel. Devolve 1 se algum relatório falhou."""
    from comparador import spreadsheet
    from comparador.batch import SERVICE_PT, BatchError, BatchManager, BatchRequest
    from comparador.ingest import safe_name
    from comparador.runs import RunManager
    from comparador.settings import ROOT
    from comparador.store import Store

    sys.stdout.reconfigure(encoding="utf-8")
    kinds = {".pdf", ".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff", ".gif"}
    files = sorted(p for p in folder.rglob("*") if p.is_file() and p.suffix.lower() in kinds) if folder.is_dir() else []
    if not files:
        print(f"Nenhum PDF nem imagem em {folder}", file=sys.stderr)
        return 2
    photos = {p.parent for p in files if p.suffix.lower() != ".pdf"}  # as fotos de uma pasta são um relatório só
    total = len(photos) + sum(p.suffix.lower() == ".pdf" for p in files)
    root = folder.resolve().parent if folder in photos else folder.resolve()  # fotos na raiz levam o nome da pasta
    if total > cfg.pipeline.max_batch_files:
        print(f"São {total} relatórios: o limite é {cfg.pipeline.max_batch_files} (max_batch_files).", file=sys.stderr)
        return 2
    manager = BatchManager(RunManager(cfg, Store(cfg.data_dir)))
    preset = next((p for p in cfg.presets if p.id == "service"), cfg.presets[0])
    limit = cfg.pipeline.max_file_mb * 1024 * 1024
    try:
        batch = manager.create(BatchRequest(title=folder.resolve().name[:120], prompt=prompt or preset.prompt))
        for p in files:
            with open(p, "rb") as f:
                manager.add_file(batch.id, p.resolve().relative_to(root).as_posix(), f.read(limit + 1))
        total = len(manager.get(batch.id).items)
        print(f"{total} relatórios em análise. Ctrl+C para; dá para continuar pelo painel, seção Backtest.")
        manager.start(batch.id)
    except BatchError as e:
        print(e, file=sys.stderr)
        return 2
    seen: set[str] = set()

    def show() -> None:
        for item in manager.get(batch.id).items:
            if item.status in ("done", "error") and item.id not in seen:
                seen.add(item.id)
                verdict = SERVICE_PT[item.result.service] if item.result else f"FALHOU: {item.error}"
                print(f"[{len(seen)}/{total}] {item.file}: {verdict}", flush=True)

    try:
        while manager.get(batch.id).status in ("running", "stopping"):
            show()
            time.sleep(0.5)
    except KeyboardInterrupt:
        manager.interrupt(batch.id)
        print("Parado. O que já terminou está na base.")
    show()
    batch = manager.get(batch.id)
    target = Path(output) if output else ROOT / "output" / "lotes" / f"{safe_name(batch.title, set())}_{batch.id}.xlsx"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(spreadsheet.build(batch, manager.store))
    print(f"Base de resultado: {target}")
    return 0 if all(i.status == "done" for i in batch.items) else 1


if __name__ == "__main__":
    sys.exit(main())
