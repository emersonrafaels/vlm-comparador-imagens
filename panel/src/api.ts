/** Contrato com o servidor (comparador/api.py e comparador/models.py). */
export type Level = "high" | "medium" | "low";
export type YesNo = "yes" | "no" | "undetermined";
export type ChangeKind = "added" | "removed" | "modified" | "moved" | "repaired" | "damaged";
export type ChangeLevel = "none" | "minor" | "moderate" | "major";
/** O serviço que as fotos documentam foi executado? */
export type Service = "executed" | "partial" | "not_executed" | "undetermined" | "not_applicable";
export type PairingMode = "auto" | "sequence" | "manual";
export type Moment = "before" | "during" | "after";
export type RunStatus = "running" | "done" | "error" | "canceled";
export type Stage = "pairing" | "alignment" | "comparison" | "synthesis";

export interface ImageItem {
  id: string;
  file: string;
  name: string;
  source: "upload" | "pdf_image" | "pdf_page";
  pdf: string | null;
  page: number | null;
  caption: string;
  /** título da seção do PDF, ex.: "Durante a pintura"; vazio em imagens antigas */
  section?: string;
  hint: Moment | null;
  width: number;
  height: number;
  size_bytes: number;
  taken_at: string | null;
}

/** Um grupo: duas ou mais fotos do mesmo lugar. Análises antigas não têm `during`. */
export interface PairSpec {
  before: string;
  during?: string[];
  after: string;
  subject?: string;
  reason?: string;
  basis?: "caption" | "visual" | "sequence" | "manual";
  confidence?: Level | null;
}

/** Região em frações (0 a 1) da largura e da altura da imagem. */
export interface Box { x: number; y: number; w: number; h: number }

export interface Change {
  n: number;
  title: string;
  kind: ChangeKind;
  description: string;
  before_state: string;
  after_state: string;
  relevance: Level;
  confidence: Level;
  before_box: Box | null;
  after_box: Box | null;
  /** como o item aparece em cada foto do durante, na ordem */
  during?: { state: string; box: Box | null }[];
  /** posição (1 = antes) da foto em que a mudança aparece primeiro */
  first_image?: number | null;
}

export interface PairAnalysis {
  same_scene: YesNo | "partial";
  same_scene_reason: string;
  order_plausible: YesNo;
  order_reason: string;
  before_description: string;
  after_description: string;
  change_level: ChangeLevel;
  summary: string;
  prompt_answer: string;
  /** a resposta em tópicos; ausente em análises antigas, como os três campos seguintes */
  answer_points?: string[];
  service?: Service;
  service_reason?: string;
  pending?: string[];
  changes: Change[];
  unchanged: string[];
  capture_differences: string[];
  limitations: string[];
  during_descriptions?: string[];
  /** o que aconteceu entre cada foto e a seguinte; vazia com duas fotos */
  steps?: string[];
}

export interface PixelDiff {
  method: "same_file" | "same_frame" | "homography" | "none";
  aligned: boolean;
  changed_pct: number | null;
  overlap_pct: number | null;
  hash_distance: number;
  width: number;
  height: number;
  before_file: string;
  after_file: string;
  heatmap_file: string | null;
  /** matriz 3x3 (por linhas) que leva um ponto do depois ao quadro do antes, em frações */
  after_to_before: number[] | null;
}

export interface PairResult {
  n: number;
  spec: Required<PairSpec>;
  status: "queued" | "running" | "done" | "error";
  error: string | null;
  /** do antes ao depois */
  diff: PixelDiff | null;
  /** de cada foto à seguinte; vazia com duas fotos */
  step_diffs?: (PixelDiff | null)[];
  analysis: PairAnalysis | null;
}

export interface Synthesis {
  headline: string;
  prompt_answer: string;
  key_points: { text: string; pairs: number[]; relevance: Level }[];
  attention: string[];
}

export interface LlmCall {
  task: string;
  label: string;
  model: string;
  resolved_model: string;
  start: string;
  duration_s: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  from_cache: boolean;
  cost_usd: number;
  /** false: modelo fora da tabela de preços, custo desconhecido */
  priced: boolean;
  response: Record<string, unknown>;
}

