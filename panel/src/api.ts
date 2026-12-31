/** Contrato com o servidor (comparador/api.py e comparador/models.py). */
export type Level = "high" | "medium" | "low";
export type YesNo = "yes" | "no" | "undetermined";
export type ChangeKind = "added" | "removed" | "modified" | "moved" | "repaired" | "damaged";
export type ChangeLevel = "none" | "minor" | "moderate" | "major";
export type PairingMode = "auto" | "sequence" | "manual";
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
  hint: "before" | "after" | null;
  width: number;
  height: number;
  size_bytes: number;
  taken_at: string | null;
}

export interface PairSpec {
  before: string;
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
  changes: Change[];
  unchanged: string[];
  capture_differences: string[];
  limitations: string[];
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
  diff: PixelDiff | null;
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
  main_model: string;
  fast_model: string;
  effort: string;
  prompts_version: string;
  pairs: PairResult[];
  unpaired: { image: string; reason: string }[];
  synthesis: Synthesis | null;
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
  runs: RunSummary[];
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
  mode: "api" | "simulated";
  api_available: boolean;
  main_model: string;
  fast_model: string;
  effort: string;
  notice: string;
  prompts_version: string;
  usd_brl_rate: number;
  limits: { max_images: number; max_pairs: number; max_file_mb: number; max_pdf_pages: number };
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
  main_model?: string;
  fast_model?: string;
  refresh?: boolean;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (!r.ok) {
    const body = (await r.json().catch(() => null)) as { detail?: unknown } | null;
    throw new Error(typeof body?.detail === "string" ? body.detail : `O servidor respondeu ${r.status}.`);
  }
  return (r.status === 204 || r.status === 202 ? undefined : await r.json()) as T;
}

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
  metrics: () => request<Metrics>("/api/metrics"),
};
