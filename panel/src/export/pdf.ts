/** O mesmo relatório do HTML (report.ts) em PDF, com texto selecionável. O pdfmake só é carregado na hora de exportar. */
import type { Content, TableCell, TDocumentDefinitions, TVirtualFileSystem } from "pdfmake/interfaces";
import type { ComparisonDetail, PairResult, Run, Service } from "../api";
import { CONFIDENCE, KIND, LEVEL, RELEVANCE, SERVICE, answerParts, brl4, imageTitle, modelName, specImages, stageLabels, stateAt, when } from "../format";
import { collectImages, photoColumns, slug } from "./images";

const WIDTH = 523; // A4 (595 pt) menos as margens
const MUTED = "#5e6b7e", LINE = "#dfe3ea", PAPER = "#f6f7f9", BLUE = "#2450b8";

const h2 = (text: string): Content => ({ stack: [{ text, fontSize: 13, bold: true }, { canvas: [{ type: "line", x1: 0, y1: 2, x2: WIDTH, y2: 2, lineWidth: 0.6, lineColor: LINE }] }], margin: [0, 16, 0, 6], headlineLevel: 1 });
const box = (text: Content | string, color = BLUE, fill = "#f3f6fd"): Content => ({
  table: { widths: ["*"], body: [[{ stack: [text], fillColor: fill, fontSize: 10 }]] },
  layout: { hLineWidth: () => 0, vLineWidth: (i) => (i === 0 ? 4 : 0), vLineColor: () => color, paddingLeft: () => 10, paddingRight: () => 10, paddingTop: () => 7, paddingBottom: () => 7 },
  margin: [0, 4, 0, 6],
});
const answer = (text: string, points?: string[]): Content => {
  const a = answerParts(text, points);
  return box({ stack: [{ text: a.lead }, ...(a.points.length ? [{ ul: a.points, margin: [0, 4, 0, 0] as [number, number, number, number] }] : [])] });
};
const verdict = (s?: Service) => (s && s !== "not_applicable" ? [{ text: `Serviço: ${SERVICE[s].label.toLowerCase()}`, bold: true, color: SERVICE[s].color }, "  ·  "] : []);
const bullets = (title: string, items: string[]): Content[] => (items.length ? [{ text: title, bold: true, margin: [0, 8, 0, 2] }, { ul: [...items] }] : []);

function pairContent(c: ComparisonDetail, p: PairResult, img: (string | null)[] | undefined, single: boolean): Content[] {
  const ids = specImages(p.spec), labels = stageLabels(ids.length), many = ids.length > 2, cols = photoColumns(ids.length);
  const cell = (label: string, id: string, src?: string | null): TableCell => {
    const i = c.images.find((x) => x.id === id);
    return { stack: [src ? { image: src, fit: [WIDTH / cols - 7, cols === 2 ? 230 : 210], alignment: "center" } : { text: "imagem indisponível", color: MUTED }, { text: [{ text: label, bold: true }, ` · ${i ? imageTitle(i) : id}${i?.page ? ` (página ${i.page})` : ""}`], fontSize: 8, color: MUTED, margin: [0, 3, 0, 0] }] };
  };
  const cells = ids.map((id, i) => cell(labels[i], id, img?.[i]));
  while (cells.length % cols) cells.push("");
  const rows = Array.from({ length: cells.length / cols }, (_, r) => cells.slice(r * cols, (r + 1) * cols));
  const photos: Content = { table: { widths: Array(cols).fill("*"), dontBreakRows: true, body: rows }, layout: "noBorders", margin: [0, 6, 0, 8] };
  const out: Content[] = [h2(single ? "Resultado" : `Grupo ${p.n}${p.spec.subject ? `: ${p.spec.subject}` : ""}`)];
  const a = p.analysis;
  if (!a) return [...out, photos, { text: `Este grupo não foi analisado. ${p.error ?? ""}` }];
  out.push(photos);
  out.push({ text: [...verdict(a.service), { text: LEVEL[a.change_level].label, bold: true, color: LEVEL[a.change_level].color }, p.diff?.changed_pct != null ? { text: `  ·  área com diferença de pixels: ${p.diff.changed_pct.toLocaleString("pt-BR")}%`, color: MUTED } : ""] });
  out.push(answer(a.prompt_answer, a.answer_points));
  if (!a.answer_points?.length && a.summary !== a.prompt_answer) out.push({ text: a.summary });
  if (a.service !== "not_applicable" && a.service_reason) out.push({ text: [{ text: "Parecer. ", bold: true }, a.service_reason] });
  out.push(...bullets("Pendências", a.pending ?? []));
  if (a.same_scene === "no" || a.same_scene === "partial") out.push({ text: [{ text: "Atenção: ", bold: true }, `as imagens podem não mostrar o mesmo lugar. ${a.same_scene_reason}`] });
  if (a.order_plausible === "no") out.push({ text: [{ text: "Atenção: ", bold: true }, `a ordem das fotos parece errada. ${a.order_reason}`] });
  if (many) out.push(...bullets("Etapa a etapa", (a.steps ?? []).flatMap((x, i) => (x ? [`${labels[i]} – ${labels[i + 1]}: ${x}`] : []))));
  if (a.changes.length) {
    const th = (text: string): TableCell => ({ text, bold: true, color: MUTED, fontSize: 8 });
    out.push({
      table: {
        headerRows: 1, keepWithHeaderRows: 1, dontBreakRows: true, widths: [14, "*", ...(many ? [190] : [95, 95]), 48, 44],
        body: [[th("#"), th("Mudança"), ...(many ? [th("Em cada foto")] : [th("Antes"), th("Depois")]), th("Relevância"), th("Confiança")], ...a.changes.map((x): TableCell[] => [
          { text: String(x.n), bold: true, color: KIND[x.kind].color },
          { stack: [{ text: [{ text: x.title, bold: true }, { text: `  ${KIND[x.kind].label}`, color: KIND[x.kind].color, fontSize: 7.5 }] }, { text: x.description }] },
          ...(many ? [{ stack: labels.map((l, i) => ({ text: [{ text: `${l}: `, color: MUTED }, stateAt(x, i, ids.length) || "—"] })) }] : [x.before_state || "—", x.after_state || "—"]), RELEVANCE[x.relevance].label, CONFIDENCE[x.confidence],
        ])],
      },
      layout: { hLineWidth: (i) => (i === 0 ? 0 : 0.5), vLineWidth: () => 0, hLineColor: () => LINE, fillColor: (row) => (row === 0 ? PAPER : null), paddingTop: () => 4, paddingBottom: () => 4 },
      fontSize: 8.5, margin: [0, 6, 0, 0],
    });
  } else out.push({ text: "Nenhuma mudança real entre as imagens." });
  return [...out, ...bullets("Continua igual", a.unchanged), ...bullets("Diferenças só de captura (ângulo, luz, enquadramento)", a.capture_differences), ...bullets("O que não dá para afirmar", a.limitations)];
}

