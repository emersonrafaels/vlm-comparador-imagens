import type { Box, ChangeKind, ChangeLevel, ImageItem, Level, PixelDiff, Stage } from "./api";

export const brl = (v: number | null | undefined) =>
  (v ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const brl4 = (v: number | null | undefined) =>
  (v ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: 4 });
export const pct = (v: number | null | undefined, decimals = 0) => (v === null || v === undefined ? "—" : `${(100 * v).toFixed(decimals).replace(".", ",")}%`);
export const secs = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`);
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;
export const when = (s: string) => new Date(s).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
export const modelName = (id: string) => id.split(":").slice(1).join(":") || id;

export const STAGES: { id: Stage; label: string }[] = [
  { id: "pairing", label: "Pares" },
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
  pairing: "Formação dos pares",
  compare: "Comparação de um par",
  synthesis: "Síntese dos pares",
};

export const METHOD: Record<PixelDiff["method"], string> = {
  same_file: "As duas imagens são o mesmo arquivo.",
  same_frame: "As duas imagens já têm o mesmo enquadramento.",
  homography: "O depois foi ajustado ao enquadramento do antes por pontos em comum.",
  none: "Não há pontos em comum suficientes para encaixar as duas imagens.",
};

/** De onde veio a imagem: "laudo.pdf · página 2" ou o tamanho do arquivo enviado. */
export const origin = (i: ImageItem) => (i.pdf ? `${i.pdf} · página ${i.page}` : `${i.width} × ${i.height}`);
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
  pair: { term: "Par", text: "Duas imagens comparadas entre si: uma do antes e uma do depois. Um PDF pode ter vários pares." },
  pairing: { term: "Formação dos pares", text: "Como as imagens são separadas em antes e depois: pelo modelo (legendas e conteúdo), pela sequência (1 e 2, 3 e 4…) ou à mão." },
  alignment: { term: "Alinhamento", text: "Ajuste do depois ao enquadramento do antes, por pontos em comum das duas fotos. É feito no servidor, sem modelo, e permite usar a cortina, a sobreposição e o mapa de diferenças." },
  heatmap: { term: "Mapa de diferenças", text: "Pinta os pontos em que a cor mudou, de amarelo (pouco) a vermelho (muito). Mede pixels, sem entender a cena: sombra, reflexo e pessoas também aparecem." },
  changed: { term: "Área com diferença", text: "Percentual da área comum às duas imagens em que os pixels mudaram, já descontada a diferença geral de luz. Só existe quando há alinhamento." },
  level: { term: "Tamanho da mudança", text: "Avaliação do modelo sobre o conjunto das mudanças reais do par: sem mudança, pouca, moderada ou grande." },
  relevance: { term: "Relevância", text: "Quanto a mudança importa para o pedido que você escreveu." },
  confidence: { term: "Confiança", text: "Quanto o modelo está certo de que a mudança é real, e não efeito de ângulo, luz ou foco." },
  capture: { term: "Diferença de captura", text: "O que mudou só na foto (ângulo, luz, zoom, foco), e não na cena. Fica separado das mudanças." },
  synthesis: { term: "Síntese", text: "Conclusão do conjunto quando há mais de um par, com os pontos principais e os pares em que cada um aparece." },
  curtain: { term: "Cortina", text: "As duas imagens uma sobre a outra, com uma divisória que você arrasta para revelar o antes ou o depois." },
  main: { term: "Modelo principal", text: "Compara cada par de imagens. É o que mais pesa na qualidade e no custo." },
  fast: { term: "Modelo rápido", text: "Forma os pares e escreve a síntese. Um modelo mais barato costuma bastar." },
  tokens: { term: "Tokens", text: "Unidade de cobrança dos modelos. Imagens também viram tokens, conforme o tamanho." },
  cache: { term: "Cache", text: "Um pedido idêntico a outro já feito devolve a resposta gravada, sem custo. “Ignorar respostas gravadas” chama o modelo de novo." },
  simulated: { term: "Modo simulado", text: "Demonstração sem modelo: as regiões vêm de uma diferença de pixels simples e os textos são fixos. Não serve para avaliar qualidade." },
};