export interface Run {
  id: string;
  comparison_id: string;
  created_at: string;
  status: RunStatus;
  stage: Stage | null;
  completed_stages: Stage[];
  stage_durations_s: Partial<Record<Stage, number>>;
  error: string | null;
  warnings: string[];
  mode: "api" | "simulated";
  prompt: string;
  pairing: PairingMode;
  group_size?: number;
  main_model: string;
  fast_model: string;
  effort: string;
  prompts_version: string;
  pairs: PairResult[];
  unpaired: { image: string; reason: string }[];
  synthesis: Synthesis | null;
  /** parecer do conjunto, calculado a partir dos grupos */
  service?: Service;
  calls: LlmCall[];
  cost_usd: number;
  cost_brl: number;
  duration_s: number;
}

export interface RunSummary {
  id: string;
  created_at: string;
  status: RunStatus;
  mode: "api" | "simulated";
  prompt: string;
  main_model: string;
  n_pairs: number;
  n_changes: number;
  change_level: ChangeLevel | null;
  headline: string;
  cost_brl: number;
  duration_s: number;
}

export interface ComparisonSummary {
  id: string;
  title: string;
  created_at: string;
  n_images: number;
  has_pdf: boolean;
  thumbs: string[];
  n_runs: number;
  last: RunSummary | null;
}

export interface ComparisonDetail {
  id: string;
  title: string;
  created_at: string;
  images: ImageItem[];
  pdfs: string[];
  /** lote de que veio */
  batch_id?: string | null;
  runs: RunSummary[];
  /** grupos que as legendas e as seções do PDF definem; vazia quando não bastam */
  caption_groups: string[][];
}

export interface Preset { id: string; label: string; prompt: string }

export interface ProviderChoice {
  id: string;
  label: string;
  main: string;
  fast: string;
  available: boolean;
  credentials: string[];
}

export interface ModelOption {
  id: string;
  provider: string;
  name: string;
  input_price: number | null;
  output_price: number | null;
  detail?: string;
  text_only?: boolean;
}

export interface AppSettings {
  environment: string;
  version: string;
  /** o servidor está com código antigo e precisa ser reiniciado; ausente num servidor anterior a este campo */
  outdated?: boolean;
  mode: "api" | "simulated";
  api_available: boolean;
  main_model: string;
  fast_model: string;
  effort: string;
  notice: string;
  prompts_version: string;
  usd_brl_rate: number;
  limits: { max_images: number; max_pairs: number; max_group_images: number; max_file_mb: number; max_pdf_pages: number; max_batch_files: number };
  presets: Preset[];
  provider_choices: ProviderChoice[];
  keyed_providers: string[];
  models: ModelOption[];
}

export interface TaskMetrics {
  task: string;
  model: string;
  calls: number;
  from_cache: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  priced: boolean;
  p50_s: number | null;
  max_s: number | null;
}

export interface Metrics {
  comparisons: number;
  runs: number;
  failed_runs: number;
  pairs: number;
  changes: number;
  levels: Record<ChangeLevel, number>;
  cost_usd: number;
  cost_brl: number;
  median_run_s: number | null;
  by_day: { day: string; n: number; cost_brl: number }[];
  tasks: TaskMetrics[];
  recent: (RunSummary & { comparison_id: string; title: string })[];
}

export interface RunRequest {
  prompt: string;
  pairing: PairingMode;
  pairs?: PairSpec[];
  /** fotos por grupo, com pairing = "sequence" */
  group_size?: number;
  main_model?: string;
  fast_model?: string;
  refresh?: boolean;
}

export interface GroupResult {
  n: number;
  subject: string;
  thumbs: string[];
  service: Service;
  service_reason: string;
  pending: string[];
  change_level: ChangeLevel | null;
  n_changes: number;
  error: string | null;
}

