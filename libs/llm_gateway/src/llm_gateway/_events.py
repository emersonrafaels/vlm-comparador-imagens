"""Eventos do gateway no `logging` padrão (logger "llm_gateway"), sem depender de nenhuma lib de log.

Cada evento é um `LogRecord` com o atributo `event` e os campos como atributos extras: quem usa o gateway decide o
formato (ex.: obslog grava JSON por linha e mostra no terminal) configurando o logger "llm_gateway".
"""

from __future__ import annotations

import logging
from typing import Any

log = logging.getLogger("llm_gateway")


def event(name: str, level: int = logging.INFO, **fields: Any) -> None:
    """Registra o evento `name` com campos estruturados."""
    log.log(level, name, extra={"event": name, **fields})
