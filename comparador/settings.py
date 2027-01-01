"""Configuração: o Dynaconf lê config/*.toml e o Pydantic valida."""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

from dynaconf import Dynaconf
from llm_gateway import split_model
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parent.parent
DIR_CONFIG = ROOT / "config"

SECRETS = {
    "anthropic_api_key": "ANTHROPIC_API_KEY",
    "openai_api_key": "OPENAI_API_KEY",
    "gemini_api_key": "GEMINI_API_KEY",
    "iara_client_id": "IARA_CLIENT_ID",
    "iara_client_secret": "IARA_CLIENT_SECRET",
    "iara_access_token": "IARA_ACCESS_TOKEN",
}
KEY_ENV_VAR: dict[str, tuple[str, ...]] = {
    "anthropic": ("ANTHROPIC_API_KEY",),
    "openai": ("OPENAI_API_KEY",),
    "google": ("GEMINI_API_KEY",),
    "iara": ("IARA_CLIENT_ID", "IARA_CLIENT_SECRET"),
}
Effort = Literal["", "low", "medium", "high", "xhigh", "max"]


class Execution(BaseModel):
    mode: Literal["api", "simulated"] = "api"


class ModelPair(BaseModel):
    main: str = ""
    fast: str = ""


class Models(ModelPair):
    fallback: ModelPair = ModelPair()


class Llm(BaseModel):
    default_provider: str = "anthropic"
    max_tokens: int = 16000
    effort: Effort = "medium"
    timeout_s: float = 300
    max_retries: int = 3
    timeout_base_s: float = 60
    timeout_per_image_s: float = 8
    timeout_per_1k_tokens_s: float = 10
    timeout_min_s: float = 90
    timeout_max_s: float = 600
    use_disk_cache: bool = True
    provider_options: dict[str, dict[str, Any]] = {}


class Pipeline(BaseModel):
    parallel_pairs: int = Field(3, ge=1, le=16)
    max_images: int = 40
    max_pairs: int = 20
    max_group_images: int = Field(6, ge=2, le=12)
    max_file_mb: int = 50
    max_pdf_pages: int = 100
    parallel_pdfs: int = Field(2, ge=1, le=8)
    max_batch_files: int = 200
    pairing_image_side: int = 768


class Paths(BaseModel):
    data: str = "data"
    cache: str = ".cache/llm"
    logs: str = "output/logs"


class ProviderCfg(ModelPair):
    label: str = ""
    enabled: bool = True


class PanelCfg(BaseModel):
    host: str = "127.0.0.1"
    port: int = 8010
    notice: str = ""
    providers: dict[str, ProviderCfg] = {}


class Observability(BaseModel):
    level: str = "INFO"
    log_json: bool = True
    log_console: bool = True


class Price(BaseModel):
    input: float
    output: float
    cache_write: float = 0
    cache_read: float = 0


class Costs(BaseModel):
    usd_brl_rate: float = 5.4
    prices: dict[str, Price] = {}


class Prompts(BaseModel):
    version: str
    compare: str
    sequence: str
    pairing: str
    synthesis: str


class Preset(BaseModel):
    """Modelo de pergunta oferecido no painel."""

    id: str
    label: str
    prompt: str


class Settings(BaseModel):
    environment: str = "development"
    version: str = "0"
    execution: Execution = Execution()
    models: Models
    llm: Llm = Llm()
    pipeline: Pipeline = Pipeline()
    paths: Paths = Paths()
    panel: PanelCfg = PanelCfg()
    observability: Observability = Observability()
    costs: Costs = Costs()
    prompts: Prompts
    presets: list[Preset] = []

    @property
    def simulated(self) -> bool:
        return self.execution.mode == "simulated"

    @property
    def data_dir(self) -> Path:
        return ROOT / self.paths.data

    @property
    def cache_dir(self) -> Path:
        return ROOT / self.paths.cache

    @property
    def logs_dir(self) -> Path:
        return ROOT / self.paths.logs

    def full_model(self, model: str) -> str:
        """Modelo sempre com o prefixo do provedor."""
        return ":".join(split_model(model, self.llm.default_provider))

    def price(self, model: str) -> Price | None:
        return self.costs.prices.get(model) or self.costs.prices.get(model.split(":", 1)[-1])


def _lowercase(d: Any) -> Any:
    """O Dynaconf devolve algumas chaves em maiúsculas."""
    if isinstance(d, dict):
        return {str(k).lower(): _lowercase(v) for k, v in d.items()}
    if isinstance(d, list):
        return [_lowercase(v) for v in d]
    return d


@lru_cache(maxsize=4)
def load_settings(environment: str | None = None) -> Settings:
    """Configuração validada. As chaves de .secrets.toml viram variáveis de ambiente e saem do objeto (não vão para o log)."""
    raw = Dynaconf(
        root_path=str(DIR_CONFIG),
        settings_files=["settings.toml", "prompts.toml"],
        secrets=".secrets.toml",
        environments=True,
        env_switcher="COMPARADOR_ENV",
        env=environment or os.getenv("COMPARADOR_ENV", "development"),
        envvar_prefix="COMPARADOR",
        merge_enabled=True,
    )
    for secret, variable in SECRETS.items():
        if (value := raw.get(secret)) and not os.getenv(variable):
            os.environ[variable] = value
    data = _lowercase(raw.as_dict())
    for secret in SECRETS:
        data.pop(secret, None)
    data["environment"] = raw.current_env.lower()
    return Settings.model_validate(data)


def has_credentials(provider: str) -> bool:
    """True se as credenciais do provedor estão no ambiente (provedor desconhecido: True)."""
    if provider == "anthropic" and os.getenv("ANTHROPIC_AUTH_TOKEN"):
        return True
    return all(os.getenv(v) for v in KEY_ENV_VAR.get(provider, ()))
