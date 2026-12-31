# obslog

Eventos estruturados sobre o `logging` da biblioteca padrão, sem dependência nenhuma. Nasceu no Atest.AI e não
importa nada dele.

- **Contexto** (`bind`): campos como execução, pedido ou etapa entram em todo evento registrado dentro do bloco.
- **Eventos** (`EventLogger.event`): um nome e campos.
- **Aviso de espera** (`waiting`): enquanto algo demora (um modelo, um lote), avisa a cada N segundos e, depois de
  algumas vezes, marca como possível travamento.
- **Bloco medido** (`timed`): registra início, fim e erro, e guarda a duração.
- **Destinos** (`configure`): arquivo JSON lines (para Datadog, Splunk, ELK, CloudWatch) e/ou uma linha curta no
  terminal, com o texto que o seu projeto escolher (`humanize`).

## Instalar

```bash
pip install "obslog @ git+<url-do-repositório>#subdirectory=libs/obslog"
```

## Exemplo

```python
from pathlib import Path

import obslog

events = obslog.EventLogger("meuapp")
obslog.configure(
    ["meuapp"],
    json_path=Path("logs/meuapp.jsonl"),
    console=obslog.ConsoleFormatter(
        humanize=lambda name, f: f"{name} ({f['itens']} itens)" if "itens" in f else name,
        subject="pedido",
    ),
)

durations: dict[str, float] = {}
with obslog.bind(pedido="P-42"):
    with events.timed("etapa", "importar", durations):
        events.event("importado", itens=3)

print(durations)  # {"importar": 0.001}
```

No terminal:

```
21:22:48 INFO  [P-42] etapa_start
21:22:48 INFO  [P-42] importado (3 itens)
21:22:48 INFO  [P-42] etapa_end
```

No arquivo, uma linha JSON por evento, com o contexto e os campos:

```json
{"ts": "2026-12-12T21:22:24.493", "level": "INFO", "logger": "meuapp", "msg": "importado", "pedido": "P-42", "etapa": "importar", "event": "importado", "itens": 3}
```

O `etapa_end` leva `duration_s`; se o bloco levantar exceção, sai `etapa_error` (e depois o `etapa_end`) e a exceção segue.

**Bibliotecas que não dependem do obslog** saem no mesmo formato: basta registrar
`logger.info(nome, extra={"event": nome, **campos})` e incluir o nome do logger em `configure` (o Atest.AI faz isso
com `llm_gateway` e `imaging`).

## Testes

```bash
python -m pytest libs/obslog/tests
```
