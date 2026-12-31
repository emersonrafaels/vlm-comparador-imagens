"""Registro de provedores de LLM (anthropic, openai, google, iara). Para incluir outro (modelo local...), implemente
`Provider` e registre com `register("nome", fabrica)`; depois use "nome:modelo".
Opções específicas de um provedor chegam como argumentos da fábrica.
"""

from __future__ import annotations

from collections.abc import Callable
from threading import Lock

from .contract import Provider

Factory = Callable[..., Provider]


def _anthropic(**kw) -> Provider:
    from .providers.anthropic import AnthropicProvider

    return AnthropicProvider(**kw)


def _openai(**kw) -> Provider:
    from .providers.openai import OpenAIProvider

    return OpenAIProvider(**kw)


def _google(**kw) -> Provider:
    from .providers.google import GoogleProvider

    return GoogleProvider(**kw)


def _iara(**kw) -> Provider:
    from .providers.iara import IaraProvider

    return IaraProvider(**kw)


PROVIDERS: dict[str, Factory] = {
    "anthropic": _anthropic,
    "openai": _openai,
    "google": _google,
    "iara": _iara,
}
_instances: dict[str, Provider] = {}
_lock = Lock()


def register(name: str, factory: Factory) -> None:
    """Registra a fábrica de um provedor sob um nome (usado em "nome:modelo")."""
    PROVIDERS[name] = factory


def split_model(model: str, default: str = "anthropic") -> tuple[str, str]:
    """'openai:gpt-x' → ('openai', 'gpt-x'); 'claude-sonnet-5-5' → (padrao, 'claude-sonnet-5-5').

    Args:
        model: "provedor:modelo" ou só o id do modelo.
        default: provedor usado quando não há prefixo.

    Returns:
        (nome do provedor em minúsculas, id do modelo no provedor).
    """
    if ":" in model:
        prov, mid = model.split(":", 1)
        return prov.strip().lower(), mid.strip()
    return default, model


def get(name: str, **kw) -> Provider:
    """Instância única por provedor (os SDKs reaproveitam conexões).

    Args:
        name: nome registrado do provedor ("anthropic", "openai", "google", "iara"...).
        **kw: argumentos da fábrica (timeout, tentativas, opções do provedor); só valem na primeira chamada, quando a
            instância é criada.

    Returns:
        A instância do provedor, criada na primeira chamada e reaproveitada nas seguintes.

    Raises:
        KeyError: provedor não registrado.
    """
    # Trava: várias threads (pedidos em paralelo) podem pedir o mesmo provedor ao mesmo tempo.
    with _lock:
        if name not in _instances:
            if name not in PROVIDERS:
                raise KeyError(f"provedor '{name}' não registrado; disponíveis: {', '.join(PROVIDERS)}")
            _instances[name] = PROVIDERS[name](**kw)
        return _instances[name]


def set_instance(name: str, provider: Provider) -> None:
    """Injeta uma instância pronta (testes, clientes com configuração própria)."""
    with _lock:
        _instances[name] = provider


def clear_instances() -> None:
    """Descarta as instâncias criadas (a próxima `get` cria de novo)."""
    with _lock:
        _instances.clear()
