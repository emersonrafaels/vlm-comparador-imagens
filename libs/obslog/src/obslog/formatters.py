"""Formatadores: JSON por linha (arquivo) e linha curta legível (terminal)."""

from __future__ import annotations

import json
import logging
from collections.abc import Callable, Mapping
from datetime import datetime
from typing import Any

from .context import fields as context_fields

_DEFAULT_FIELDS = set(logging.LogRecord("", 0, "", 0, "", (), None).__dict__) | {"message", "asctime"}


def record_fields(record: logging.LogRecord) -> dict[str, Any]:
    """Campos extras do registro (os passados em `extra=`, incluindo `event`)."""
    return {k: v for k, v in record.__dict__.items() if k not in _DEFAULT_FIELDS}


class JsonFormatter(logging.Formatter):
    """Uma linha JSON por evento: hora, nível, logger, mensagem, campos de contexto e campos extras (sem os nulos)."""

    def format(self, record: logging.LogRecord) -> str:
        out: dict[str, Any] = {
            "ts": datetime.fromtimestamp(record.created).isoformat(timespec="milliseconds"),
            "level": record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
            **context_fields(),
        }
        out.update(record_fields(record))
        if record.exc_info:
            out["error"] = self.formatException(record.exc_info)
        return json.dumps({k: v for k, v in out.items() if v is not None}, ensure_ascii=False, default=str)


Humanize = Callable[[str, dict[str, Any]], str]


class ConsoleFormatter(logging.Formatter):
    """Linha curta para o terminal: `HH:MM:SS NÍVEL [assunto] texto`.

    Args:
        humanize: texto do evento a partir de (nome, campos). Os campos de contexto chegam com prefixo "_"
            (ex.: "_stage"). Sem `humanize`, sai o nome do evento e os campos.
        subject: campo de contexto mostrado entre colchetes (ex.: "ticket"); None não mostra.
        level_names: rótulo de cada nível (ex.: {"WARNING": "AVISO"}).
    """

    def __init__(
        self,
        humanize: Humanize | None = None,
        subject: str | None = None,
        level_names: Mapping[str, str] | None = None,
    ):
        super().__init__()
        self.humanize = humanize or default_humanize
        self.subject = subject
        self.level_names = dict(level_names or {})

    def format(self, record: logging.LogRecord) -> str:
        fields = record_fields(record)
        ctx = context_fields()
        fields.update({f"_{k}": v for k, v in ctx.items()})
        name = fields.get("event")
        text = self.humanize(name, fields) if name else record.getMessage()
        subject = ctx.get(self.subject) if self.subject else None
        level = self.level_names.get(record.levelname, record.levelname)
        base = f"{datetime.fromtimestamp(record.created):%H:%M:%S} {level:<5} {f'[{subject}] ' if subject else ''}{text}"
        return base + ("\n" + self.formatException(record.exc_info) if record.exc_info else "")


def default_humanize(name: str, fields: dict[str, Any]) -> str:
    """Nome do evento seguido dos campos `k=v` (sem os de contexto, que começam com "_")."""
    shown = {k: v for k, v in fields.items() if not k.startswith("_") and k != "event"}
    return f"{name} " + " ".join(f"{k}={v}" for k, v in shown.items()) if shown else name
