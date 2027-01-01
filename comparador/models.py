"""Modelos do domínio: o que fica gravado e o que a API devolve."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from .llm_schemas import ChangeKind, ChangeLevel, Level, ServiceVerdict, YesNo, YesPartialNo

Moment = Literal["before", "during", "after"]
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
    section: str = Field("", description="título da seção do PDF em que a imagem está, ex.: 'Durante a pintura'")
    hint: Moment | None = Field(None, description="momento sugerido pela seção, pela legenda ou pelo nome do arquivo")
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
    batch_id: str | None = Field(None, description="primeira rodada do backtest de que veio; fica fora da lista de comparações")


class PairSpec(BaseModel):
    """Um grupo: duas ou mais fotos do mesmo lugar, do antes ao depois. Sem `during`, é um par simples."""

    before: str
    during: list[str] = Field(default=[], description="fotos entre o antes e o depois, na ordem")
    after: str
    subject: str = ""
    reason: str = ""
    basis: Literal["caption", "visual", "sequence", "manual"] = "manual"
    confidence: Level | None = None

    @property
    def images(self) -> list[str]:
        return [self.before, *self.during, self.after]


class Unpaired(BaseModel):
    image: str
    reason: str = ""


class Box(BaseModel):
    """Região da imagem, em frações (0 a 1) da largura e da altura."""

    x: float
    y: float
    w: float
    h: float


class DuringState(BaseModel):
    """Como o item de uma mudança aparece numa foto do durante."""

    state: str = ""
    box: Box | None = None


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
    during: list[DuringState] = Field(default=[], description="um por foto do durante, na ordem")
    first_image: int | None = Field(None, description="posição no grupo (1 = antes) da foto em que a mudança aparece primeiro")


class PairAnalysis(BaseModel):
    """O que o modelo viu num grupo."""

    same_scene: YesPartialNo
    same_scene_reason: str
    order_plausible: YesNo
    order_reason: str
    before_description: str
    after_description: str
    change_level: ChangeLevel
    summary: str
    prompt_answer: str
    answer_points: list[str] = Field(default=[], description="a resposta em tópicos; vazia em análises antigas")
    service: ServiceVerdict = Field("not_applicable", description="o serviço que as fotos documentam foi executado?")
    service_reason: str = ""
    pending: list[str] = []
    changes: list[Change]
    unchanged: list[str]
    capture_differences: list[str]
    limitations: list[str]
    during_descriptions: list[str] = Field(default=[], description="uma por foto do durante")
    steps: list[str] = Field(default=[], description="o que aconteceu entre cada foto e a seguinte; vazia com duas fotos")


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
    diff: PixelDiff | None = Field(None, description="do antes ao depois")
    step_diffs: list[PixelDiff | None] = Field(default=[], description="de cada foto à seguinte; vazia com duas fotos")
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


def overall_service(pairs: list[PairResult]) -> ServiceVerdict:
    """Parecer do conjunto a partir do parecer de cada grupo. É conta, não opinião do modelo: a base não se contradiz."""
    seen = {p.analysis.service if p.analysis else "undetermined" for p in pairs} - {"not_applicable"}
    if not seen:
        return "not_applicable"
    if "partial" in seen or {"executed", "not_executed"} <= seen:
        return "partial"
    return seen.pop() if len(seen) == 1 else "undetermined"


class Run(BaseModel):
    """Uma análise: o pedido, os grupos (`pairs`) e o resultado."""

    id: str
    comparison_id: str
    batch_id: str | None = Field(None, description="rodada do backtest a que pertence; vazio numa análise avulsa")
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
    group_size: int = Field(2, description="fotos por grupo, com pairing = sequence")
    main_model: str
    fast_model: str
    effort: str = ""
    prompts_version: str
    pairs: list[PairResult] = []
    unpaired: list[Unpaired] = []
    synthesis: Synthesis | None = None
    service: ServiceVerdict = Field("not_applicable", description="parecer do conjunto (ver overall_service)")
    calls: list[LlmCall] = []
    cost_usd: float = 0
    cost_brl: float = 0
    duration_s: float = 0


class GroupResult(BaseModel):
    """Um grupo na linha de um relatório do backtest."""

    n: int
    subject: str
    thumbs: list[str] = Field(description="arquivos das fotos, do antes ao depois")
    service: ServiceVerdict
    service_reason: str = ""
    pending: list[str] = []
    change_level: ChangeLevel | None = None
    n_changes: int = 0
    error: str | None = None


class ItemResult(BaseModel):
    """O que um relatório do backtest mostra na tela e na planilha."""

    service: ServiceVerdict
    headline: str
    reasons: list[str] = Field(description="motivo do parecer, por grupo")
    pending: list[str]
    attention: list[str]
    review: list[str] = Field(description="por que uma pessoa precisa conferir; vazia se não precisa")
    n_changes: int
    change_level: ChangeLevel | None
    groups: list[GroupResult]

    @property
    def failed_groups(self) -> int:
        return sum(bool(g.error) for g in self.groups)


ItemStatus = Literal["queued", "running", "done", "error"]
ItemStage = Literal["reading"] | Stage
BatchStatus = Literal["receiving", "running", "stopping", "done", "canceled", "interrupted"]


class BatchItem(BaseModel):
    """Um relatório do backtest: um PDF ou as fotos de uma pasta. O arquivo que não deu para ler também tem uma linha."""

    id: str
    file: str = Field(description="nome do PDF ou da pasta das fotos")
    photos: list[str] = Field(default=[], description="nomes das fotos, na ordem de chegada; vazia se é um PDF")
    folder: str = Field("", description="subpasta de origem, só para a tela e a planilha")
    size_bytes: int
    status: ItemStatus = "queued"
    stage: ItemStage | None = Field(None, description="etapa em que está, enquanto é analisado")
    refused: bool = Field(False, description="arquivo não aceito ou acima do limite: não há o que repetir")
    error: str | None = None
    comparison_id: str | None = None
    run_id: str | None = None
    n_images: int = 0
    n_unpaired: int = 0
    cost_brl: float = 0
    duration_s: float = 0
    finished_at: datetime | None = None
    result: ItemResult | None = None


class Batch(BaseModel):
    """Uma rodada de um backtest: vários PDFs e conjuntos de fotos com o mesmo pedido; cada um vira uma comparação.

    As rodadas seguintes usam as comparações da primeira, com outro pedido ou outro modelo.
    """

    id: str
    title: str
    group: str = Field("", description="id da primeira rodada; vazio se é ela mesma")
    round: int = 1
    created_at: datetime
    started_at: datetime | None = Field(None, description="início da execução atual (ou da última)")
    finished_at: datetime | None = None
    status: BatchStatus = "receiving"
    mode: Literal["api", "simulated"]
    prompt: str
    main_model: str
    fast_model: str
    effort: str = ""
    refresh: bool = Field(False, description="chama o modelo mesmo quando há resposta guardada")
    prompts_version: str = ""
    attempt: int = Field(0, description="quantas vezes começou ou continuou")
    elapsed_s: float = Field(0, description="tempo das execuções já encerradas, sem as pausas")
    items: list[BatchItem] = []

    @property
    def root(self) -> str:
        return self.group or self.id


CallStatus = Literal["queued", "running", "done", "error", "canceled"]


class CallTrace(BaseModel):
    """Uma chamada ao modelo no acompanhamento da rodada, da fila ao fim."""

    id: str
    item_id: str = ""
    attempt: int = 1
    task: str
    label: str
    status: CallStatus = "queued"
    queued_at: datetime
    started_at: datetime | None = None
    ended_at: datetime | None = None
    model: str = ""
    input_tokens: int = 0
    output_tokens: int = 0
    from_cache: bool = False
    cost_usd: float = 0
    error: str | None = None


class LogLine(BaseModel):
    time: datetime
    level: Literal["info", "warning", "error"] = "info"
    item_id: str = ""
    text: str


class CallTotals(BaseModel):
    """Contagem das chamadas da rodada; as que não chegaram a ser feitas ficam de fora."""

    expected: int = 0
    done: int = 0
    running: int = 0
    queued: int = 0
    errors: int = 0
    from_cache: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    cost_brl: float = 0


class BatchProgress(BaseModel):
    """Acompanhamento de uma rodada. Os horários são do servidor: a tela usa `now`, e não o relógio do navegador."""

    now: datetime
    attempt: int
    started_at: datetime | None
    elapsed_s: float
    eta_s: float | None = Field(None, description="previsão do que falta; vazia enquanto poucos relatórios terminaram")
    totals: CallTotals
    calls: list[CallTrace] = Field(description="da execução atual: as abertas e as últimas encerradas, ou todas")
    n_calls: int = Field(description="chamadas da execução atual, inclusive as que não vieram em `calls`")
    log: list[LogLine]


class BatchSummary(BaseModel):
    id: str
    title: str
    group: str = Field(description="id da primeira rodada")
    round: int
    main_model: str
    created_at: datetime
    status: BatchStatus
    mode: str
    n_items: int
    n_done: int
    n_errors: int
    services: dict[str, int] = Field(description="quantos relatórios prontos em cada parecer")
    cost_brl: float


class RunSummary(BaseModel):
    id: str
    created_at: datetime
    status: RunStatus
    mode: str
    prompt: str
    main_model: str
    n_pairs: int
    n_changes: int
    change_level: ChangeLevel | None = Field(None, description="o maior nível entre os grupos")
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
    caption_groups: list[list[str]] = Field(default=[], description="grupos que as legendas definem; vazia se não bastam")
