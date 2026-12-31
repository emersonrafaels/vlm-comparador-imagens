"""Log estruturado: JSON por linha em output/logs/comparador.jsonl e uma linha curta no terminal."""

from __future__ import annotations

import obslog

from .settings import Settings


def configure_logging(cfg: Settings) -> None:
    o = cfg.observability
    obslog.configure(
        ("comparador", "llm_gateway", "imaging"),
        level=o.level,
        json_path=cfg.logs_dir / "comparador.jsonl" if o.log_json else None,
        console=obslog.ConsoleFormatter(subject="stage") if o.log_console else None,
    )
