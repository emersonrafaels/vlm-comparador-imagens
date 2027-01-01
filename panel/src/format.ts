import type { Box, Change, ChangeKind, ChangeLevel, ImageItem, Level, Moment, PairingMode, PairSpec, PixelDiff, Service, Stage } from "./api";

export const brl = (v: number | null | undefined) =>
  (v ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const brl4 = (v: number | null | undefined) =>
  (v ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: 4 });
export const pct = (v: number | null | undefined, decimals = 0) => (v === null || v === undefined ? "—" : `${(100 * v).toFixed(decimals).replace(".", ",")}%`);
export const secs = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`);
/** Duração para a tela: "42 s", "3 min 05 s", "1 h 12 min". */
export const duration = (v: number) => {
  const s = Math.round(v), two = (n: number) => String(n).padStart(2, "0");
  return v > 0 && v < 1 ? "<1 s" : s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${two(s % 60)} s` : `${Math.floor(s / 3600)} h ${two(Math.floor((s % 3600) / 60))} min`;
};
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;
export const when = (s: string) => new Date(s).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
export const modelName = (id: string) => id.split(":").slice(1).join(":") || id;

// ------------------------------------------------------------------ grupos: do antes ao depois
export const specImages = (s: PairSpec): string[] => [s.before, ...(s.during ?? []), s.after];
export const toSpec = (ids: string[]): PairSpec => ({ before: ids[0], during: ids.slice(1, -1), after: ids[ids.length - 1] });
/** Nome de cada foto de um grupo de `n`: Antes, Durante (numerado quando há mais de um) e Depois. */
export const stageLabels = (n: number): string[] =>
  Array.from({ length: n }, (_, i) => (i === 0 ? "Antes" : i === n - 1 ? "Depois" : n === 3 ? "Durante" : `Durante ${i}`));
/** Região e estado de uma mudança na foto `i` de um grupo de `n`. */
export const boxAt = (c: Change, i: number, n: number): Box | null => (i === 0 ? c.before_box : i === n - 1 ? c.after_box : c.during?.[i - 1]?.box ?? null);
export const stateAt = (c: Change, i: number, n: number): string => (i === 0 ? c.before_state : i === n - 1 ? c.after_state : c.during?.[i - 1]?.state ?? "");
export const MOMENT: Record<Moment, string> = { before: "antes", during: "durante", after: "depois" };

export const STAGES: { id: Stage; label: string }[] = [
  { id: "pairing", label: "Grupos" },
  { id: "alignment", label: "Alinhamento" },
  { id: "comparison", label: "Comparação" },
  { id: "synthesis", label: "Síntese" },
];

/** Tipos de mudança: cor em hexadecimal porque também vai para o relatório e para o canvas (contraste ≥ 4,5:1 no branco). */
export const KIND: Record<ChangeKind, { label: string; color: string; soft: string; help: string }> = {
  added: { label: "Acrescentado", color: "#23784f", soft: "#e3f2ea", help: "Existe no depois e não existia no antes." },
  removed: { label: "Retirado", color: "#b42a1f", soft: "#fbe6e5", help: "Existia no antes e não aparece no depois." },
  modified: { label: "Alterado", color: "#2450b8", soft: "#e3eafa", help: "O mesmo item, com cor, texto, posição de peça ou modelo diferente." },
  moved: { label: "Mudou de lugar", color: "#5b3a9e", soft: "#ece6f6", help: "O mesmo item, em outra posição." },
  repaired: { label: "Reparado", color: "#0f6f7c", soft: "#ddf1f3", help: "Um dano do antes foi corrigido ou o acabamento foi feito." },
  damaged: { label: "Danificado", color: "#a34a00", soft: "#fdeadb", help: "Um dano que não existia no antes." },
};

export const LEVEL: Record<ChangeLevel, { label: string; color: string; soft: string; mark: string }> = {
  none: { label: "Sem mudança", color: "#5e6b7e", soft: "#eef2f6", mark: "#9aa6b6" },
  minor: { label: "Pouca mudança", color: "#2d5f8b", soft: "#e3eefa", mark: "#86b6ea" },
  moderate: { label: "Mudança moderada", color: "#2450b8", soft: "#dde7fb", mark: "#2a78d6" },
  major: { label: "Grande mudança", color: "#173a8a", soft: "#cfdcf8", mark: "#173a8a" },
};
export const LEVELS: ChangeLevel[] = ["major", "moderate", "minor", "none"];

