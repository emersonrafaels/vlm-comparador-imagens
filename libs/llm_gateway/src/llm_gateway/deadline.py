"""Tempo limite das chamadas: quanto esperar pelo tamanho do pedido e um vigia que desiste de chamada travada."""

from __future__ import annotations

import contextvars
import threading
import time
from dataclasses import dataclass
from typing import Any

from .contract import ProviderError
from .ratelimit import WaitClock, wait_clock


class LlmTimeout(ProviderError):
    """O modelo não respondeu dentro do limite calculado para a chamada (API fora do ar ou travada)."""


@dataclass(frozen=True)
class TimeoutPolicy:
    """Limite de cada tentativa pelo tamanho do pedido: muitas fotos ou PDFs e respostas longas ganham mais tempo.

    Fórmula: base_s + imagens × per_image_s + documentos × per_document_s + (max_tokens / 1000) × per_1k_tokens_s,
    limitada entre min_s e max_s.
    """

    base_s: float = 60
    per_image_s: float = 6
    per_document_s: float = 20
    per_1k_tokens_s: float = 10
    min_s: float = 60
    max_s: float = 600

    def limit(self, images: int = 0, documents: int = 0, max_tokens: int = 4000) -> float:
        """Tempo limite em segundos (uma casa decimal) para um pedido com essas imagens, PDFs e limite de saída."""
        t = self.base_s + images * self.per_image_s + documents * self.per_document_s
        t += max_tokens / 1000 * self.per_1k_tokens_s
        return round(min(max(t, self.min_s), self.max_s), 1)


def run_with_deadline(fn: Any, deadline_s: float, what: str) -> Any:
    """Roda `fn` numa thread e desiste em `deadline_s`: quem chama não fica preso se a API travar sem responder.

    A thread presa segue até o tempo limite do próprio SDK (é daemon e não segura o processo). O tempo que a chamada passa
    esperando vaga ou cota do provedor (`WaitClock`) não conta: só conta o modelo demorando a responder.

    Args:
        fn: função sem argumentos a executar (roda com uma cópia do contextvars atual, para manter o contexto do log).
        deadline_s: tempo máximo de espera, em segundos.
        what: descrição de quem está sendo esperado, usada na mensagem de erro.

    Returns:
        O que `fn` devolver.

    Raises:
        LlmTimeout: `fn` não terminou dentro de `deadline_s` (marcado como transitório).
        Exception: qualquer erro levantado por `fn` é repassado a quem chamou.
    """
    # `box` leva o resultado (ou o erro) da thread de volta para quem chamou.
    box: dict[str, Any] = {}
    # Copia o contexto atual (ex.: ids no log) para dentro da thread, com o relógio de espera por cota.
    ctx = contextvars.copy_context()
    clock = WaitClock()
    ctx.run(wait_clock.set, clock)

    def target() -> None:
        try:
            box["value"] = ctx.run(fn)
        except BaseException as e:  # noqa: BLE001 — repassado a quem chamou
            box["error"] = e

    # Thread daemon: se a chamada travar, ela não impede o processo de terminar.
    thread = threading.Thread(target=target, daemon=True, name="llm-gateway-call")
    t0 = time.monotonic()
    thread.start()
    # Espera `deadline_s` de chamada de verdade; se a thread ainda estiver viva, a API travou.
    while thread.is_alive():
        left = deadline_s + clock.total() - (time.monotonic() - t0)
        if left <= 0:
            clock.abandon()
            raise LlmTimeout(
                f"{what} não respondeu em {deadline_s:.0f} s; a API do modelo pode estar fora do ar ou travada",
                transient=True,
            )
        thread.join(max(left, 0.05))
    if "error" in box:
        raise box["error"]
    return box["value"]
