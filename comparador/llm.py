"""Chamadas ao modelo: gateway com cache e contingência, tempo limite, nova tentativa de resposta cortada e custo."""

from __future__ import annotations

from typing import TypeVar

from llm_gateway import ImagePart, Part, Provider, ProviderError, split_model
from llm_gateway.client import CallRecord, GatewayClient, GatewayConfig
from llm_gateway.deadline import TimeoutPolicy, run_with_deadline
from pydantic import BaseModel

from .models import LlmCall
from .settings import Effort, Settings
from .simulated import SimulatedProvider

T = TypeVar("T", bound=BaseModel)
MAX_TOKENS_CEILING = 64000


class LlmClient:
    """Uma instância por análise (o esforço e o uso do cache mudam de uma para outra)."""

    def __init__(self, cfg: Settings, effort: Effort = "", refresh: bool = False, instances: dict[str, Provider] | None = None):
        """
        Args:
            refresh: ignora as respostas guardadas em disco (mas grava as novas).
            instances: provedores prontos por nome (testes); no modo simulado, todos são o provedor simulado.
        """
        self.cfg = cfg
        if instances is None and cfg.simulated:
            fake = SimulatedProvider()
            instances = {name: fake for name in ("anthropic", "openai", "google", "iara")}
        o = cfg.llm
        self.gateway = GatewayClient(
            GatewayConfig(
                default_provider=o.default_provider,
                effort=effort,
                timeout_s=o.timeout_s,
                max_retries=o.max_retries,
                provider_options=o.provider_options,
                cache_dir=cfg.cache_dir if o.use_disk_cache and not cfg.simulated and instances is None else None,
                refresh_cache=refresh,
            ),
            instances,
        )
        self.policy = TimeoutPolicy(
            o.timeout_base_s, o.timeout_per_image_s, 0, o.timeout_per_1k_tokens_s, o.timeout_min_s, o.timeout_max_s
        )

    def call(
        self, task: str, system: str, parts: list[Part], output: type[T], model: str, fallback: str = "", label: str = ""
    ) -> tuple[T, LlmCall]:
        """Resposta validada e o registro da chamada, com o custo.

        Raises:
            ProviderError: falha do provedor, já depois da contingência e da nova tentativa.
        """
        same = fallback and split_model(fallback)[0] == split_model(model)[0]  # nunca muda de provedor sem a pessoa saber
        images = sum(isinstance(p, ImagePart) for p in parts)
        max_tokens = self.cfg.llm.max_tokens
        while True:
            limit = self.policy.limit(images, 0, max_tokens)
            try:
                obj, rec = run_with_deadline(
                    lambda tokens=max_tokens, limit=limit: self.gateway.structured(
                        task=task, system=system, parts=parts, output=output, model=model, max_tokens=tokens,
                        meta={}, fallback=fallback if same else None, timeout_s=limit,
                    ),
                    # folga para as novas tentativas do SDK e a contingência
                    limit * 2 + 30,
                    f"O modelo {model}",
                )  # fmt: skip
                return obj, self._record(rec, label)
            except ProviderError as e:
                if not e.truncated or max_tokens >= MAX_TOKENS_CEILING:
                    raise
                max_tokens = min(max_tokens * 2, MAX_TOKENS_CEILING)

    def _record(self, rec: CallRecord, label: str) -> LlmCall:
        price = self.cfg.price(rec.model)
        cost = 0.0
        if price and not self.cfg.simulated:
            cost = (
                rec.input_tokens * price.input
                + rec.output_tokens * price.output
                + rec.cache_read_tokens * price.cache_read
                + rec.cache_write_tokens * price.cache_write
            ) / 1e6
        fields = {k: v for k, v in vars(rec).items() if k in LlmCall.model_fields}
        return LlmCall(**fields, label=label, cost_usd=round(cost, 6), priced=price is not None or self.cfg.simulated)