/** Parecer sobre o serviço que as fotos documentam. */
export const SERVICE: Record<Service, { label: string; color: string; soft: string; mark: string }> = {
  executed: { label: "Executado", color: "#23784f", soft: "#e3f2ea", mark: "#2f9a66" },
  partial: { label: "Parcial", color: "#8a5a00", soft: "#fdf1dc", mark: "#e0a02b" },
  not_executed: { label: "Não executado", color: "#b42a1f", soft: "#fbe6e5", mark: "#d4483c" },
  undetermined: { label: "Não dá para confirmar", color: "#4d5a6d", soft: "#e6ebf1", mark: "#8593a6" },
  not_applicable: { label: "Não se aplica", color: "#5e6b7e", soft: "#eef2f6", mark: "#c3ccd8" },
};
export const SERVICES: Service[] = ["executed", "partial", "not_executed", "undetermined", "not_applicable"];

export const EFFORT: Record<string, string> = { "": "Padrão do modelo", low: "Baixo", medium: "Médio", high: "Alto", xhigh: "Muito alto", max: "Máximo" };

export const PAIRING: Record<PairingMode, string> = {
  auto: "automática",
  sequence: "em sequência",
  manual: "escolhida por você",
};

/** Frases de um texto; pedaços curtos demais (abreviações) ficam com a frase anterior. */
function sentences(text: string): string[] {
  const parts = text.split(/\n+/).flatMap((line) => {
    const clean = line.replace(/^\s*[-•*]\s+/, "").trim();
    return "Segmenter" in Intl ? [...new Intl.Segmenter("pt-BR", { granularity: "sentence" }).segment(clean)].map((x) => x.segment.trim()) : clean.split(/(?<=[.!?])\s+(?=\p{Lu})/u);
  }).filter(Boolean);
  return parts.reduce<string[]>((out, s) => {
    if (out.length && (s.length < 15 || out[out.length - 1].length < 15)) out[out.length - 1] += ` ${s}`;
    else out.push(s);
    return out;
  }, []);
}

const LONG = 280;
/** Resposta para a tela: uma abertura curta e o resto em tópicos. Texto corrido e longo (análises antigas, modelo que não
 *  obedeceu ao formato) é dividido em frases. */
export function answerParts(text: string, points: string[] = []): { lead: string; points: string[] } {
  if (text.length <= LONG) return { lead: text, points };
  const [lead, ...rest] = sentences(text);
  return { lead, points: [...rest, ...points] };
}

export const RELEVANCE: Record<Level, { label: string; color: string }> = {
  high: { label: "Alta", color: "#b42a1f" },
  medium: { label: "Média", color: "#a66d07" },
  low: { label: "Baixa", color: "#5e6b7e" },
};
export const CONFIDENCE: Record<Level, string> = { high: "alta", medium: "média", low: "baixa" };

export const BASIS: Record<string, string> = {
  caption: "pela legenda ou pelo nome",
  visual: "pelo conteúdo das imagens",
  sequence: "pela ordem das imagens",
  manual: "escolhido por você",
};

export const TASK_LABELS: Record<string, string> = {
  pairing: "Formação dos grupos",
  compare: "Comparação de um grupo",
  synthesis: "Síntese dos grupos",
};

export const METHOD: Record<PixelDiff["method"], string> = {
  same_file: "As duas imagens são o mesmo arquivo.",
  same_frame: "As duas imagens já têm o mesmo enquadramento.",
  homography: "A segunda foto foi ajustada ao enquadramento da primeira por pontos em comum.",
  none: "Não há pontos em comum suficientes para encaixar as duas imagens.",
};

/** Nome curto para a tela: a legenda do PDF, quando há, ou o nome. */
export const imageTitle = (i: ImageItem) => i.caption || i.name;

/** Região do depois no quadro do antes (menor retângulo que contém os quatro cantos); null sem encaixe. */
export function toBeforeFrame(b: Box | null, m: number[] | null): Box | null {
  if (!b || !m) return null;
  const pts = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]].map(([x, y]) => {
    const k = m[6] * x + m[7] * y + m[8];
    return [(m[0] * x + m[1] * y + m[2]) / k, (m[3] * x + m[4] * y + m[5]) / k];
  });
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const xs = pts.map((p) => clamp(p[0])), ys = pts.map((p) => clamp(p[1]));
  const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y;
  return w > 0.002 && h > 0.002 ? { x, y, w, h } : null;
}

