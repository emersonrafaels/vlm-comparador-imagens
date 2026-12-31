"""Eventos nomeados com campos estruturados, aviso periódico de espera e medição de blocos."""

from __future__ import annotations

import contextvars
import logging
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from .context import bind


class EventLogger:
    """Registra eventos em um logger do `logging`.

    Attributes:
        logger: o `logging.Logger` de destino (configure handlers com `obslog.configure`).
    """

    def __init__(self, name: str):
        self.logger = logging.getLogger(name)

    def event(self, name: str, level: int = logging.INFO, **fields: Any) -> None:
        """Registra o evento `name` com os campos (viram atributos do `LogRecord`)."""
        self.logger.log(level, name, extra={"event": name, **fields})

    @contextmanager
    def waiting(self, name: str, every_s: float, stalled_after: int = 3, **fields: Any) -> Iterator[None]:
        """Registra `<name>_request` e, enquanto o bloco não termina, `<name>_waiting` a cada `every_s` segundos.

        A partir de `stalled_after` avisos, o aviso sobe para WARNING com `stalled=True` (possível travamento). O aviso
        sai numa thread à parte com o mesmo contexto, então aparece mesmo com o bloco parado.

        Args:
            name: prefixo dos eventos.
            every_s: intervalo entre avisos; 0 ou menos desliga os avisos (só sai o `_request`).
            stalled_after: quantos avisos até marcar possível travamento.
            **fields: campos repetidos em todos os eventos.
        """
        self.event(f"{name}_request", **fields)
        if every_s <= 0:
            yield
            return
        done = threading.Event()
        ctx = contextvars.copy_context()
        t0 = time.perf_counter()

        def beat() -> None:
            n = 0
            while not done.wait(every_s):
                n += 1
                stalled = n >= stalled_after
                self.event(
                    f"{name}_waiting",
                    logging.WARNING if stalled else logging.INFO,
                    elapsed_s=round(time.perf_counter() - t0),
                    stalled=stalled,
                    **fields,
                )

        thread = threading.Thread(target=ctx.run, args=(beat,), daemon=True, name=f"{self.logger.name}-{name}-heartbeat")
        thread.start()
        try:
            yield
        finally:
            done.set()
            thread.join(timeout=5)  # nenhum aviso de espera sai depois do fim do bloco

    @contextmanager
    def timed(self, kind: str, name: str, durations: dict[str, float] | None = None) -> Iterator[None]:
        """Mede o bloco: põe `{kind: name}` no contexto e registra `<kind>_start`, `<kind>_end` e, em erro, `<kind>_error`.

        Args:
            kind: tipo do bloco (ex.: "stage"); vira o nome do campo de contexto e o prefixo dos eventos.
            name: nome do bloco (ex.: "photos").
            durations: se dado, recebe `durations[name] = segundos`.
        """
        with bind(**{kind: name}):
            t0 = time.perf_counter()
            self.event(f"{kind}_start")
            try:
                yield
            except Exception:
                self.event(f"{kind}_error", logging.ERROR, duration_s=round(time.perf_counter() - t0, 3))
                raise
            finally:
                dur = round(time.perf_counter() - t0, 3)
                if durations is not None:
                    durations[name] = dur
                self.event(f"{kind}_end", duration_s=dur)
