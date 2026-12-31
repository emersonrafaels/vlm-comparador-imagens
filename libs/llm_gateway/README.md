# llm_gateway

Uma interface neutra para LLMs com **saída estruturada (Pydantic)**: o projeto monta um `Request` (texto, imagens e
PDFs) e pede um modelo Pydantic; cada provedor traduz para a sua API. Nasceu no Atest.AI e não importa nada dele.

| Módulo | O que tem |
|---|---|
| `contract` | `Request`, `TextPart`, `ImagePart`, `DocumentPart`, `ProviderResponse`, `Usage`, `ProviderError` e a interface `Provider` |
| `providers/` | Anthropic (com Message Batches), OpenAI, Google Gemini e IARA (Itaú); o SDK de cada um só é importado quando usado |
| `registry` | `"provedor:modelo"` → instância do provedor (`get`, `register`, `split_model`) |
| `ratelimit` | fila por modelo e pausa compartilhada quando o provedor responde 429 |
| `deadline` | `run_with_deadline` (tempo limite por chamada), `TimeoutPolicy` (limite pelo tamanho do pedido), `LlmTimeout` |
| `client` | `GatewayClient`: cache em disco → provedor → contingência em erro transitório; `BatchGatewayClient`: junta as chamadas de várias threads em lotes |

## Instalar

```bash
pip install "llm-gateway[anthropic] @ git+<url-do-repositório>#subdirectory=libs/llm_gateway"   # ou [openai], [google], [pdf]
```

## Exemplo

```python
from pathlib import Path

from pydantic import BaseModel

from llm_gateway import TextPart
from llm_gateway.client import GatewayClient, GatewayConfig


class Resumo(BaseModel):
    titulo: str
    pontos: list[str]


client = GatewayClient(GatewayConfig(default_provider="anthropic", cache_dir=Path(".cache/llm")))
resumo, chamada = client.structured(
    task="resumo",
    system="Resuma o texto em um título e até 3 pontos.",
    parts=[TextPart("...texto...")],
    output=Resumo,
    model="anthropic:claude-sonnet-5-5",   # sem prefixo, vale default_provider
    max_tokens=800,
    meta={},
    fallback="openai:<modelo>",            # opcional: usado em erro transitório
)
print(resumo.titulo, chamada.input_tokens, chamada.from_cache)
```

A credencial de cada provedor vem do ambiente (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`,
`IARA_CLIENT_ID` + `IARA_CLIENT_SECRET`). Opções por provedor vão em `GatewayConfig.provider_options`.

**Outro provedor** (modelo local, outro gateway): implemente `Provider.generate(req, output)` e registre com
`llm_gateway.register("nome", fabrica)`; depois use `"nome:modelo"`. Para testar sem rede, passe instâncias prontas:

```python
from llm_gateway import ProviderResponse, Usage


class Falso:
    def generate(self, req, output):
        return ProviderResponse(obj=output(titulo="ok", pontos=[]), usage=Usage(input=10, output=5), resolved_model=req.model)


client = GatewayClient(GatewayConfig(), instances={"anthropic": Falso()})
```

**Registro da chamada**: `structured` devolve o objeto validado e um `CallRecord` (tokens, tempo, modelo, se veio do
cache ou de lote, hashes do prompt e do schema). Para guardar no formato do seu projeto, sobrescreva
`GatewayClient.record` (o Atest.AI converte em `LlmCall`, com a versão dos prompts).

Eventos (chamada, contingência, lote enviado) saem no logger `llm_gateway` do `logging` padrão.

## Testes

```bash
python -m pytest libs/llm_gateway/tests
```