export const PROVIDER_LABEL: Record<string, string> = { anthropic: "Anthropic", openai: "OpenAI", google: "Google", iara: "IARA" };
export const providerLabel = (v: string) => PROVIDER_LABEL[v] ?? v;
export const ENV_NAME: Record<string, string> = { development: "Desenvolvimento", staging: "Homologação", production: "Produção" };

export const GLOSSARY: Record<string, { term: string; text: string }> = {
  pair: { term: "Grupo", text: "As fotos do mesmo lugar ou objeto, em ordem: o antes, o depois e, se houver, uma ou mais do durante. São comparadas juntas. Um PDF pode ter vários grupos, de tamanhos diferentes." },
  pairing: { term: "Formação dos grupos", text: "Como as imagens são separadas em antes, durante e depois: pelo modelo (legendas e conteúdo), pela sequência (de duas em duas, de três em três…) ou à mão." },
  steps: { term: "Etapa a etapa", text: "Com três ou mais fotos, o que aconteceu entre cada uma e a seguinte." },
  alignment: { term: "Alinhamento", text: "Ajuste de uma foto ao enquadramento da outra, por pontos em comum. Num grupo, é feito do antes ao depois e em cada etapa. Roda no servidor, sem modelo, e permite usar a cortina, a sobreposição e o mapa de diferenças." },
  heatmap: { term: "Mapa de diferenças", text: "Pinta os pontos em que a cor mudou, de amarelo (pouco) a vermelho (muito). Mede pixels, sem entender a cena: sombra, reflexo e pessoas também aparecem." },
  changed: { term: "Área com diferença", text: "Percentual da área comum às duas imagens em que os pixels mudaram, já descontada a diferença geral de luz. Só existe quando há alinhamento." },
  level: { term: "Tamanho da mudança", text: "Avaliação do modelo sobre o conjunto das mudanças reais do grupo: sem mudança, pouca, moderada ou grande." },
  service: { term: "Serviço executado?", text: "Parecer sobre o serviço que as fotos documentam. O modelo dá um para cada grupo; o do conjunto é calculado: executado só se todos os grupos estão executados, parcial se há pendência ou grupos divergentes. Não aparece quando as imagens não são de um serviço." },
  batch: { term: "Backtest", text: "Vários PDFs e fotos analisados com o mesmo pedido. Cada PDF vira um relatório, e as fotos de uma mesma pasta também. Cada relatório abre como qualquer comparação, e o conjunto sai numa base em Excel." },
  round: { term: "Rodada", text: "Uma execução do backtest. Os mesmos relatórios podem rodar de novo com outro pedido ou outro modelo, sem novo envio, e duas rodadas podem ser comparadas lado a lado." },
  review: { term: "Conferir", text: "O relatório tem algo que pede o olhar de uma pessoa: não deu para confirmar, um grupo falhou, as fotos podem não ser do mesmo lugar ou a confiança é baixa." },
  relevance: { term: "Relevância", text: "Quanto a mudança importa para o pedido que você escreveu." },
  confidence: { term: "Confiança", text: "Quanto o modelo está certo de que a mudança é real, e não efeito de ângulo, luz ou foco." },
  capture: { term: "Diferença de captura", text: "O que mudou só na foto (ângulo, luz, zoom, foco), e não na cena. Fica separado das mudanças." },
  synthesis: { term: "Síntese", text: "Conclusão do conjunto quando há mais de um grupo, com os pontos principais e os grupos em que cada um aparece." },
  curtain: { term: "Cortina", text: "Duas fotos uma sobre a outra, com uma divisória que você arrasta para revelar uma ou outra." },
  main: { term: "Modelo principal", text: "Compara as imagens de cada grupo. É o que mais pesa na qualidade e no custo." },
  fast: { term: "Modelo rápido", text: "Forma os grupos e escreve a síntese. Um modelo mais barato costuma bastar." },
  tokens: { term: "Tokens", text: "Unidade de cobrança dos modelos. Imagens também viram tokens, conforme o tamanho." },
  cache: { term: "Cache", text: "Um pedido idêntico a outro já feito devolve a resposta gravada, sem custo. “Analisar de novo” com o mesmo pedido ignora o cache e chama o modelo outra vez." },
  simulated: { term: "Modo simulado", text: "Demonstração sem modelo: as regiões vêm de uma diferença de pixels simples e os textos são fixos. Não serve para avaliar qualidade." },
};
