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
ServiceVerdict = Literal["executed", "partial", "not_executed", "undetermined", "not_applicable"]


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
    service_reason: str = Field(description="o que nas imagens sustenta o parecer, em uma frase; vazio se not_applicable")
    service: ServiceVerdict = Field(
        description="o serviço que as imagens documentam foi executado? executed = concluído; partial = feito em parte, ou com "
        "pendência; not_executed = o depois está como o antes; undetermined = as imagens não bastam para dizer; "
        "not_applicable = não se trata de um serviço (ex.: versões de um documento)"
    )
    pending: list[str] = Field(description="o que falta ou ficou mal-acabado, um item por pendência; vazia se nada")
    prompt_answer: str = Field(description="resposta direta ao pedido da pessoa, em 1 ou 2 frases curtas")
    answer_points: list[str] = Field(
        description="o que sustenta e detalha a resposta, em tópicos: uma ideia por item, até 20 palavras cada, de 2 a 6 "
        "itens, do mais para o menos importante, sem repetir prompt_answer"
    )


class DuringOut(BaseModel):
    image: int = Field(description="número da imagem do DURANTE")
    state: str = Field(description="como o item está nesta imagem, em poucas palavras")
    box: BoxPx | None = Field(description="região nesta imagem; null se não dá para localizar")


class SequenceChangeOut(ChangeOut):
    during: list[DuringOut] = Field(description="uma entrada por imagem do DURANTE, na ordem")
    first_image: int = Field(description="número da primeira imagem em que a mudança já aparece, mesmo incompleta (2 ou mais)")


class DuringDescriptionOut(BaseModel):
    image: int
    description: str = Field(description="o que a imagem mostra, em 1 a 3 frases")


class StepOut(BaseModel):
    from_image: int
    to_image: int = Field(description="a imagem seguinte")
    summary: str = Field(description="o que aconteceu nesta etapa, em 1 a 3 frases; diga se nada mudou")


class SequenceOut(PairOut):
    """Grupo com três ou mais imagens: o mesmo de um par, mais o que cada foto do meio mostra."""

    changes: list[SequenceChangeOut] = Field(
        description="mudanças reais do conjunto, inclusive as que só aparecem no durante; da mais para a menos importante"
    )
    during_descriptions: list[DuringDescriptionOut] = Field(description="uma por imagem do DURANTE")
    steps: list[StepOut] = Field(description="uma por etapa: imagem 1 para 2, 2 para 3 e assim por diante")


class GroupItem(BaseModel):
    images: list[int] = Field(description="números das imagens, da mais antiga (antes) para a mais recente (depois); 2 ou mais")
    subject: str = Field(description="o que o grupo mostra, até 8 palavras")
    reason: str = Field(description="por que formam um grupo e como se definiu a ordem, em uma frase")
    basis: Literal["caption", "visual", "sequence"]
    confidence: Level


class UnpairedItem(BaseModel):
    image: int
    reason: str


class PairingOut(BaseModel):
    groups: list[GroupItem]
    unpaired: list[UnpairedItem]


class KeyPointOut(BaseModel):
    text: str = Field(description="uma ideia só, até 25 palavras")
    pairs: list[int] = Field(description="números dos grupos que sustentam o ponto")
    relevance: Level


class SynthesisOut(BaseModel):
    headline: str
    prompt_answer: str = Field(description="resposta direta ao pedido, em 1 ou 2 frases curtas")
    key_points: list[KeyPointOut]
    attention: list[str]
