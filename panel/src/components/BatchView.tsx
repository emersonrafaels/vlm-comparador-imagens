import { AlertTriangle, ArrowUpRight, ChevronRight, ClipboardList, Eye, FileSpreadsheet, FolderOpen, GitCompareArrows, Loader2, Play, Plus, RefreshCw, RotateCcw, Search, Trash2, XCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, fileUrl, resultsUrl, type AppSettings, type Batch, type BatchItem, type BatchStatus, type BatchSummary, type Service } from "../api";
import { SERVICE, SERVICES, brl, modelName, plural, stageLabels, when } from "../format";
import { LiveBar, LivePanel, isFinished, isRunning, useProgress } from "./BatchLive";
import { NewBatch } from "./NewBatch";
import { LevelBadge, ServiceBadge, rated } from "./ResultTab";
import { RoundCompare } from "./RoundCompare";
import { InfoBox } from "./ui/InfoBox";
import { SectionToggle, ToggleAll, useSection } from "./ui/Section";
import { InfoTip, Tooltip } from "./ui/Tooltip";

const POLL_MS = 1500;
const STATUS: Record<BatchStatus, string> = { receiving: "Envio incompleto", running: "Em andamento", stopping: "Parando", done: "Concluído", canceled: "Interrompido", interrupted: "Parou no meio" };
const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const failedGroups = (i: BatchItem) => i.result?.groups.filter((g) => g.error).length ?? 0;

type Filter = "all" | Service | "error" | "review" | "waiting";
const matches = (i: BatchItem, f: Filter) =>
  f === "all" || (f === "error" ? i.status === "error" : f === "waiting" ? i.status === "queued" || i.status === "running" : f === "review" ? !!i.result?.review.length : i.result?.service === f);

interface Props {
  config: AppSettings;
  models: { main: string; fast: string };
  /** rodada aberta, "new" para criar um backtest, null = a mais recente. Com "/nova" ou "/comparar" no fim, abre essa tela */
  focus: string | null;
  setFocus: (id: string | null) => void;
  openComparison: (id: string, run?: string) => void;
  /** a lista mudou: o topo mostra o andamento em todas as seções */
  listed: (l: BatchSummary[]) => void;
}

