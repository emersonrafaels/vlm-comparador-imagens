import { AlertTriangle, ArrowLeftRight, ArrowRight, Camera, CheckCircle2, Crosshair, EyeOff, Link2Off, Loader2, MessageSquareText, XCircle } from "lucide-react";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { fileUrl, type Change, type ChangeKind, type ComparisonDetail, type ImageItem, type PairResult, type Run } from "../api";
import { BASIS, CONFIDENCE, KIND, LEVEL, RELEVANCE, imageTitle, plural } from "../format";
import { InfoBox } from "./ui/InfoBox";
import type { LightboxItem } from "./ui/Lightbox";
import { Card } from "./ui/Panel";
import { InfoTip, Tooltip } from "./ui/Tooltip";
import { Num, Viewer } from "./Viewer";

interface Props {
  comparison: ComparisonDetail;
  run: Run;
  openPhoto: (items: LightboxItem[], index: number) => void;
  /** analisa de novo com o antes e o depois deste par trocados */
  swapPair: (n: number) => void;
  busy: boolean;
}

/** Resultado de uma análise: a conclusão do conjunto, os pares e, do par aberto, a resposta, o comparador e as mudanças. */
export function ResultTab({ comparison, run, openPhoto, swapPair, busy }: Props) {
  const images = useMemo(() => new Map(comparison.images.map((i) => [i.id, i])), [comparison]);
  const [open, setOpen] = useState(1);
  const pair = run.pairs.find((p) => p.n === open) ?? run.pairs[0];
  const goTo = (n: number) => {
    setOpen(n);
    document.getElementById("pares")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  return (
    <div className="space-y-5">
      {run.warnings.map((w) => <InfoBox key={w} tone="tip">{w}</InfoBox>)}
      {run.synthesis && <SynthesisCard run={run} goTo={goTo} />}
      {run.pairs.length > 1 && <PairStrip comparison={comparison} run={run} images={images} open={pair?.n ?? 1} setOpen={setOpen} />}
      {pair && <PairView key={`${run.id}-${pair.n}`} comparison={comparison} pair={pair} images={images} single={run.pairs.length === 1} swap={() => swapPair(pair.n)} busy={busy} />}
      {run.unpaired.length > 0 && (
        <Card title={`Imagens sem par (${run.unpaired.length})`} sub="Não entraram em nenhuma comparação. Para incluí-las, forme os pares à mão na aba Imagens e pedido.">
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
  const s = run.synthesis!;
  return (
    <section data-tour="synthesis" className="rounded-xl border border-line border-l-4 border-l-blueprint bg-sheet p-5">
      <p className="flex items-center gap-1.5 text-[13px] text-muted">Conclusão do conjunto <InfoTip term="synthesis" /></p>
      <h3 className="largo mt-0.5 text-xl font-bold leading-snug">{s.headline}</h3>
      <p className="mt-2 whitespace-pre-line leading-relaxed">{s.prompt_answer}</p>
      {s.key_points.length > 0 && (
        <ul className="mt-4 space-y-2 border-t border-line pt-3 text-sm">
          {s.key_points.map((k, i) => (
            <li key={i} className="flex items-start gap-2.5">
              <Tooltip content={`Relevância ${RELEVANCE[k.relevance].label.toLowerCase()}`}><i className="mt-1.5 size-2.5 shrink-0 rounded-full" style={{ background: RELEVANCE[k.relevance].color }} /></Tooltip>
              <span className="flex-1">{k.text}</span>
              <span className="flex shrink-0 flex-wrap gap-1">
                {k.pairs.map((n) => <button key={n} type="button" onClick={() => goTo(n)} className="rounded-full bg-blueprint-soft px-2 text-[12px] font-semibold text-blueprint hover:bg-[#d3defa]">par {n}</button>)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {s.attention.length > 0 && (
        <InfoBox tone="tip" className="mt-4" title="Pontos de atenção"><ul className="list-disc pl-4">{s.attention.map((a) => <li key={a}>{a}</li>)}</ul></InfoBox>
      )}
    </section>
  );
}

/** Faixa com um cartão por par: miniaturas, assunto e tamanho da mudança. */
function PairStrip({ comparison, run, images, open, setOpen }: { comparison: ComparisonDetail; run: Run; images: Map<string, ImageItem>; open: number; setOpen: (n: number) => void }) {
  const thumb = (id: string) => { const i = images.get(id); return i ? fileUrl(comparison.id, "images", i.file) : ""; };
  return (
    <section id="pares" data-tour="pairs" className="scroll-mt-4">
      <h3 className="mb-2 flex items-center gap-1.5 font-semibold">Pares comparados ({run.pairs.length}) <InfoTip term="pair" /></h3>
      <ul className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(215px,1fr))]">
        {run.pairs.map((p) => {
          const a = p.analysis;
          return (
            <li key={p.n}>
              <button type="button" aria-pressed={open === p.n} onClick={() => setOpen(p.n)}
                className={`h-full w-full overflow-hidden rounded-xl border bg-sheet text-left transition-colors ${open === p.n ? "border-blueprint ring-2 ring-blueprint/25" : "border-line hover:border-blueprint/50"}`}>
                <span className="grid h-20 grid-cols-2 gap-px bg-line">
                  <img src={thumb(p.spec.before)} alt="Antes" loading="lazy" className="size-full min-h-0 object-cover" /><img src={thumb(p.spec.after)} alt="Depois" loading="lazy" className="size-full min-h-0 object-cover" />
                </span>
                <span className="block px-3 py-2 text-sm">
                  <span className="line-clamp-2 font-medium leading-snug">{p.n}. {p.spec.subject || imageTitle(images.get(p.spec.before)!)}</span>
                  <span className="mt-1 flex items-center gap-2 text-[12px] text-muted">
                    {a ? <><LevelBadge level={a.change_level} />{plural(a.changes.length, "mudança")}</>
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

function PairView({ comparison, pair, images, single, swap, busy }: { comparison: ComparisonDetail; pair: PairResult; images: Map<string, ImageItem>; single: boolean; swap: () => void; busy: boolean }) {
  const [selected, setSelected] = useState<number | null>(null);
  const [zoomRequest, setZoomRequest] = useState(0);
  const viewer = useRef<HTMLDivElement>(null);
  const before = images.get(pair.spec.before), after = images.get(pair.spec.after);
  const show = useCallback((n: number) => {
    setSelected(n);
    setZoomRequest((v) => v + 1);
    viewer.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, []);
  // clique numa marcação: destaca a mudança e a traz para a vista na lista
  const pick = useCallback((n: number | null) => {
    setSelected(n);
    if (n !== null) document.getElementById(`mudanca-${pair.n}-${n}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [pair.n]);
  if (!before || !after) return null;
  const a = pair.analysis;
  return (
    <div className="space-y-5">
      {!single && (
        <h3 className="largo text-lg font-bold leading-tight">Par {pair.n}{pair.spec.subject && `: ${pair.spec.subject}`}
          <span className="block text-[13px] font-normal text-muted [font-stretch:100%]">{imageTitle(before)} → {imageTitle(after)} · par formado {BASIS[pair.spec.basis] ?? pair.spec.basis}{pair.spec.confidence && `, confiança ${CONFIDENCE[pair.spec.confidence]}`}</span>
        </h3>
      )}
      {pair.status === "error" && (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-bad/30 bg-[#fbefed] px-4 py-3 text-sm"><XCircle size={18} className="mt-0.5 shrink-0 text-bad" /><span><b>Este par não foi analisado.</b> {pair.error}</span></div>
      )}
      {(pair.status === "queued" || pair.status === "running") && (
        <div className="flex items-center gap-2.5 rounded-xl border border-line bg-sheet px-4 py-3 text-sm text-muted"><Loader2 size={17} className="animate-spin text-blueprint" />{pair.status === "running" ? "O modelo está comparando as duas imagens. Enquanto isso, use o comparador abaixo." : "Este par está na fila."}</div>
      )}
      {a && (
        <section data-tour="answer" className="rounded-xl border border-line bg-sheet p-5">
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <LevelBadge level={a.change_level} /><InfoTip term="level" />
            <span className="text-muted">{plural(a.changes.length, "mudança encontrada", "mudanças encontradas")}</span>
          </div>
          <div className="mt-3 flex items-start gap-3">
            <MessageSquareText size={19} className="mt-1 shrink-0 text-blueprint" aria-hidden />
            <p className="whitespace-pre-line text-[16px] leading-relaxed">{a.prompt_answer}</p>
          </div>
          {a.summary && a.summary !== a.prompt_answer && <p className="mt-3 border-t border-line pt-3 text-sm leading-relaxed text-ink/80"><b className="text-ink">Resumo.</b> {a.summary}</p>}
          {(a.same_scene === "no" || a.same_scene === "partial") && (
            <InfoBox tone="warn" className="mt-4" title={a.same_scene === "no" ? "As imagens parecem ser de lugares ou objetos diferentes" : "As imagens só coincidem em parte"}>{a.same_scene_reason}</InfoBox>
          )}
          {a.order_plausible === "no" && (
            <InfoBox tone="warn" className="mt-4" title="A ordem parece invertida">
              {a.order_reason}{" "}
              <button type="button" disabled={busy} onClick={swap} className="inline-flex items-center gap-1 font-semibold text-blueprint hover:underline disabled:opacity-50"><ArrowLeftRight size={14} /> Trocar antes e depois e analisar de novo</button>
            </InfoBox>
          )}
        </section>
      )}
      <div ref={viewer} className="scroll-mt-4"><Viewer comparisonId={comparison.id} before={before} after={after} pair={pair} selected={selected} onSelect={pick} zoomRequest={zoomRequest} /></div>
      {a && <Changes pairN={pair.n} changes={a.changes} selected={selected} setSelected={setSelected} show={show} />}
      {a && <Details pair={pair} />}
    </div>
  );
}

function Changes({ pairN, changes, selected, setSelected, show }: { pairN: number; changes: Change[]; selected: number | null; setSelected: (n: number | null) => void; show: (n: number) => void }) {
  const [kind, setKind] = useState<ChangeKind | null>(null);
  const kinds = (Object.keys(KIND) as ChangeKind[]).filter((k) => changes.some((c) => c.kind === k));
  const list = changes.filter((c) => !kind || c.kind === kind);
  return (
    <section data-tour="changes">
      <div className="mb-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h3 className="font-semibold">Mudanças ({changes.length})</h3>
        {kinds.length > 1 && (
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
      {!changes.length && <p className="flex items-center gap-2 rounded-xl border border-line bg-sheet px-4 py-3 text-sm"><CheckCircle2 size={17} className="text-ok" />Nenhuma mudança real entre as duas imagens.</p>}
      <ul className="grid items-start gap-3 lg:grid-cols-2">
        {list.map((c) => {
          const on = selected === c.n, k = KIND[c.kind], placed = !!(c.before_box || c.after_box);
          return (
            <li key={c.n} id={`mudanca-${pairN}-${c.n}`} className={`scroll-m-4 rounded-xl border bg-sheet p-4 transition-colors ${on ? "border-blueprint ring-2 ring-blueprint/25" : "border-line"}`}>
              <div className="flex items-start gap-3">
                <Num n={c.n} color={k.color} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <h4 className="font-semibold leading-snug">{c.title}</h4>
                    <span className="rounded-full px-2 py-px text-[11px] font-semibold" style={{ background: k.soft, color: k.color }}>{k.label}</span>
                  </div>
                  <p className="mt-1 text-sm leading-relaxed">{c.description}</p>
                  {(c.before_state || c.after_state) && (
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
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Details({ pair }: { pair: PairResult }) {
  const a = pair.analysis!;
  return (
    <div className="grid items-start gap-3 lg:grid-cols-2">
      <Card title="O que cada imagem mostra">
        <dl className="space-y-2 text-sm leading-relaxed">
          <div><dt className="font-semibold">Antes</dt><dd>{a.before_description}</dd></div>
          <div><dt className="font-semibold">Depois</dt><dd>{a.after_description}</dd></div>
          {a.same_scene_reason && a.same_scene === "yes" && <div><dt className="font-semibold">Mesmo lugar ou objeto</dt><dd>{a.same_scene_reason}</dd></div>}
        </dl>
      </Card>
      <Bullets title="Continua igual" icon={<CheckCircle2 size={16} className="text-ok" />} items={a.unchanged} />
      <Bullets title="Diferenças só de captura" icon={<Camera size={16} className="text-muted" />} help={<InfoTip term="capture" />} items={a.capture_differences} />
      <Bullets title="O que não dá para afirmar" icon={<AlertTriangle size={16} className="text-warn" />} items={a.limitations} />
    </div>
  );
}

function Bullets({ title, icon, help, items }: { title: string; icon: ReactNode; help?: ReactNode; items: string[] }) {
  if (!items.length) return null;
  return <Card title={<>{icon}{title}</>} help={help}><ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed">{items.map((i) => <li key={i}>{i}</li>)}</ul></Card>;
}
