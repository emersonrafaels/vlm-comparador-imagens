"""Formato das respostas do modelo. As descrições são instruções: mudar uma muda o comportamento.

As caixas vêm em pixels da imagem enviada (o Claude localiza melhor assim do que em 0–1000); `analysis` converte para
frações."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

Level = Literal["high", "medium", "low"]
YesNo = Literal["yes", "no", "undetermined"]
YesPartialNo = Literal["yes", "partial", "no", "undetermined"]
ChangeKind = Literal["added", "removed", "modified", "moved", "repaired", "damaged"]
ChangeLevel = Literal["none", "minor", "moderate", "major"]


class BoxPx(BaseModel):
    x1: int = Field(description="esquerda, em pixels")
    y1: int = Field(description="topo, em pixels")
    x2: int = Field(description="direita, em pixels")
    y2: int = Field(description="base, em pixels")


class ChangeOut(BaseModel):
    title: str = Field(description="nome curto da mudança, até 8 palavras")
    kind: ChangeKind = Field(
        description="added = acrescentado; removed = retirado; modified = alterado (cor, texto, posição de peça, troca); "
        "moved = mesmo item em outro lugar; repaired = dano corrigido ou acabamento feito; damaged = dano novo"
    )
    description: str = Field(description="o que mudou e onde, em 1 a 3 frases")
    before_state: str = Field(description="como estava no antes, em poucas palavras")
    after_state: str = Field(description="como ficou no depois, em poucas palavras")
    relevance: Level = Field(description="importância para o pedido da pessoa")
    confidence: Level = Field(description="certeza de que a mudança é real e não efeito de captura")
    before_box: BoxPx | None = Field(description="região na imagem ANTES; null se não dá para localizar")
    after_box: BoxPx | None = Field(description="região na imagem DEPOIS; null se não dá para localizar")


class PairOut(BaseModel):
    before_description: str = Field(description="o que a imagem ANTES mostra, em 1 a 3 frases")
    after_description: str = Field(description="o que a imagem DEPOIS mostra, em 1 a 3 frases")
    same_scene: YesPartialNo = Field(description="as duas mostram o mesmo local, objeto ou documento?")
    same_scene_reason: str = Field(description="os pontos fixos que confirmam ou desmentem")
    order_plausible: YesNo = Field(description="a ordem antes → depois faz sentido? no = parece invertida")
    order_reason: str = Field(description="por quê, em uma frase")
    changes: list[ChangeOut] = Field(description="mudanças reais, da mais para a menos importante; vazia se não há")
    unchanged: list[str] = Field(description="elementos importantes para o pedido que continuam iguais; até 6")
    capture_differences: list[str] = Field(description="diferenças só de ângulo, luz, zoom, foco ou enquadramento")
    limitations: list[str] = Field(description="o que não dá para afirmar e por quê; vazia se nada")
    change_level: ChangeLevel = Field(description="tamanho do conjunto das mudanças reais")
    summary: str = Field(description="resumo do que mudou, em 2 a 4 frases")
    prompt_answer: str = Field(description="resposta direta ao pedido da pessoa")


class PairingItem(BaseModel):
    before_image: int = Field(description="número da imagem do antes")
    after_image: int = Field(description="número da imagem do depois")
    subject: str = Field(description="o que o par mostra, até 8 palavras")
    reason: str = Field(description="por que formam par e como se definiu a ordem, em uma frase")
    basis: Literal["caption", "visual", "sequence"]
    confidence: Level


class UnpairedItem(BaseModel):
    image: int
    reason: str


class PairingOut(BaseModel):
    pairs: list[PairingItem]
    unpaired: list[UnpairedItem]


class KeyPointOut(BaseModel):
    text: str
    pairs: list[int] = Field(description="números dos pares que sustentam o ponto")
    relevance: Level


class SynthesisOut(BaseModel):
    headline: str
    prompt_answer: str
    key_points: list[KeyPointOut]
    attention: list[str]