/** Um relatório do lote: um PDF ou as fotos de uma pasta. */
export interface BatchItem {
  id: string;
  file: string;
  /** nomes das fotos; vazia se é um PDF */
  photos: string[];
  folder: string;
  size_bytes: number;
  status: "queued" | "running" | "done" | "error";
  /** arquivo não aceito ou acima do limite: não há o que repetir */
  refused: boolean;
  error: string | null;
  comparison_id: string | null;
  run_id: string | null;
  n_images: number;
  n_unpaired: number;
  cost_brl: number;
  duration_s: number;
  finished_at: string | null;
  result: {
    service: Service;
    headline: string;
    reasons: string[];
    pending: string[];
    attention: string[];
    /** por que uma pessoa precisa conferir; vazia se não precisa */
    review: string[];
    n_changes: number;
    change_level: ChangeLevel | null;
    groups: GroupResult[];
  } | null;
}

export type BatchStatus = "receiving" | "running" | "stopping" | "done" | "canceled" | "interrupted";

export interface Batch {
  id: string;
  title: string;
  created_at: string;
  finished_at: string | null;
  status: BatchStatus;
  mode: "api" | "simulated";
  prompt: string;
  main_model: string;
  fast_model: string;
  effort: string;
  items: BatchItem[];
}

export interface BatchSummary {
  id: string;
  title: string;
  created_at: string;
  status: BatchStatus;
  mode: "api" | "simulated";
  n_items: number;
  n_done: number;
  n_errors: number;
  services: Partial<Record<Service, number>>;
  cost_brl: number;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (!r.ok) {
    const body = (await r.json().catch(() => null)) as { detail?: unknown } | null;
    throw new Error(typeof body?.detail === "string" ? body.detail : `O servidor respondeu ${r.status}.`);
  }
  return (r.status === 204 || r.status === 202 ? undefined : await r.json()) as T;
}

/** Lote vindo de um servidor de antes das fotos em lote, que não manda `photos`. */
const withPhotos = (b: Batch): Batch => ({ ...b, items: b.items.map((i) => ({ ...i, photos: i.photos ?? [] })) });

const batchUrl = (id: string) => `/api/batches/${encodeURIComponent(id)}`;
/** Endereço da base de resultado do lote, em Excel. */
export const resultsUrl = (id: string) => `${batchUrl(id)}/results.xlsx`;

const base = (id: string) => `/api/comparisons/${encodeURIComponent(id)}`;

/** Endereço de um arquivo da comparação: imagem, par alinhado ou original enviado. */
export const fileUrl = (id: string, kind: "images" | "pairs" | "original", name: string) => `${base(id)}/files/${kind}/${encodeURIComponent(name)}`;

export const api = {
  config: () => request<AppSettings>("/api/config"),
  comparisons: () => request<ComparisonSummary[]>("/api/comparisons"),
  comparison: (id: string) => request<ComparisonDetail>(base(id)),
  create: (files: File[], title = "") => {
    const form = new FormData();
    files.forEach((f) => form.append("files", f));
    form.append("title", title);
    return request<ComparisonDetail>("/api/comparisons", { method: "POST", body: form });
  },
  remove: (id: string) => request<void>(base(id), { method: "DELETE" }),
  start: (id: string, body: RunRequest) =>
    request<Run>(`${base(id)}/runs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  run: (id: string) => request<Run>(`/api/runs/${encodeURIComponent(id)}`),
  cancel: (id: string) => request<void>(`/api/runs/${encodeURIComponent(id)}/cancel`, { method: "POST" }),
  batches: () => request<BatchSummary[]>("/api/batches"),
  batch: (id: string) => request<Batch>(batchUrl(id)).then(withPhotos),
  createBatch: (body: { title: string; prompt: string; main_model: string; fast_model: string }) =>
    request<Batch>("/api/batches", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  addBatchFile: (id: string, file: File, path: string, signal?: AbortSignal) => {
    const form = new FormData();
    form.append("file", file);
    form.append("path", path);
    return request<BatchItem>(`${batchUrl(id)}/files`, { method: "POST", body: form, signal });
  },
  runBatch: (id: string, action: "start" | "retry" | "cancel") => request<Batch>(`${batchUrl(id)}/${action}`, { method: "POST" }).then(withPhotos),
  removeBatch: (id: string) => request<void>(batchUrl(id), { method: "DELETE" }),
  metrics: () => request<Metrics>("/api/metrics"),
};
