"""Modelos do domínio: o que fica gravado e o que a API devolve."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from .llm_schemas import ChangeKind, ChangeLevel, Level, YesNo, YesPartialNo

Moment = Literal["before", "after"]
PairingMode = Literal["auto", "sequence", "manual"]
RunStatus = Literal["running", "done", "error", "canceled"]


class ImageItem(BaseModel):
    """Imagem de uma comparação, já normalizada (orientação aplicada, JPEG)."""

    id: str
    file: str = Field(description="arquivo em images/")
    name: str = Field(description="nome para a tela: arquivo enviado ou 'página N' do PDF")
    source: Literal["upload", "pdf_image", "pdf_page"]
    pdf: str | None = Field(None, description="PDF de origem (arquivo em original/)")
    page: int | None = None
    caption: str = Field("", description="texto ao lado da imagem no PDF")
    hint: Moment | None = Field(None, description="momento sugerido pela legenda ou pelo nome do arquivo")
    width: int
    height: int
    size_bytes: int
    taken_at: datetime | None = Field(None, description="data da foto, pelo EXIF")


class Comparison(BaseModel):
    """Conjunto de imagens enviado; cada pedido (prompt) sobre ele é uma análise (`Run`)."""

    id: str
    title: str
    created_at: datetime
    images: list[ImageItem]
    pdfs: list[str] = []


class PairSpec(BaseModel):
    before: str
    after: str
    subject: str = ""
    reason: str = ""
    basis: Literal["caption", "visual", "sequence", "manual"] = "manual"
    confidence: Level | None = None


class Unpaired(BaseModel):
    image: str
    reason: str = ""


class Box(BaseModel):
    """Região da imagem, em frações (0 a 1) da largura e da altura."""

    x: float
    y: float
    w: float
    h: float


class Change(BaseModel):
    n: int
    title: str
    kind: ChangeKind
    description: str
    before_state: str
    after_state: str
    relevance: Level
    confidence: Level
    before_box: Box | None = None
    after_box: Box | None = None


class PairAnalysis(BaseModel):
    """O que o modelo viu num par."""

    same_scene: YesPartialNo
    same_scene_reason: str
    order_plausible: YesNo
    order_reason: str
    before_description: str
    after_description: str
    change_level: ChangeLevel
    summary: str
    prompt_answer: str
    changes: list[Change]
    unchanged: list[str]
    capture_differences: list[str]
    limitations: list[str]


class PixelDiff(BaseModel):
    """Medida sem modelo: encaixe das duas fotos e quanto da área mudou."""

    method: Literal["same_file", "same_frame", "homography", "none"]
    aligned: bool
    changed_pct: float | None = Field(None, description="% da área comum com diferença; None sem alinhamento")
    overlap_pct: float | None = Field(None, description="% do antes que o depois cobre")
    hash_distance: int = Field(description="0 = praticamente a mesma foto; 128 = máximo")
    width: int
    height: int
    before_file: str
    after_file: str = Field(description="depois encaixado no quadro do antes")
    heatmap_file: str | None = None
    after_to_before: list[float] | None = Field(
        None, description="matriz 3x3, por linhas, que leva um ponto do depois ao quadro do antes (frações); None sem encaixe"
    )


class PairResult(BaseModel):
    n: int
    spec: PairSpec
    status: Literal["queued", "running", "done", "error"] = "queued"
    error: str | None = None
    diff: PixelDiff | None = None
    analysis: PairAnalysis | None = None


class KeyPoint(BaseModel):
    text: str
    pairs: list[int]
    relevance: Level


class Synthesis(BaseModel):
    headline: str
    prompt_answer: str
    key_points: list[KeyPoint]
    attention: list[str]


class LlmCall(BaseModel):
    task: str
    label: str = ""
    model: str
    resolved_model: str
    start: datetime
    duration_s: float
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0
    from_cache: bool = False
    cost_usd: float = 0
    priced: bool = Field(True, description="False: modelo fora da tabela de preços, custo desconhecido")
    response: dict[str, Any] = {}


Stage = Literal["pairing", "alignment", "comparison", "synthesis"]


class Run(BaseModel):
    """Uma análise: o pedido, os pares e o resultado."""

    id: str
    comparison_id: str
    created_at: datetime
    status: RunStatus = "running"
    stage: Stage | None = None
    completed_stages: list[Stage] = []
    stage_durations_s: dict[str, float] = {}
    error: str | None = None
    warnings: list[str] = []
    mode: Literal["api", "simulated"]
    prompt: str
    pairing: PairingMode
    main_model: str
    fast_model: str
    effort: str = ""
    prompts_version: str
    pairs: list[PairResult] = []
    unpaired: list[Unpaired] = []
    synthesis: Synthesis | None = None
    calls: list[LlmCall] = []
    cost_usd: float = 0
    cost_brl: float = 0
    duration_s: float = 0


class RunSummary(BaseModel):
    id: str
    created_at: datetime
    status: RunStatus
    mode: str
    prompt: str
    main_model: str
    n_pairs: int
    n_changes: int
    change_level: ChangeLevel | None = Field(None, description="o maior nível entre os pares")
    headline: str = ""
    cost_brl: float
    duration_s: float


class ComparisonSummary(BaseModel):
    id: str
    title: str
    created_at: datetime
    n_images: int
    has_pdf: bool
    thumbs: list[str] = Field(description="até duas imagens para a lista")
    n_runs: int
    last: RunSummary | None = None


class ComparisonDetail(Comparison):
    runs: list[RunSummary] = []
