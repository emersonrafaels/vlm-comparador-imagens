"""obslog: eventos estruturados sobre o `logging` da biblioteca padrão, prontos para qualquer projeto.

- `bind(**campos)`: contexto (ex.: execução, pedido, etapa) que entra em todo evento registrado dentro do bloco,
  inclusive nas threads iniciadas com `contextvars.copy_context()`.
- `EventLogger(nome)`: `event(nome, **campos)`, `waiting(...)` (aviso periódico enquanto algo demora) e `timed(...)`
  (mede um bloco e registra início, fim e erro).
- `JsonFormatter`: uma linha JSON por evento (arquivo para Datadog, Splunk, ELK, CloudWatch...).
- `ConsoleFormatter`: uma linha curta por evento para o terminal; o texto vem de uma função `humanize` do projeto.
- `configure(...)`: liga os formatadores aos loggers do projeto.

Só usa a biblioteca padrão. Um evento é um `LogRecord` com o atributo `event` e os campos como atributos extras, então
bibliotecas que não dependem do obslog (ex.: `logger.info(nome, extra={"event": nome, ...})`) saem no mesmo formato.
"""

from .context import bind, fields
from .events import EventLogger
from .formatters import ConsoleFormatter, JsonFormatter, record_fields
from .setup import configure

__all__ = [
    "ConsoleFormatter",
    "EventLogger",
    "JsonFormatter",
    "bind",
    "configure",
    "fields",
    "record_fields",
]