/** Backtests: PDFs e pastas de fotos analisados de uma vez, em uma ou mais rodadas, com a execução ao vivo e a base em Excel. */
export function BatchView({ config, models, focus, setFocus, openComparison, listed }: Props) {
  const [list, setList] = useState<BatchSummary[] | null>(null);
  const [error, setError] = useState("");
  const reload = useCallback(() => api.batches().then((l) => { setList(l); listed(l); setError(""); return l; }).catch((e) => { setError((e as Error).message); return null; }), [listed]);
  useEffect(() => { reload(); }, [reload]);
  const [asked, screen] = (focus ?? "").split("/");
  const id = focus === "new" ? null : asked || list?.[0]?.id || null;
  const now = list?.find((b) => b.id === id), rounds = (list ?? []).filter((b) => b.group === now?.group).sort((a, b) => a.round - b.round);
  const groups = useMemo(() => {
    const by = new Map<string, BatchSummary[]>();
    for (const b of list ?? []) by.set(b.group, [...(by.get(b.group) ?? []), b]);
    return [...by.values()].map((l) => l.sort((a, b) => b.round - a.round));
  }, [list]);
  const active = list?.find(isRunning);
  const creating = focus === "new" || (!!list && !id);
  // a rodada aberta já atualiza a lista; nas outras telas, quem roda em segundo plano é acompanhado daqui
  const unseen = !!active && (creating || !!screen || active.id !== id);
  useEffect(() => {
    if (!unseen) return;
    const t = window.setInterval(reload, 3000);
    return () => window.clearInterval(t);
  }, [unseen, reload]);

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] md:grid-cols-[300px_minmax(0,1fr)] md:grid-rows-1">
      <aside data-tour="batches" aria-label="Backtests" className="flex max-h-[32vh] min-h-0 flex-col border-b border-line bg-sheet md:max-h-none md:border-b-0 md:border-r">
        <div className="space-y-2.5 border-b border-line px-4 py-3">
          <h2 className="font-semibold">Backtests <span className="font-normal tabular-nums text-muted">{list ? groups.length : ""}</span></h2>
          <button type="button" onClick={() => setFocus("new")} aria-current={creating ? "true" : undefined} className={`flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${creating ? "bg-blueprint-soft text-blueprint" : "bg-blueprint text-white hover:bg-[#1d44a0]"}`}><Plus size={16} /> Novo backtest</button>
        </div>
        <ul className="min-h-0 flex-1 divide-y divide-line/70 overflow-y-auto">
          {list && !list.length && <li className="px-4 py-6 text-center text-sm text-muted">Seus backtests aparecem aqui.</li>}
          {groups.map((g) => g.length === 1 ? (
            <li key={g[0].id}><Entry b={g[0]} on={id === g[0].id} open={setFocus}>
              <span className="line-clamp-2 font-semibold leading-snug [overflow-wrap:anywhere]">{g[0].title}</span>
              <span className="mt-0.5 block text-[12px] text-muted">{plural(g[0].n_items, "relatório")} · {when(g[0].created_at)}</span>
            </Entry></li>
          ) : (
            <li key={g[0].group}>
              <p className="px-4 pt-3 text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{g[0].title}</p>
              <p className="px-4 pb-1 pt-0.5 text-[12px] text-muted">{plural(g[0].n_items, "relatório")}, {plural(g.length, "rodada")}</p>
              <ul className="pb-2">{g.map((b) => <li key={b.id}><Entry b={b} on={id === b.id} open={setFocus} small>
                <span className="flex items-baseline gap-2"><b className="whitespace-nowrap font-semibold">Rodada {b.round}</b><span className="min-w-0 truncate text-[12px] text-muted" title={when(b.created_at)}>{b.mode === "simulated" ? "modo simulado" : modelName(b.main_model)}</span></span>
              </Entry></li>)}</ul>
            </li>
          ))}
        </ul>
      </aside>
      <main className="grade min-h-0 overflow-y-auto">
        {error && <p role="alert" className="m-6 text-sm text-bad">{error}</p>}
        {creating ? <NewBatch key="new" config={config} models={models} active={active} created={(x) => { reload(); setFocus(x); }} cancel={list?.length ? () => setFocus(null) : undefined} />
          : id && screen === "nova" ? <NewRound key={`${id}/nova`} id={id} config={config} models={models} active={active} created={(x) => { reload(); setFocus(x); }} cancel={() => setFocus(id)} />
          : id && screen === "comparar" && rounds.length > 1 ? <RoundCompare key={`${now!.group}/comparar`} rounds={rounds} back={() => setFocus(id)} openComparison={openComparison} />
          : id ? <Detail key={id} id={id} config={config} rounds={rounds} setFocus={setFocus} changed={reload} removed={() => reload().then(() => setFocus(rounds.filter((r) => r.id !== id).pop()?.id ?? null))} openComparison={openComparison} />
          : !error && <div className="flex h-full items-center justify-center text-muted"><Loader2 className="animate-spin" /></div>}
      </main>
    </div>
  );
}

/** Uma rodada na lista lateral, com a faixa dos pareceres e a situação. */
function Entry({ b, on, open, small, children }: { b: BatchSummary; on: boolean; open: (id: string) => void; small?: boolean; children: ReactNode }) {
  return (
    <button type="button" onClick={() => open(b.id)} aria-current={on ? "true" : undefined} className={`w-full border-l-4 px-3 text-left text-sm transition-colors ${small ? "py-1.5" : "py-3"} ${on ? "border-blueprint bg-blueprint-soft/60" : "border-transparent hover:bg-paper/60"}`}>
      {children}
      <span className="mt-1.5 flex items-center gap-2 text-[12px] text-muted">
        <span className="flex-1"><Split services={b.services} errors={b.n_errors} total={b.n_items} /></span>
        {isRunning(b) ? <span className="flex items-center gap-1 font-medium tabular-nums text-blueprint"><Loader2 size={12} className="animate-spin" />{b.n_done + b.n_errors}/{b.n_items}</span> : b.status !== "done" ? <span className="font-medium text-warn">{STATUS[b.status]}</span> : null}
      </span>
    </button>
  );
}

/** Os passos do envio, a partir de uma rodada que já existe. */
function NewRound({ id, ...props }: { id: string; config: AppSettings; models: Props["models"]; active?: BatchSummary; created: (id: string) => void; cancel: () => void }) {
  const [source, setSource] = useState<Batch | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { api.batch(id).then(setSource).catch((e) => setError((e as Error).message)); }, [id]);
  return source ? <NewBatch source={source} {...props} /> : <div className="flex h-full items-center justify-center p-6 text-muted">{error || <Loader2 className="animate-spin" />}</div>;
}

