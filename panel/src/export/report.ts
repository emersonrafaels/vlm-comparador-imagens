/** Relatório da análise num HTML autocontido (CSS e fotos embutidos), que abre em qualquer navegador e imprime em A4. */
import type { ComparisonDetail, PairResult, Run, Service } from "../api";
import { CONFIDENCE, KIND, LEVEL, RELEVANCE, SERVICE, answerParts, brl4, imageTitle, modelName, specImages, stageLabels, stateAt, when } from "../format";
import { collectImages, photoColumns } from "./images";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const text = (s: string) => esc(s).replace(/\n/g, "<br>");
const list = (title: string, items: string[]) => (items.length ? `<h4>${esc(title)}</h4><ul>${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>` : "");

const answer = (text_: string, points?: string[]) => { const a = answerParts(text_, points); return `<div class="box">${text(a.lead)}${a.points.length ? `<ul>${a.points.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}</div>`; };
const verdict = (s?: Service) => (s && s !== "not_applicable" ? `<span class="tag" style="background:${SERVICE[s].soft};color:${SERVICE[s].color}">Serviço: ${SERVICE[s].label.toLowerCase()}</span> ` : "");

const CSS = `*{box-sizing:border-box}body{font:14px/1.5 system-ui,sans-serif;color:#12233f;margin:0;background:#eef2f6}main{max-width:900px;margin:24px auto;background:#fff;padding:36px 40px;border-radius:12px}
h1{font-size:25px;line-height:1.2;margin:2px 0 6px}h2{font-size:18px;margin:32px 0 8px;border-bottom:1px solid #dfe3ea;padding-bottom:4px}h3{font-size:16px;margin:0 0 4px}h4{margin:14px 0 4px;font-size:14px}ul{margin:4px 0;padding-left:20px}
.muted{color:#5e6b7e;font-size:12.5px}.box{border-left:4px solid #2450b8;background:#f3f6fd;padding:12px 16px;border-radius:4px;margin:12px 0}.ask{background:#f6f7f9;padding:10px 14px;border-radius:6px}
.photos{display:grid;gap:12px;margin:12px 0}figure{margin:0}figure img{width:100%;border:1px solid #dfe3ea;border-radius:6px;display:block}figcaption{font-size:12px;color:#5e6b7e;margin-top:3px}
table{width:100%;border-collapse:collapse;font-size:13px}th{text-align:left;background:#f6f7f9;color:#5e6b7e;font-size:12px}th,td{padding:7px 8px;border-bottom:1px solid #dfe3ea;vertical-align:top}tr{break-inside:avoid}
.n{display:inline-flex;min-width:22px;height:22px;align-items:center;justify-content:center;border-radius:11px;color:#fff;font-weight:700;font-size:12px}.tag{padding:1px 8px;border-radius:10px;font-size:12px;font-weight:600;white-space:nowrap}
@media print{body{background:#fff}main{margin:0;padding:0;max-width:none}.photos{break-inside:avoid}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}}`;

function pairSection(c: ComparisonDetail, p: PairResult, img: (string | null)[] | undefined, single: boolean): string {
  const name = (id: string) => { const i = c.images.find((x) => x.id === id); return i ? `${imageTitle(i)}${i.page ? ` (página ${i.page})` : ""}` : id; };
  const fig = (label: string, id: string, src?: string | null) => `<figure>${src ? `<img src="${src}" alt="${label}">` : ""}<figcaption><b>${label}</b> · ${esc(name(id))}</figcaption></figure>`;
  const a = p.analysis;
  const head = `<h2>${single ? "Resultado" : `Grupo ${p.n}${p.spec.subject ? `: ${esc(p.spec.subject)}` : ""}`}</h2>`;
  const ids = specImages(p.spec), labels = stageLabels(ids.length), many = ids.length > 2;
  const photos = `<div class="photos" style="grid-template-columns:repeat(${photoColumns(ids.length)},1fr)">${ids.map((id, i) => fig(labels[i], id, img?.[i])).join("")}</div>`;
  if (!a) return `${head}${photos}<p>Este grupo não foi analisado. ${esc(p.error)}</p>`;
  const l = LEVEL[a.change_level];
  const rows = a.changes.map((x) => `<tr><td><span class="n" style="background:${KIND[x.kind].color}">${x.n}</span></td><td><b>${esc(x.title)}</b> <span class="tag" style="background:${KIND[x.kind].soft};color:${KIND[x.kind].color}">${KIND[x.kind].label}</span><br>${esc(x.description)}</td>${many ? `<td>${labels.map((l, i) => `<span class="muted">${l}:</span> ${esc(stateAt(x, i, ids.length)) || "—"}`).join("<br>")}</td>` : `<td>${esc(x.before_state) || "—"}</td><td>${esc(x.after_state) || "—"}</td>`}<td>${RELEVANCE[x.relevance].label}</td><td>${CONFIDENCE[x.confidence]}</td></tr>`).join("");
  return `${head}${photos}<p>${verdict(a.service)}<span class="tag" style="background:${l.soft};color:${l.color}">${l.label}</span>${p.diff?.changed_pct != null ? ` <span class="muted">área com diferença de pixels: ${p.diff.changed_pct.toLocaleString("pt-BR")}%</span>` : ""}</p>
${answer(a.prompt_answer, a.answer_points)}${!a.answer_points?.length && a.summary !== a.prompt_answer ? `<p>${text(a.summary)}</p>` : ""}${a.service !== "not_applicable" && a.service_reason ? `<p><b>Parecer.</b> ${esc(a.service_reason)}</p>` : ""}${list("Pendências", a.pending ?? [])}
${a.same_scene === "no" || a.same_scene === "partial" ? `<p><b>Atenção:</b> as imagens podem não mostrar o mesmo lugar. ${esc(a.same_scene_reason)}</p>` : ""}${a.order_plausible === "no" ? `<p><b>Atenção:</b> a ordem das fotos parece errada. ${esc(a.order_reason)}</p>` : ""}
${many ? list("Etapa a etapa", (a.steps ?? []).flatMap((x, i) => (x ? [`${labels[i]} → ${labels[i + 1]}: ${x}`] : []))) : ""}
${rows ? `<table><thead><tr><th></th><th>Mudança</th>${many ? "<th>Em cada foto</th>" : "<th>Antes</th><th>Depois</th>"}<th>Relevância</th><th>Confiança</th></tr></thead><tbody>${rows}</tbody></table>` : "<p>Nenhuma mudança real entre as imagens.</p>"}
${list("Continua igual", a.unchanged)}${list("Diferenças só de captura (ângulo, luz, enquadramento)", a.capture_differences)}${list("O que não dá para afirmar", a.limitations)}`;
}

export async function buildReport(c: ComparisonDetail, run: Run): Promise<string> {
  const images = await collectImages(c, run);
  const s = run.synthesis;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(c.title)}</title><style>${CSS}</style></head><body><main>
<p class="muted">Comparação de imagens</p><h1>${esc(c.title)}</h1><p class="ask"><b>Pedido.</b> ${text(run.prompt)}</p>
${run.mode === "simulated" ? '<p class="box"><b>Modo simulado:</b> nenhum modelo analisou estas imagens.</p>' : ""}
${s ? `<h2>Conclusão do conjunto</h2><p>${verdict(run.service)}</p><h3>${esc(s.headline)}</h3>${answer(s.prompt_answer)}<ul>${s.key_points.map((k) => `<li>${esc(k.text)}${k.pairs.length ? ` <span class="muted">(grupo ${k.pairs.join(", ")})</span>` : ""}</li>`).join("")}</ul>${list("Pontos de atenção", s.attention)}` : ""}
${run.pairs.map((p) => pairSection(c, p, images.get(p.n), run.pairs.length === 1)).join("")}
${list("Imagens fora dos grupos", run.unpaired.map((u) => { const i = c.images.find((x) => x.id === u.image); return `${i ? imageTitle(i) : u.image}: ${u.reason}`; }))}
<p class="muted" style="margin-top:32px;border-top:1px solid #dfe3ea;padding-top:10px">Análise de ${when(run.created_at)} · ${run.mode === "api" ? `${esc(modelName(run.main_model))} · ${brl4(run.cost_brl)}` : "modo simulado"} · prompts ${esc(run.prompts_version)}<br>Gerado por um modelo de IA: confira as imagens antes de decidir.</p>
</main></body></html>`;
}
