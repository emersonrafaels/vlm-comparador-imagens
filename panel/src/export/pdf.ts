/** O mesmo relatório do HTML (report.ts) em PDF, com texto selecionável. O pdfmake só é carregado na hora de exportar. */
import type { Content, TableCell, TDocumentDefinitions, TVirtualFileSystem } from "pdfmake/interfaces";
import type { ComparisonDetail, PairResult, Run } from "../api";
import { CONFIDENCE, KIND, LEVEL, RELEVANCE, brl4, imageTitle, modelName, when } from "../format";
import { collectImages, slug, type PairImages } from "./images";

const WIDTH = 523; // A4 (595 pt) menos as margens
const MUTED = "#5e6b7e", LINE = "#dfe3ea", PAPER = "#f6f7f9", BLUE = "#2450b8";

const h2 = (text: string): Content => ({ stack: [{ text, fontSize: 13, bold: true }, { canvas: [{ type: "line", x1: 0, y1: 2, x2: WIDTH, y2: 2, lineWidth: 0.6, lineColor: LINE }] }], margin: [0, 16, 0, 6], headlineLevel: 1 });
const box = (text: string, color = BLUE, fill = "#f3f6fd"): Content => ({
  table: { widths: ["*"], body: [[{ text, fillColor: fill, fontSize: 10 }]] },
  layout: { hLineWidth: () => 0, vLineWidth: (i) => (i === 0 ? 4 : 0), vLineColor: () => color, paddingLeft: () => 10, paddingRight: () => 10, paddingTop: () => 7, paddingBottom: () => 7 },
  margin: [0, 4, 0, 6],
});
const bullets = (title: string, items: string[]): Content[] => (items.length ? [{ text: title, bold: true, margin: [0, 8, 0, 2] }, { ul: [...items] }] : []);

function pairContent(c: ComparisonDetail, p: PairResult, img: PairImages | undefined, single: boolean): Content[] {
  const cell = (label: string, id: string, src?: string | null): TableCell => {
    const i = c.images.find((x) => x.id === id);
    return { stack: [src ? { image: src, fit: [255, 230], alignment: "center" } : { text: "imagem indisponível", color: MUTED }, { text: [{ text: label, bold: true }, ` · ${i ? imageTitle(i) : id}${i?.page ? ` (página ${i.page})` : ""}`], fontSize: 8, color: MUTED, margin: [0, 3, 0, 0] }] };
  };
  const photos: Content = { table: { widths: ["*", "*"], dontBreakRows: true, body: [[cell("Antes", p.spec.before, img?.before), cell("Depois", p.spec.after, img?.after)]] }, layout: "noBorders", margin: [0, 6, 0, 8] };
  const out: Content[] = [h2(single ? "Resultado" : `Par ${p.n}${p.spec.subject ? `: ${p.spec.subject}` : ""}`)];
  const a = p.analysis;
  if (!a) return [...out, photos, { text: `Este par não foi analisado. ${p.error ?? ""}` }];
  out.push({ text: [{ text: LEVEL[a.change_level].label, bold: true, color: LEVEL[a.change_level].color }, p.diff?.changed_pct != null ? { text: `  ·  área com diferença de pixels: ${p.diff.changed_pct.toLocaleString("pt-BR")}%`, color: MUTED } : ""] });
  out.push(box(a.prompt_answer));
  if (a.summary !== a.prompt_answer) out.push({ text: a.summary });
  out.push(photos);
  if (a.same_scene === "no" || a.same_scene === "partial") out.push({ text: [{ text: "Atenção: ", bold: true }, `as imagens podem não mostrar o mesmo lugar. ${a.same_scene_reason}`] });
  if (a.order_plausible === "no") out.push({ text: [{ text: "Atenção: ", bold: true }, `a ordem parece invertida. ${a.order_reason}`] });
  if (a.changes.length) {
    const th = (text: string): TableCell => ({ text, bold: true, color: MUTED, fontSize: 8 });
    out.push({
      table: {
        headerRows: 1, dontBreakRows: true, widths: [14, "*", 95, 95, 48, 44],
        body: [[th("#"), th("Mudança"), th("Antes"), th("Depois"), th("Relevância"), th("Confiança")], ...a.changes.map((x): TableCell[] => [
          { text: String(x.n), bold: true, color: KIND[x.kind].color },
          { stack: [{ text: [{ text: x.title, bold: true }, { text: `  ${KIND[x.kind].label}`, color: KIND[x.kind].color, fontSize: 7.5 }] }, { text: x.description }] },
          x.before_state || "—", x.after_state || "—", RELEVANCE[x.relevance].label, CONFIDENCE[x.confidence],
        ])],
      },
      layout: { hLineWidth: (i) => (i === 0 ? 0 : 0.5), vLineWidth: () => 0, hLineColor: () => LINE, fillColor: (row) => (row === 0 ? PAPER : null), paddingTop: () => 4, paddingBottom: () => 4 },
      fontSize: 8.5, margin: [0, 6, 0, 0],
    });
  } else out.push({ text: "Nenhuma mudança real entre as duas imagens." });
  return [...out, ...bullets("Continua igual", a.unchanged), ...bullets("Diferenças só de captura (ângulo, luz, enquadramento)", a.capture_differences), ...bullets("O que não dá para afirmar", a.limitations)];
}

async function definition(c: ComparisonDetail, run: Run): Promise<TDocumentDefinitions> {
  const images = await collectImages(c, run);
  const s = run.synthesis;
  const content: Content[] = [
    { text: "COMPARAÇÃO DE IMAGENS", color: MUTED, fontSize: 7.5, characterSpacing: 0.6 },
    { text: c.title, fontSize: 19, bold: true, margin: [0, 2, 0, 6] },
    { table: { widths: ["*"], body: [[{ text: [{ text: "Pedido. ", bold: true }, run.prompt], fillColor: PAPER, margin: [6, 4, 6, 4] }]] }, layout: "noBorders" },
  ];
  if (run.mode === "simulated") content.push(box("Modo simulado: nenhum modelo analisou estas imagens.", "#a66d07", "#fdf6e4"));
  if (s) {
    content.push(h2("Conclusão do conjunto"), { text: s.headline, bold: true, fontSize: 11 }, box(s.prompt_answer));
    if (s.key_points.length) content.push({ ul: s.key_points.map((k) => `${k.text}${k.pairs.length ? ` (par ${k.pairs.join(", ")})` : ""}`) });
    content.push(...bullets("Pontos de atenção", s.attention));
  }
  run.pairs.forEach((p) => content.push(...pairContent(c, p, images.get(p.n), run.pairs.length === 1)));
  content.push(...bullets("Imagens sem par", run.unpaired.map((u) => { const i = c.images.find((x) => x.id === u.image); return `${i ? imageTitle(i) : u.image}: ${u.reason}`; })));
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