async function definition(c: ComparisonDetail, original: Run): Promise<TDocumentDefinitions> {
  const run = JSON.parse(JSON.stringify(original).replace(/→/g, "–")) as Run; // a fonte do PDF não tem a seta
  const images = await collectImages(c, run);
  const s = run.synthesis;
  const content: Content[] = [
    { text: "COMPARAÇÃO DE IMAGENS", color: MUTED, fontSize: 7.5, characterSpacing: 0.6 },
    { text: c.title, fontSize: 19, bold: true, margin: [0, 2, 0, 6] },
    { table: { widths: ["*"], body: [[{ text: [{ text: "Pedido. ", bold: true }, run.prompt], fillColor: PAPER, margin: [6, 4, 6, 4] }]] }, layout: "noBorders" },
  ];
  if (run.mode === "simulated") content.push(box("Modo simulado: nenhum modelo analisou estas imagens.", "#a66d07", "#fdf6e4"));
  if (s) {
    content.push(h2("Conclusão do conjunto"), { text: [...verdict(run.service), s.headline], bold: true, fontSize: 11 }, answer(s.prompt_answer));
    if (s.key_points.length) content.push({ ul: s.key_points.map((k) => `${k.text}${k.pairs.length ? ` (grupo ${k.pairs.join(", ")})` : ""}`) });
    content.push(...bullets("Pontos de atenção", s.attention));
  }
  run.pairs.forEach((p) => content.push(...pairContent(c, p, images.get(p.n), run.pairs.length === 1)));
  content.push(...bullets("Imagens fora dos grupos", run.unpaired.map((u) => { const i = c.images.find((x) => x.id === u.image); return `${i ? imageTitle(i) : u.image}: ${u.reason}`; })));
  content.push({
    text: `Análise de ${when(run.created_at)} · ${run.mode === "api" ? `${modelName(run.main_model)} · ${brl4(run.cost_brl)}` : "modo simulado"} · prompts ${run.prompts_version}\nGerado por um modelo de IA: confira as imagens antes de decidir.`,
    color: MUTED, fontSize: 7.5, margin: [0, 18, 0, 0],
  });
  return {
    pageSize: "A4", pageMargins: [36, 36, 36, 40], content,
    info: { title: c.title, subject: "Comparação de imagens" },
    defaultStyle: { font: "Roboto", fontSize: 9.5, color: "#12233f", lineHeight: 1.2 },
    // título de seção não fica sozinho no fim da página
    pageBreakBefore: (node, q) => node.headlineLevel === 1 && q.getFollowingNodesOnPage().length === 0,
    footer: (page, pages) => ({ columns: [{ text: c.title, color: MUTED, fontSize: 7 }, { text: `página ${page} de ${pages}`, color: MUTED, fontSize: 7, alignment: "right" }], margin: [36, 14, 36, 0] }),
  };
}

export async function downloadPdf(c: ComparisonDetail, run: Run): Promise<void> {
  const [doc, pm, fonts] = await Promise.all([definition(c, run), import("pdfmake/build/pdfmake"), import("pdfmake/build/vfs_fonts")]);
  // o build do pdfmake é UMD: o objeto vem em `default` (ou no próprio módulo, conforme o empacotador)
  const pdfMake = ((pm as unknown as { default?: typeof pm }).default ?? pm) as typeof pm;
  pdfMake.addVirtualFileSystem(((fonts as { default?: TVirtualFileSystem }).default ?? fonts) as TVirtualFileSystem);
  await pdfMake.createPdf(doc).download(`${slug(c.title)}.pdf`);
}
