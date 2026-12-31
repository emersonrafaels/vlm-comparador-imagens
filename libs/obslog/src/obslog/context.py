"""Contexto dos eventos: campos que valem para todo evento registrado dentro de um bloco `with bind(...)`."""

from __future__ import annotations

import contextvars
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

_fields: contextvars.ContextVar[dict[str, Any]] = contextvars.ContextVar("obslog_fields", default={})  # noqa: B039


def fields() -> dict[str, Any]:
    """Campos de contexto em vigor (cópia)."""
    return dict(_fields.get())


@contextmanager
def bind(**values: Any) -> Iterator[None]:
    """Acrescenta campos ao contexto enquanto o bloco roda; campos `None` são ignorados (não apagam o atual).

    Exemplo:
        with bind(run="r1", ticket="T-9"):
            log.event("start")   # o evento leva run e ticket
    """
    new = {k: v for k, v in values.items() if v is not None}
    if not new:
        yield
        return
    token = _fields.set({**_fields.get(), **new})
    try:
        yield
    finally:
        _fields.reset(token)