/** Faixa com a parte da rodada em cada parecer; o que falta fica em branco. */
function Split({ services, errors, total, height = 6 }: { services: Partial<Record<Service, number>>; errors: number; total: number; height?: number }) {
  const parts = [...SERVICES.map((s) => ({ key: s as string, n: services[s] ?? 0, color: SERVICE[s].mark, label: SERVICE[s].label })), { key: "error", n: errors, color: "#12233f", label: "Com falha" }].filter((p) => p.n);
  return (
    <span role="img" aria-label={parts.map((p) => `${p.label}: ${p.n}`).join(", ") || "Nada analisado ainda"} className="flex w-full gap-0.5 overflow-hidden rounded-full bg-paper" style={{ height }}>
      {parts.map((p) => <i key={p.key} title={`${p.label}: ${p.n}`} className="block h-full" style={{ width: `${(100 * p.n) / Math.max(1, total)}%`, background: p.color }} />)}
    </span>
  );
}

function Detail({ id, config, rounds, setFocus, changed, removed, openComparison }: { id: string; config: AppSettings; rounds: BatchSummary[]; setFocus: (id: string) => void; changed: () => void; removed: () => void; openComparison: (id: string, run?: string) => void }) {
  const [batch, setBatch] = useState<Batch | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const request = useSection("lote-pedido"), tilesSection = useSection("lote-parecer"), reports = useSection("lote-relatorios", true), rows = useSection("lote-grupos");
  const [flipped, setFlipped] = useState<Set<string>>(new Set()); // linhas ao contrário das demais
  useEffect(() => setFlipped(new Set()), [rows.open]);
  const load = useCallback(() => api.batch(id).then((b) => { setBatch(b); setError(""); }).catch((e) => setError((e as Error).message)), [id]);
  useEffect(() => { load(); }, [load]);
  const running = isRunning(batch);
  const { progress, all, setAll } = useProgress(id, running);
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => { load(); changed(); }, POLL_MS);
    return () => { window.clearInterval(t); changed(); };
  }, [running, load, changed]);

  const list = useMemo(() => (batch?.items ?? []).map((item, k) => ({ item, n: k + 1 })).filter(({ item: i }) => matches(i, filter) && (!q || norm(`${i.folder} ${i.file} ${i.result?.headline ?? ""} ${i.result?.pending.join(" ") ?? ""} ${i.error ?? ""}`).includes(norm(q)))), [batch, filter, q]);
  if (!batch) return <div className="flex h-full items-center justify-center p-6 text-muted">{error || <Loader2 className="animate-spin" />}</div>;

  const act = async (action: "start" | "retry" | "cancel") => {
    setBusy(true); setError("");
    try { setBatch(await api.runBatch(id, action)); changed(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!window.confirm(rounds.length > 1 ? `Apagar a rodada ${batch.round} de "${batch.title}" e as análises dela? As fotos e as outras rodadas continuam. Não dá para desfazer.` : `Apagar "${batch.title}", com ${plural(batch.items.length, "relatório")}, as fotos e as análises? Não dá para desfazer.`)) return;
    try { await api.removeBatch(id); removed(); } catch (e) { setError((e as Error).message); }
  };
  const count = (f: Filter) => batch.items.filter((i) => matches(i, f)).length;
  const finished = batch.items.filter(isFinished).length, cost = batch.items.reduce((s, i) => s + i.cost_brl, 0);
  const failures = batch.items.filter((i) => !i.refused && (i.status === "error" || failedGroups(i))).length, waiting = count("waiting");
  const services = Object.fromEntries(SERVICES.map((s) => [s, count(s)])) as Record<Service, number>;
  const tiles: { id: Filter; label: string; color: string; always?: boolean }[] = [
    { id: "all", label: "Relatórios", color: "#2450b8", always: true },
    ...SERVICES.map((s) => ({ id: s as Filter, label: SERVICE[s].label, color: SERVICE[s].mark, always: s !== "not_applicable" })),
    { id: "review", label: "Para conferir", color: "#a66d07", always: true },
    { id: "error", label: "Com falha", color: "#12233f" },
  ];
  const unread = batch.items.some((i) => !i.comparison_id && (i.status === "queued" || i.status === "running")), none = !batch.items.some((i) => i.comparison_id);
  const noRound = running ? "Espere esta rodada terminar" : unread ? "Ainda há arquivos por ler: continue a rodada até o fim antes" : none ? "Nenhum relatório pôde ser lido" : "";
  const secondary = "flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-sheet px-3 py-1.5 text-sm font-medium hover:border-blueprint hover:text-blueprint disabled:opacity-50";

  return (
    <div className="mx-auto max-w-[1280px] space-y-5 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <p className="text-sm text-muted">{rounds.length > 1 && <b className="font-semibold text-ink">Rodada {batch.round} de {rounds.length} · </b>}{when(batch.created_at)} · {batch.mode === "api" ? modelName(batch.main_model) : "modo simulado"}{batch.mode === "api" && ` · ${brl(cost)}`}</p>
          <h2 className="largo flex items-start gap-2 text-[26px] font-bold leading-tight"><span className="min-w-0 [overflow-wrap:anywhere]">{batch.title}</span>
            <Tooltip content={rounds.length > 1 ? "Apagar só esta rodada" : "Apagar o backtest e os relatórios dele"}><button type="button" onClick={remove} aria-label={rounds.length > 1 ? "Apagar esta rodada" : "Apagar o backtest"} className="mt-1 rounded-md p-1 text-muted hover:bg-[#f8e4e2] hover:text-bad"><Trash2 size={18} /></button></Tooltip></h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ToggleAll />
          {!running && waiting > 0 && <button type="button" disabled={busy} onClick={() => act("start")} className="flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-blueprint px-3 py-1.5 text-sm font-semibold text-white shadow-sm hover:bg-[#1d44a0] disabled:opacity-50"><Play size={15} />{finished ? `Continuar (${waiting})` : `Analisar ${plural(waiting, "relatório")}`}</button>}
          {!running && failures > 0 && <Tooltip content={batch.refresh ? "Esta rodada não usa respostas guardadas: os grupos que já estavam prontos nesses relatórios são chamados e pagos de novo" : "Só o que falhou é chamado de novo"}><button type="button" disabled={busy} onClick={() => act("retry")} className={secondary}><RotateCcw size={15} /> Repetir {plural(failures, "que falhou", "que falharam")}</button></Tooltip>}
          {batch.status !== "receiving" && <Tooltip content={noRound || "Os mesmos relatórios com outro pedido ou outro modelo"}><button type="button" data-tour="batch-round" disabled={!!noRound} onClick={() => setFocus(`${id}/nova`)} className={`${secondary} disabled:pointer-events-none`}><RefreshCw size={15} /> Nova rodada</button></Tooltip>}
          {rounds.length > 1 && <button type="button" onClick={() => setFocus(`${id}/comparar`)} className={secondary}><GitCompareArrows size={15} /> Comparar rodadas</button>}
          {finished > 0 && <a data-tour="batch-export" href={resultsUrl(id)} download className={`${waiting ? secondary : "flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-ok px-3 py-1.5 text-sm font-semibold text-white shadow-sm hover:bg-[#1b5f3f]"}`}><FileSpreadsheet size={15} /> Baixar base{waiting ? " parcial" : ""} (Excel)</a>}
        </div>
      </div>
      {error && <p role="alert" className="flex items-center gap-2 rounded-lg border border-bad/30 bg-[#fbefed] px-3 py-2 text-sm text-bad"><XCircle size={16} />{error}</p>}
      {batch.mode === "simulated" && <InfoBox tone="tip" title="Modo simulado">Nenhum modelo analisou as imagens: pareceres e textos são de demonstração.</InfoBox>}
      {batch.status === "interrupted" && <InfoBox tone="tip" title="A execução parou no meio">O programa foi encerrado durante a análise. O que ficou pronto está salvo; continue para analisar o resto.</InfoBox>}
      {batch.status === "receiving" && <InfoBox tone="tip" title="O envio não terminou">Só {plural(batch.items.length, "relatório chegou", "relatórios chegaram")} ao servidor, e pode faltar alguma foto. Analise assim mesmo ou apague o backtest e envie de novo.</InfoBox>}

      {running && <LiveBar batch={batch} progress={progress} busy={busy} stop={() => act("cancel")} />}
      {progress && progress.attempt > 0 && <LivePanel batch={batch} progress={progress} all={all} setAll={setAll} />}

      <section className={`rounded-xl border border-line bg-sheet px-5 ${request.open ? "py-4" : "py-3.5"}`}>
        <h3 className="flex font-semibold"><SectionToggle section={request}>Pedido</SectionToggle></h3>
        <p {...request.body} className="mt-2 whitespace-pre-line text-sm leading-relaxed">{batch.prompt}</p>
      </section>

      <section data-tour="batch-tiles">
        <h3 className="mb-2 flex items-center gap-1.5 font-semibold"><SectionToggle section={tilesSection}>Serviço executado?</SectionToggle><InfoTip term="service" /></h3>
        <Split services={services} errors={count("error")} total={batch.items.length} height={10} />
        <div {...tilesSection.body} role="group" aria-label="Filtrar os relatórios" className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:[grid-template-columns:repeat(auto-fit,minmax(130px,1fr))]">
          {tiles.map((t) => {
            const n = count(t.id);
            if (!t.always && !n) return null;
            const on = filter === t.id;
            return (
              <button key={t.id} type="button" aria-pressed={on} onClick={() => setFilter(on ? "all" : t.id)} className={`rounded-xl border bg-sheet px-3.5 py-3 text-left transition-colors ${on ? "border-blueprint ring-2 ring-blueprint/25" : "border-line hover:border-blueprint/50"}`}>
                <span className="largo block text-2xl font-bold leading-none tabular-nums">{n}</span>
                <span className="mt-1.5 flex items-center gap-1.5 text-[13px] leading-tight text-muted"><i className="size-2.5 shrink-0 rounded-full" style={{ background: t.color }} />{t.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section data-tour="batch-items" className="overflow-hidden rounded-xl border border-line bg-sheet">
        <div className={`flex flex-wrap items-center gap-3 px-4 py-3 ${reports.open ? "border-b border-line" : ""}`}>
          <h3 className="mr-auto flex font-semibold"><SectionToggle section={reports}><span>{filter === "all" ? "Relatórios" : tiles.find((t) => t.id === filter)?.label ?? "Na fila"} <span className="font-normal tabular-nums text-muted">{list.length}</span></span></SectionToggle></h3>
          {reports.open && <>
          {finished > 0 && <button type="button" onClick={() => { rows.toggle(); setFlipped(new Set()); }} aria-expanded={rows.open} className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[13px] font-medium text-muted hover:bg-paper hover:text-blueprint"><ChevronRight size={15} className={`transition-transform ${rows.open ? "rotate-90" : ""}`} />{rows.open ? "Recolher os grupos" : "Expandir os grupos"}</button>}
          <label className="flex w-full items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-sm focus-within:border-blueprint sm:w-72"><Search size={15} className="text-muted" /><span className="sr-only">Buscar relatório</span>
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Arquivo, conclusão ou pendência" className="min-w-0 flex-1 bg-transparent outline-none" /></label>
          </>}
        </div>
        <ul {...reports.body} className="divide-y divide-line/70">
          {!list.length && <li className="px-4 py-8 text-center text-sm text-muted">Nenhum relatório aqui.</li>}
          {list.map(({ item, n }) => (
            <Row key={item.id} n={n} item={item} open={rows.open !== flipped.has(item.id)} toggle={() => setFlipped((s) => { const x = new Set(s); if (!x.delete(item.id)) x.add(item.id); return x; })} view={() => item.comparison_id && openComparison(item.comparison_id, item.run_id ?? undefined)} />
          ))}
        </ul>
      </section>
      <p className="text-[13px] text-muted">O modelo pode errar: confira as fotos antes de decidir. Se um grupo saiu errado, abra o relatório e use Analisar de novo; a linha e a base são atualizadas.{config.mode !== batch.mode && " Esta rodada foi feita em outro modo (simulado ou API) e não pode continuar, mas dá para criar uma nova."}</p>
    </div>
  );
}

/** Uma linha por relatório; aberta, mostra cada local comparado. */
function Row({ n, item, open, toggle, view }: { n: number; item: BatchItem; open: boolean; toggle: () => void; view: () => void }) {
  const r = item.result, first = r?.groups[0]?.thumbs ?? [], failed = failedGroups(item);
  const photo = (t: string) => fileUrl(item.comparison_id!, "images", t);
  return (
    <li>
      <div className="flex items-start gap-3 px-3 py-3 sm:px-4">
        <button type="button" disabled={!r} onClick={toggle} aria-expanded={open} aria-label={`${open ? "Fechar" : "Ver"} os grupos de ${item.file}`} className="mt-3 rounded-md p-0.5 text-muted hover:bg-paper hover:text-ink disabled:invisible"><ChevronRight size={18} className={`transition-transform ${open ? "rotate-90" : ""}`} /></button>
        <span className="hidden h-12 w-24 shrink-0 gap-px overflow-hidden rounded-md border border-line bg-paper sm:flex">
          {first.length > 0 && [first[0], first[first.length - 1]].map((t, i) => <img key={i} src={photo(t)} alt="" loading="lazy" className="h-full w-0 flex-1 object-cover" />)}
        </span>
        <div className="min-w-0 flex-1 text-sm">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            {item.comparison_id && (r || item.status === "error") ? <button type="button" onClick={view} className="min-w-0 text-left font-semibold [overflow-wrap:anywhere] hover:text-blueprint hover:underline">{n}. {item.file}</button> : <b className="min-w-0 font-semibold [overflow-wrap:anywhere]">{n}. {item.file}</b>}
            {r && (rated(r.service) ? <ServiceBadge service={r.service} /> : r.change_level && <LevelBadge level={r.change_level} />)}
            {item.status === "running" && <span className="flex items-center gap-1 text-[13px] font-medium text-blueprint"><Loader2 size={13} className="animate-spin" /> analisando</span>}
            {item.status === "queued" && <span className="text-[13px] text-muted">na fila</span>}
            {!!r?.review.length && <Tooltip content={<ul className="list-disc pl-4">{r.review.map((x) => <li key={x}>{x}</li>)}</ul>}><span className="flex cursor-help items-center gap-1 text-[12px] font-semibold text-warn"><Eye size={14} /> conferir</span></Tooltip>}
          </div>
          {!r && item.photos.length > 0 && <p className="text-[12px] text-muted">{plural(item.photos.length, "foto")}</p>}
          {item.folder && <p className="truncate text-[12px] text-muted"><FolderOpen size={12} className="mr-1 inline" />{item.folder}</p>}
          {item.status === "error" && <p className="mt-0.5 flex items-start gap-1.5 text-bad"><AlertTriangle size={14} className="mt-0.5 shrink-0" />{item.error}</p>}
          {r && <p className={`mt-0.5 leading-snug ${open ? "" : "line-clamp-2"}`}>{r.headline}</p>}
          {r && (
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-muted">
              <span>{plural(r.groups.length, "grupo")}</span><span>{plural(r.n_changes, "mudança")}</span><span>{plural(item.n_images, "foto")}{item.n_unpaired > 0 && `, ${item.n_unpaired} fora dos grupos`}</span>
              {r.pending.length > 0 && <span className="flex items-center gap-1 font-semibold text-warn"><ClipboardList size={13} />{plural(r.pending.length, "pendência")}</span>}
              {failed > 0 && <span className="font-semibold text-bad">{plural(failed, "grupo com falha", "grupos com falha")}</span>}
            </p>
          )}
        </div>
        {item.comparison_id && r && <button type="button" onClick={view} className="hidden shrink-0 items-center gap-1 self-center rounded-lg border border-line px-2.5 py-1.5 text-[13px] font-medium hover:border-blueprint hover:text-blueprint md:flex">Abrir <ArrowUpRight size={14} /></button>}
      </div>
      {open && r && (
        <ul className="grid gap-3 border-t border-line/70 bg-paper/50 px-4 py-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,290px),1fr))] sm:pl-14">
          {r.groups.map((g) => (
            <li key={g.n} className="overflow-hidden rounded-xl border border-line bg-sheet text-sm">
              <div className="flex h-24 gap-px bg-line">{g.thumbs.map((t, i) => <img key={i} src={photo(t)} alt={stageLabels(g.thumbs.length)[i]} loading="lazy" className="h-full w-0 flex-1 object-cover" />)}</div>
              <div className="space-y-1.5 p-3">
                <p className="font-semibold leading-snug">{r.groups.length > 1 && `${g.n}. `}{g.subject || "Fotos comparadas"}</p>
                {g.error ? <p className="text-bad">{g.error}</p> : <p className="flex flex-wrap items-center gap-2 text-[12px] text-muted">{rated(g.service) ? <ServiceBadge service={g.service} /> : g.change_level && <LevelBadge level={g.change_level} />}{plural(g.n_changes, "mudança")}</p>}
                {g.service_reason && <p className="text-[13px] leading-snug">{g.service_reason}</p>}
                {g.pending.length > 0 && <ul className="list-disc space-y-0.5 pl-4 text-[13px] leading-snug marker:text-warn">{g.pending.map((x) => <li key={x}>{x}</li>)}</ul>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
