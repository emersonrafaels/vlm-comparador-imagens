"""Liga os formatadores aos loggers do projeto."""

from __future__ import annotations

import logging
import sys
from collections.abc import Iterable
from pathlib import Path

from .formatters import ConsoleFormatter, JsonFormatter


def configure(
    loggers: Iterable[str],
    level: str | int = "INFO",
    json_path: Path | None = None,
    console: ConsoleFormatter | None = None,
    console_level: str | int = "INFO",
) -> Path | None:
    """Configura cada logger com um arquivo JSON lines e/ou o terminal (substitui os handlers que ele já tinha).

    Os loggers não propagam para o logger raiz (evita linha repetida quando a aplicação também configura o raiz).

    Args:
        loggers: nomes dos loggers (ex.: ("meuapp", "llm_gateway")); todos escrevem nos mesmos destinos.
        level: nível mínimo dos loggers.
        json_path: arquivo JSON lines (a pasta é criada); None não grava arquivo.
        console: formatador do terminal (stderr); None não escreve no terminal.
        console_level: nível mínimo no terminal.

    Returns:
        O caminho do arquivo JSON lines, se houver.
    """
    handlers: list[logging.Handler] = []
    if json_path is not None:
        json_path.parent.mkdir(parents=True, exist_ok=True)
        h = logging.FileHandler(json_path, encoding="utf-8")
        h.setFormatter(JsonFormatter())
        handlers.append(h)
    if console is not None:
        c = logging.StreamHandler(sys.stderr)
        c.setFormatter(console)
        c.setLevel(console_level.upper() if isinstance(console_level, str) else console_level)
        handlers.append(c)
    for name in loggers:
        logger = logging.getLogger(name)
        for old in logger.handlers:
            if isinstance(old, logging.FileHandler):
                old.close()
        logger.handlers.clear()
        logger.setLevel(level.upper() if isinstance(level, str) else level)
        logger.propagate = False
        for h in handlers:
            logger.addHandler(h)
    return json_path
