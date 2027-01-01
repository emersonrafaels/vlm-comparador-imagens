import { AlertTriangle, ArrowLeftRight, ArrowRight, Camera, CheckCircle2, ChevronDown, ClipboardList, Crosshair, EyeOff, Link2Off, Loader2, ListOrdered, XCircle } from "lucide-react";
import { Fragment, useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { fileUrl, type Change, type ChangeKind, type ComparisonDetail, type ImageItem, type PairResult, type Run, type Service } from "../api";
import { BASIS, CONFIDENCE, KIND, LEVEL, RELEVANCE, SERVICE, answerParts, boxAt, imageTitle, plural, specImages, stageLabels, stateAt } from "../format";
import { InfoBox } from "./ui/InfoBox";
import type { LightboxItem } from "./ui/Lightbox";
import { Card } from "./ui/Panel";
import { SectionToggle, reveal, setSections, useSection } from "./ui/Section";
import { InfoTip, Tooltip } from "./ui/Tooltip";
import { Num, Viewer } from "./Viewer";

interface Props {
  comparison: ComparisonDetail;
  run: Run;
  openPhoto: (items: LightboxItem[], index: number) => void;
  /** analisa de novo com a ordem das fotos deste grupo invertida */
  swapPair: (n: number) => void;
  busy: boolean;
}

/** Resultado de uma análise: a conclusão do conjunto, os grupos e, do grupo aberto, as fotos no comparador e, embaixo, a análise. */
export function ResultTab({ comparison, run, openPhoto, swapPair, busy }: Props) {
  const images = useMemo(() => new Map(comparison.images.map((i) => [i.id, i])), [comparison]);
  const [open, setOpen] = useState(1);
  const pair = run.pairs.find((p) => p.n === open) ?? run.pairs[0];
  // escolher um grupo mostra o grupo, mesmo que o anterior estivesse recolhido
  const choose = (n: number) => { setOpen(n); setSections(["grupo"], true); };
  const goTo = (n: number) => {
    choose(n);
    document.getElementById("grupos")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  return (
    <div className="space-y-5">
      {run.warnings.map((w) => <InfoBox key={w} tone="tip">{w}</InfoBox>)}
      {run.synthesis && <SynthesisCard run={run} goTo={goTo} />}
      {run.pairs.length > 1 && <PairStrip comparison={comparison} run={run} images={images} open={pair?.n ?? 1} setOpen={choose} />}
      {pair && <PairView key={`${run.id}-${pair.n}`} comparison={comparison} pair={pair} images={images} single={run.pairs.length === 1} swap={() => swapPair(pair.n)} busy={busy} />}
      {run.unpaired.length > 0 && (
        <Card section="fora-dos-grupos" title={`Imagens fora dos grupos (${run.unpaired.length})`} sub="Não entraram em nenhuma comparação. Para incluí-las, use Analisar de novo e ajuste os grupos.">
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {run.unpaired.map((u, k) => {
              const img = images.get(u.image);
              return img && (
                <li key={u.image} className="flex items-center gap-3 text-sm">
                  <button type="button" aria-label={`Ampliar ${img.name}`} className="shrink-0"
                    onClick={() => openPhoto(run.unpaired.flatMap((x) => { const i = images.get(x.image); return i ? [{ url: fileUrl(comparison.id, "images", i.file), caption: imageTitle(i) }] : []; }), k)}>
                    <img src={fileUrl(comparison.id, "images", img.file)} alt="" loading="lazy" className="h-14 w-20 rounded-md border border-line object-cover" />
                  </button>
                  <span className="min-w-0"><b className="line-clamp-1 font-medium">{imageTitle(img)}</b><span className="line-clamp-2 text-[13px] text-muted">{u.reason}</span></span>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}

function SynthesisCard({ run, goTo }: { run: Run; goTo: (n: number) => void }) {
  const s = run.synthesis!, answer = answerParts(s.prompt_answer);
  const section = useSection("conclusao");
  const pending = run.pairs.flatMap((p) => (p.analysis?.pending ?? []).map((text) => ({ text, n: p.n })));
  const chip = (n: number) => <button key={n} type="button" onClick={() => goTo(n)} className="whitespace-nowrap rounded-full bg-blueprint-soft px-2 text-[12px] font-semibold text-blueprint hover:bg-[#d3defa]">grupo {n}</button>;
  return (
    <section data-tour="synthesis" className="rounded-xl border border-line border-l-4 border-l-blueprint bg-sheet p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="flex items-center gap-1.5 text-[13px] text-muted"><SectionToggle section={section}>Conclusão do conjunto</SectionToggle><InfoTip term="synthesis" /></p>
        <ServiceBadge service={run.service} help />
      </div>
      <h3 className="largo mt-1 text-xl font-bold leading-snug">{s.headline}</h3>
      <div {...section.body}>
      <Answer {...answer} />
      {s.key_points.length > 0 && (
        <ul className="mt-4 space-y-2.5 border-t border-line pt-3.5 text-[15px] leading-snug">
          {s.key_points.map((k, i) => (
            <li key={i} className="flex items-start gap-2.5">
              <Tooltip content={`Relevância ${RELEVANCE[k.relevance].label.toLowerCase()}`}><i className="mt-1.5 size-2.5 shrink-0 rounded-full" style={{ background: RELEVANCE[k.relevance].color }} /></Tooltip>
              <span className="flex-1">{k.text}</span>
              <span className="flex shrink-0 flex-wrap gap-1">
                {k.pairs.map(chip)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {pending.length > 0 && (
        <div className="mt-4 border-t border-line pt-3.5 text-sm">
          <h4 className="flex items-center gap-1.5 font-semibold"><ClipboardList size={16} className="text-warn" /> Pendências ({pending.length})</h4>
          <ul className="mt-1.5 space-y-1.5">{pending.map((x, i) => <li key={i} className="flex items-start gap-2.5"><i className="mt-2 size-1.5 shrink-0 rounded-full bg-warn" /><span className="flex-1">{x.text}</span>{chip(x.n)}</li>)}</ul>
        </div>
      )}
      {s.attention.length > 0 && (
        <InfoBox tone="tip" className="mt-4" title="Pontos de atenção"><ul className="list-disc space-y-0.5 pl-4">{s.attention.map((a) => <li key={a}>{a}</li>)}</ul></InfoBox>
      )}
      </div>
    </section>
  );
}

/** Resposta: a abertura e, embaixo, um tópico por ideia. */
function Answer({ lead, points }: { lead: string; points: string[] }) {
  return (
    <>
      <p className="mt-2 whitespace-pre-line leading-relaxed">{lead}</p>
      {points.length > 0 && <ul className="mt-2.5 space-y-1.5 text-[15px] leading-snug">{points.map((x, i) => <li key={i} className="flex items-start gap-2.5"><i className="mt-[7px] size-1.5 shrink-0 rounded-full bg-blueprint" /><span>{x}</span></li>)}</ul>}
    </>
  );
}

/** Faixa com um cartão por grupo: miniaturas, assunto e tamanho da mudança. */
function PairStrip({ comparison, run, images, open, setOpen }: { comparison: ComparisonDetail; run: Run; images: Map<string, ImageItem>; open: number; setOpen: (n: number) => void }) {
  const section = useSection("grupos");
  const thumb = (id: string) => { const i = images.get(id); return i ? fileUrl(comparison.id, "images", i.file) : ""; };
  return (
    <section id="grupos" data-tour="pairs" className="scroll-mt-4">
      <h3 className="flex items-center gap-1.5 font-semibold"><SectionToggle section={section}>Grupos comparados ({run.pairs.length})</SectionToggle><InfoTip term="pair" /></h3>
      <ul {...section.body} className="mt-2 grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(215px,1fr))]">
        {run.pairs.map((p) => {
          const a = p.analysis;
          return (
            <li key={p.n}>
              <button type="button" aria-pressed={open === p.n} onClick={() => setOpen(p.n)}
                className={`h-full w-full overflow-hidden rounded-xl border bg-sheet text-left transition-colors ${open === p.n ? "border-blueprint ring-2 ring-blueprint/25" : "border-line hover:border-blueprint/50"}`}>
                <span className="flex h-20 gap-px bg-line">
                  {specImages(p.spec).map((id, i, all) => <img key={i} src={thumb(id)} alt={stageLabels(all.length)[i]} loading="lazy" className="h-full w-0 flex-1 object-cover" />)}
                </span>
                <span className="block px-3 py-2 text-sm">
                  <span className="line-clamp-2 font-medium leading-snug">{p.n}. {p.spec.subject || imageTitle(images.get(p.spec.before)!)}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted">
                    {a ? <>{rated(a.service) ? <ServiceBadge service={a.service} /> : <LevelBadge level={a.change_level} />}{plural(a.changes.length, "mudança")}{p.spec.during?.length ? ` · ${p.spec.during.length + 2} fotos` : ""}</>
                      : p.status === "error" ? <span className="font-medium text-bad">Não analisado</span>
                      : p.status === "running" ? <span className="flex items-center gap-1 text-blueprint"><Loader2 size={12} className="animate-spin" /> comparando</span> : "na fila"}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function LevelBadge({ level }: { level: keyof typeof LEVEL }) {
  const l = LEVEL[level];
  return <span className="whitespace-nowrap rounded-full px-2 py-px text-[12px] font-semibold" style={{ background: l.soft, color: l.color }}>{l.label}</span>;
}

/** O parecer só interessa quando as fotos documentam um serviço (e não existe em análises antigas). */
export const rated = (s?: Service): s is Service => !!s && s !== "not_applicable";

export function ServiceBadge({ service, help }: { service?: Service; help?: boolean }) {
  if (!rated(service)) return null;
  const v = SERVICE[service];
  return <span className="inline-flex items-center gap-1.5"><span className="whitespace-nowrap rounded-full px-2 py-px text-[12px] font-semibold" style={{ background: v.soft, color: v.color }}>{help && service !== "undetermined" ? `Serviço ${v.label.toLowerCase()}` : v.label}</span>{help && <InfoTip term="service" />}</span>;
}

function PairView({ comparison, pair, images, single, swap, busy }: { comparison: ComparisonDetail; pair: PairResult; images: Map<string, ImageItem>; single: boolean; swap: () => void; busy: boolean }) {
  const [selected, setSelected] = useState<number | null>(null);
  const [zoomRequest, setZoomRequest] = useState(0);
  const viewer = useRef<HTMLDivElement>(null);
  const [folded, setFolded] = useState<Set<number>>(new Set()); // mudanças recolhidas neste grupo
  const group = useSection("grupo", true), analysis = useSection("analise");
  const photos = useMemo(() => specImages(pair.spec).flatMap((id) => images.get(id) ?? []), [pair.spec, images]);
  const many = photos.length > 2, labels = stageLabels(photos.length);
  const show = useCallback((n: number) => {
    setSelected(n);
    setZoomRequest((v) => v + 1);
    reveal(viewer.current, true);
    viewer.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, []);
  // clique numa marcação: destaca a mudança e a traz para a vista na lista
  const pick = useCallback((n: number | null) => {
    setSelected(n);
    if (n === null) return;
    flushSync(() => setFolded((s) => new Set([...s].filter((x) => x !== n))));
    const card = document.getElementById(`mudanca-${pair.n}-${n}`);
    reveal(card);
    card?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [pair.n]);
  if (photos.length < 2) return null;
  const a = pair.analysis, answer = a && answerParts(a.prompt_answer, a.answer_points);
  const alert = a && (a.same_scene === "no" || a.same_scene === "partial" || a.order_plausible === "no");
  return (
    <div>
      {!single && (
        <h3 className="largo text-lg font-bold leading-tight"><SectionToggle section={group}><span>Grupo {pair.n}{pair.spec.subject && `: ${pair.spec.subject}`}</span></SectionToggle>
          <span className="block pl-[19px] text-[13px] font-normal text-muted [font-stretch:100%]">{photos.map(imageTitle).join(" → ")} · grupo formado {BASIS[pair.spec.basis] ?? pair.spec.basis}{pair.spec.confidence && `, confiança ${CONFIDENCE[pair.spec.confidence]}`}</span>
        </h3>
      )}
      <div {...(single ? {} : group.body)} className={`space-y-5 ${single ? "" : "mt-5"}`}>
      {pair.status === "error" && (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-bad/30 bg-[#fbefed] px-4 py-3 text-sm"><XCircle size={18} className="mt-0.5 shrink-0 text-bad" /><span><b>Este grupo não foi analisado.</b> {pair.error}</span></div>
      )}
      {(pair.status === "queued" || pair.status === "running") && (
        <div className="flex items-center gap-2.5 rounded-xl border border-line bg-sheet px-4 py-3 text-sm text-muted"><Loader2 size={17} className="animate-spin text-blueprint" />{pair.status === "running" ? `O modelo está comparando as ${many ? photos.length : "duas"} imagens. Enquanto isso, use o comparador abaixo.` : "Este grupo está na fila."}</div>
      )}
      <div ref={viewer} className="scroll-mt-4"><Viewer comparisonId={comparison.id} images={photos} pair={pair} selected={selected} onSelect={pick} zoomRequest={zoomRequest} /></div>
      {a && (
        <section data-tour="answer" className="rounded-xl border border-line bg-sheet p-5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px]">
            <h3 className="flex text-base font-semibold"><SectionToggle section={analysis}>Análise</SectionToggle></h3>
            <ServiceBadge service={a.service} help />
            <span className="inline-flex items-center gap-1.5"><LevelBadge level={a.change_level} /><InfoTip term="level" /></span>
            <span className="text-muted">{plural(a.changes.length, "mudança encontrada", "mudanças encontradas")}</span>
            {alert && !analysis.open && <span className="flex items-center gap-1 font-semibold text-bad"><AlertTriangle size={14} /> há um aviso aqui</span>}
          </div>
          <div {...analysis.body}>
          <Answer {...answer!} />
          {(rated(a.service) && a.service_reason || !!a.pending?.length) && (
            <div className="mt-4 space-y-2 border-t border-line pt-3 text-sm leading-relaxed">
              {rated(a.service) && a.service_reason && <p><b>Por que {SERVICE[a.service].label.toLowerCase()}.</b> {a.service_reason}</p>}
              {!!a.pending?.length && <div><b className="flex items-center gap-1.5"><ClipboardList size={15} className="text-warn" /> Pendências</b><ul className="mt-1 list-disc space-y-0.5 pl-5">{a.pending.map((x) => <li key={x}>{x}</li>)}</ul></div>}
            </div>
          )}
          {!answer!.points.length && a.summary && a.summary !== a.prompt_answer && <p className="mt-3 border-t border-line pt-3 text-sm leading-relaxed text-ink/80"><b className="text-ink">Resumo.</b> {a.summary}</p>}
          {(a.same_scene === "no" || a.same_scene === "partial") && (
            <InfoBox tone="warn" className="mt-4" title={a.same_scene === "no" ? "As imagens parecem ser de lugares ou objetos diferentes" : "As imagens só coincidem em parte"}>{a.same_scene_reason}</InfoBox>
          )}
          {a.order_plausible === "no" && (
            <InfoBox tone="warn" className="mt-4" title={many ? "A ordem das fotos parece errada" : "A ordem parece invertida"}>
              {a.order_reason}{" "}
              <button type="button" disabled={busy} onClick={swap} className="inline-flex items-center gap-1 font-semibold text-blueprint hover:underline disabled:opacity-50"><ArrowLeftRight size={14} /> {many ? "Inverter a ordem e analisar de novo" : "Trocar antes e depois e analisar de novo"}</button>
              {many && <> Para outra ordem, use Analisar de novo e ajuste os grupos.</>}
            </InfoBox>
          )}
          </div>
        </section>
      )}
      {a && many && a.steps?.some(Boolean) && <Steps steps={a.steps} labels={labels} />}
      {a && <Changes pairN={pair.n} labels={labels} changes={a.changes} selected={selected} setSelected={setSelected} show={show} folded={folded} setFolded={setFolded} />}
      {a && <Details pair={pair} />}
      </div>
    </div>
  );
}

/** O que aconteceu de cada foto para a seguinte. */
function Steps({ steps, labels }: { steps: string[]; labels: string[] }) {
  return (
    <Card section="etapas" title={<><ListOrdered size={16} className="text-blueprint" />Etapa a etapa</>} help={<InfoTip term="steps" />}>
      <ol className="space-y-3 text-sm leading-relaxed">
        {steps.map((s, i) => (
          <li key={i} className="border-l-2 border-blueprint/40 pl-3"><b className="flex items-center gap-1.5">{labels[i]} <ArrowRight size={13} className="text-muted" aria-label="até" /> {labels[i + 1]}</b>{s || "O modelo não descreveu esta etapa."}</li>
        ))}
      </ol>
    </Card>
  );
}

function Changes({ pairN, labels, changes, selected, setSelected, show, folded, setFolded }: { pairN: number; labels: string[]; changes: Change[]; selected: number | null; setSelected: (n: number | null) => void; show: (n: number) => void; folded: Set<number>; setFolded: (s: Set<number>) => void }) {
  const section = useSection("mudancas");
  const fold = (n: number) => { const s = new Set(folded); if (!s.delete(n)) s.add(n); setFolded(s); };
  const [kind, setKind] = useState<ChangeKind | null>(null);
  const kinds = (Object.keys(KIND) as ChangeKind[]).filter((k) => changes.some((c) => c.kind === k));
  const list = changes.filter((c) => !kind || c.kind === kind);
  return (
    <section data-tour="changes">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h3 className="flex font-semibold"><SectionToggle section={section}>Mudanças ({changes.length})</SectionToggle></h3>
        {section.open && kinds.length > 1 && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar por tipo">
            {kinds.map((k) => (
              <Tooltip key={k} content={KIND[k].help}>
                <button type="button" aria-pressed={kind === k} onClick={() => setKind(kind === k ? null : k)}
                  className={`rounded-full px-2.5 py-0.5 text-[12px] font-semibold transition-opacity ${kind && kind !== k ? "opacity-50 hover:opacity-100" : ""} ${kind === k ? "ring-2 ring-current" : ""}`}
                  style={{ background: KIND[k].soft, color: KIND[k].color }}>{KIND[k].label} {changes.filter((c) => c.kind === k).length}</button>
              </Tooltip>
            ))}
          </div>
        )}
      </div>
      <div {...section.body} className="mt-2.5">
      {!changes.length && <p className="flex items-center gap-2 rounded-xl border border-line bg-sheet px-4 py-3 text-sm"><CheckCircle2 size={17} className="text-ok" />Nenhuma mudança real entre as imagens.</p>}
      <ul className="grid items-start gap-3 lg:grid-cols-2">
        {list.map((c) => {
          const on = selected === c.n, shut = folded.has(c.n), k = KIND[c.kind], total = labels.length, placed = labels.some((_, i) => boxAt(c, i, total));
          return (
            <li key={c.n} id={`mudanca-${pairN}-${c.n}`} className={`scroll-m-4 rounded-xl border bg-sheet p-4 transition-colors ${on ? "border-blueprint ring-2 ring-blueprint/25" : "border-line"}`}>
              <div className="flex items-start gap-3">
                <Num n={c.n} color={k.color} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <h4 className="font-semibold leading-snug">{c.title}</h4>
                    <span className="rounded-full px-2 py-px text-[11px] font-semibold" style={{ background: k.soft, color: k.color }}>{k.label}</span>
                  </div>
                  <div id={`mudanca-texto-${pairN}-${c.n}`} hidden={shut}>
                  <p className="mt-1 text-sm leading-relaxed">{c.description}</p>
                  {total > 2 ? (
                    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 rounded-lg bg-paper px-2.5 py-1.5 text-[13px]">
                      {labels.map((l, i) => (
                        <Fragment key={l}><dt className="whitespace-nowrap text-muted">{l}</dt><dd className={i === total - 1 ? "font-semibold" : ""}>{stateAt(c, i, total) || "—"}
                          {c.first_image === i + 1 && <span className="ml-1.5 whitespace-nowrap rounded-full bg-blueprint-soft px-1.5 text-[11px] font-semibold text-blueprint">aparece aqui</span>}</dd></Fragment>
                      ))}
                    </dl>
                  ) : (c.before_state || c.after_state) && (
                    <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-paper px-2.5 py-1.5 text-[13px]"><span>{c.before_state || "—"}</span><ArrowRight size={14} className="shrink-0 text-muted" aria-label="passou a" /><b className="font-semibold">{c.after_state || "—"}</b></p>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted">
                    <Tooltip content={<>Quanto importa para o seu pedido</>}><span className="cursor-help">Relevância <b style={{ color: RELEVANCE[c.relevance].color }}>{RELEVANCE[c.relevance].label.toLowerCase()}</b></span></Tooltip>
                    <Tooltip content={<>Certeza de que a mudança é real, e não efeito de ângulo ou luz</>}><span className="cursor-help">Confiança <b className="text-ink">{CONFIDENCE[c.confidence]}</b></span></Tooltip>
                    {placed ? (
                      <button type="button" onClick={() => (on ? setSelected(null) : show(c.n))} className="ml-auto flex items-center gap-1 rounded-md px-2 py-1 text-[13px] font-medium text-blueprint hover:bg-blueprint-soft">
                        {on ? <EyeOff size={14} /> : <Crosshair size={14} />}{on ? "Tirar o destaque" : "Ver na imagem"}
                      </button>
                    ) : <span className="ml-auto flex items-center gap-1"><Link2Off size={13} /> sem localização na imagem</span>}
                  </div>
                  </div>
                </div>
                <button type="button" onClick={() => fold(c.n)} aria-expanded={!shut} aria-controls={`mudanca-texto-${pairN}-${c.n}`} aria-label={`${shut ? "Expandir" : "Recolher"} a mudança ${c.n}`} title={shut ? "Expandir" : "Recolher"} className="-mr-1 shrink-0 rounded-md p-0.5 text-muted hover:bg-paper hover:text-blueprint"><ChevronDown size={17} className={`transition-transform ${shut ? "-rotate-90" : ""}`} /></button>
              </div>
            </li>
          );
        })}
      </ul>
      </div>
    </section>
  );
}

function Details({ pair }: { pair: PairResult }) {
  const a = pair.analysis!, labels = stageLabels((pair.spec.during?.length ?? 0) + 2);
  const texts = [a.before_description, ...labels.slice(1, -1).map((_, i) => a.during_descriptions?.[i] ?? ""), a.after_description];
  return (
    <div className="grid items-start gap-3 lg:grid-cols-2">
      <Card section="descricoes" title="O que cada imagem mostra">
        <dl className="space-y-2 text-sm leading-relaxed">
          {labels.map((l, i) => texts[i] && <div key={l}><dt className="font-semibold">{l}</dt><dd>{texts[i]}</dd></div>)}
          {a.same_scene_reason && a.same_scene === "yes" && <div><dt className="font-semibold">Mesmo lugar ou objeto</dt><dd>{a.same_scene_reason}</dd></div>}
        </dl>
      </Card>
      <Bullets section="igual" title="Continua igual" icon={<CheckCircle2 size={16} className="text-ok" />} items={a.unchanged} />
      <Bullets section="captura" title="Diferenças só de captura" icon={<Camera size={16} className="text-muted" />} help={<InfoTip term="capture" />} items={a.capture_differences} />
      <Bullets section="limites" title="O que não dá para afirmar" icon={<AlertTriangle size={16} className="text-warn" />} items={a.limitations} />
    </div>
  );
}

function Bullets({ section, title, icon, help, items }: { section: string; title: string; icon: ReactNode; help?: ReactNode; items: string[] }) {
  if (!items.length) return null;
  return <Card section={section} title={<>{icon}{title}</>} help={help}><ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed">{items.map((i) => <li key={i}>{i}</li>)}</ul></Card>;
}
