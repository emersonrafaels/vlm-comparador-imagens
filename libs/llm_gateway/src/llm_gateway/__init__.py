"""llm_gateway: uma interface neutra para LLMs com saída estruturada (Pydantic), reutilizável em qualquer projeto.

- `contract`: o que o projeto monta e recebe (`Request` com `TextPart`/`ImagePart`/`DocumentPart`, `ProviderResponse`,
  `Usage`, `ProviderError`) e a interface `Provider` que cada SDK implementa.
- `providers`: adaptadores Anthropic, OpenAI, Google Gemini e IARA (Itaú); o SDK de cada um é importado só quando usado.
- `registry`: "provedor:modelo" → instância do provedor (`get`, `register`, `split_model`).
- `ratelimit`: fila por modelo e pausa compartilhada quando o provedor responde 429.

Eventos saem no logger "llm_gateway" do `logging` padrão (configure como quiser).
"""

from .contract import (
    DocumentPart,
    ImagePart,
    Part,
    Provider,
    ProviderError,
    ProviderResponse,
    Request,
    TextPart,
    Usage,
)
from .registry import PROVIDERS, clear_instances, get, register, set_instance, split_model

__all__ = [
    "PROVIDERS",
    "DocumentPart",
    "ImagePart",
    "Part",
    "Provider",
    "ProviderError",
    "ProviderResponse",
    "Request",
    "TextPart",
    "Usage",
    "clear_instances",
    "get",
    "register",
    "set_instance",
    "split_model",
]
