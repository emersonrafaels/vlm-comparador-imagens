import { ArrowLeft, BarChart3, BookOpen, ChevronLeft, ChevronRight, Compass, Cpu, FlaskConical, FolderOpen, HelpCircle, Images, Loader2, Megaphone, RotateCcw, ScanSearch, Sparkles, SquareSplitHorizontal, StopCircle, Trash2, Wifi, WifiOff, X, XCircle, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, type AppSettings, type Batch, type BatchSummary, type ComparisonDetail, type ComparisonSummary, type Run, type RunRequest } from "./api";
import { AnalyzeDialog, type Draft } from "./components/AnalyzeDialog";
import { isRunning } from "./components/BatchLive";
import { BatchView } from "./components/BatchView";
import { ComparisonList } from "./components/ComparisonList";
import { ExportMenu } from "./components/ExportMenu";
import { InputTab } from "./components/InputTab";
import { LlmCallsTab } from "./components/LlmCallsTab";
import { NewComparison } from "./components/NewComparison";
import { Onboarding, SLIDES, onboardingDone } from "./components/Onboarding";
import { OperationsView } from "./components/OperationsView";
import { ResultTab } from "./components/ResultTab";
import { StageProgress } from "./components/StageProgress";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";
import { GlossaryDialog } from "./components/ui/GlossaryDialog";
import { Lightbox, type LightboxItem } from "./components/ui/Lightbox";
import { ModelCombobox } from "./components/ui/ModelCombobox";
import { ProviderPicker, findChoice, initialProvider, providerChoices, withProvider } from "./components/ui/ProviderPicker";
import { SectionToggle, ToggleAll, useSection } from "./components/ui/Section";
import { InfoTip, Tooltip } from "./components/ui/Tooltip";
import { Tour, type TourStep } from "./components/ui/Tour";
import { ENV_NAME, brl4, modelName, plural, secs, specImages, toSpec, when } from "./format";

type View = "analysis" | "batch" | "metrics";
type Tab = "input" | "result" | "calls";
const TABS: { id: Tab; label: string; icon: LucideIcon; hint: string }[] = [
  { id: "input", label: "Imagens e pedido", icon: Images, hint: "O que foi pedido e como as fotos foram lidas" },
  { id: "result", label: "Resultado", icon: SquareSplitHorizontal, hint: "As fotos no comparador visual, a resposta e cada mudança" },
  { id: "calls", label: "Chamadas ao modelo", icon: Cpu, hint: "Tarefa, modelo, tempo, tokens, custo e o JSON devolvido" },
];
const COLLAPSED = "comparador.list.collapsed";
const POLL_MS = 800;
const message = (e: unknown) => (e as Error).message ?? String(e);

export default function App() {
  const [config, setConfig] = useState<AppSettings | null>(null);
  const [items, setItems] = useState<ComparisonSummary[]>([]);
  const [focus, setFocus] = useState<string | null>(null);
  const [detail, setDetail] = useState<ComparisonDetail | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [tab, setTab] = useState<Tab>("input");
  const [view, setView] = useState<View>("analysis");
  const [batch, setBatch] = useState<string | null>(null); // rodada do backtest aberta; "new" = criando; null = a mais recente
  const [live, setLive] = useState<BatchSummary | null>(null); // rodada em execução, mostrada no topo
  const [creating, setCreating] = useState(false);
  const [asking, setAsking] = useState(false); // janela "Analisar de novo"
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [starting, setStarting] = useState(false);
  const [provider, setProvider] = useState("");
  const [mainModel, setMainModel] = useState("");
  const [fastModel, setFastModel] = useState("");
  const [photos, setPhotos] = useState<{ items: LightboxItem[]; index: number } | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => { try { const v = localStorage.getItem(COLLAPSED); return v ? v === "1" : window.innerWidth < 768; } catch { return false; } });
  const touched = useRef(false); // já abriu algo: o que a carga inicial traria não passa por cima
  const wanted = useRef<string | null>(null); // comparação pedida por último: resposta atrasada de outra não entra na tela

  useEffect(() => { try { localStorage.setItem(COLLAPSED, collapsed ? "1" : "0"); } catch { /* armazenamento indisponível */ } }, [collapsed]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "[" || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest("input, textarea, select")) return;
      setCollapsed((v) => !v);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  const reload = useCallback(() => api.comparisons().then((l) => { setItems(l); return l; }), []);

  /** Abre uma comparação, com a análise pedida ou a mais recente. */
  const open = useCallback(async (id: string, runId?: string) => {
    wanted.current = id; touched.current = true;
    setCreating(false); setAsking(false); setView("analysis"); setFocus(id); setDetail(null); setRun(null); setError(null);
    window.history.replaceState(null, "", `#${id}`);
    try {
      const d = await api.comparison(id);
      const target = runId ?? d.runs[0]?.id;
      const r = target ? await api.run(target) : null;
      if (wanted.current !== id) return;
      setDetail(d); setRun(r); setTab(r ? "result" : "input");
    } catch (e) { if (wanted.current === id) setError(message(e)); }
  }, []);

  const create = useCallback(() => {
    wanted.current = null; touched.current = true;
    setCreating(true); setView("analysis"); setFocus(null); setDetail(null); setRun(null); setError(null);
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  const openBatch = useCallback((id: string | null) => {
    touched.current = true;
    setBatch(id); setView("batch");
    window.history.replaceState(null, "", id && id !== "new" ? `#${id}` : window.location.pathname);
  }, []);
  /** Muda de seção pelo topo; a Análise ainda sem nada aberto abre a mais recente. */
  const goTo = (v: View) => {
    if (v === "batch") { openBatch(batch); return; }
    setView(v);
    if (v === "analysis") {
      if (focus) window.history.replaceState(null, "", `#${focus}`);
      else if (!creating) { if (items[0]) open(items[0].id); else create(); }
    }
  };

  useEffect(() => {
    Promise.all([api.config(), reload()]).then(async ([c, list]) => {
      const p = initialProvider(c), choice = findChoice(c, p);
      setConfig(c); setProvider(p); setMainModel(choice?.main ?? c.main_model); setFastModel(choice?.fast ?? c.fast_model);
      const hash = window.location.hash.slice(1);
      if (!onboardingDone()) setWelcomeOpen(true);
      if (touched.current) return;
      if (hash.startsWith("L")) openBatch(hash);
      else {
        // o endereço pode ser de um relatório de backtest, que não está na lista
        const known = !hash || list.some((x) => x.id === hash) || await api.comparison(hash).then(() => true, () => false);
        const first = known && hash ? hash : list[0]?.id;
        if (touched.current) return;
        if (first) open(first); else create();
      }
    }).catch((e) => setError(`Não foi possível falar com o servidor (${message(e)}). Confira se o "python main.py" está rodando e recarregue a página.`));
  }, [reload, open, create, openBatch]);

  // acompanha a análise aberta; aguenta falhas momentâneas do servidor
  const runId = run?.id, running = run?.status === "running";
  useEffect(() => {
    if (!runId || !running) return;
    let alive = true, failures = 0, timer = 0;
    const tick = async () => {
      try {
        const r = await api.run(runId);
        if (!alive) return;
        if (failures >= 4) setError(null);
        failures = 0;
        setRun(r);
        if (r.status !== "running") {
          reload().catch(() => undefined);
          api.comparison(r.comparison_id).then((d) => { if (alive || wanted.current === d.id) setDetail((x) => (x?.id === d.id ? d : x)); }).catch(() => undefined);
          return;
        }
      } catch {
        if (!alive) return;
        failures += 1;
        if (failures === 4) setError("Sem resposta do servidor; tentando de novo…");
      }
      timer = window.setTimeout(tick, POLL_MS);
    };
    timer = window.setTimeout(tick, POLL_MS);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [runId, running, reload]);

  // rodada de backtest em execução: o andamento aparece no menu, em qualquer seção
  const listed = useCallback((l: BatchSummary[]) => setLive(l.find(isRunning) ?? null), []);
  useEffect(() => { api.batches().then(listed).catch(() => undefined); }, [listed]);
  const following = live && view !== "batch" ? live.id : null; // lá, a própria tela atualiza
  useEffect(() => {
    if (!following) return;
    const t = window.setInterval(() => api.batches().then(listed).catch(() => undefined), 4000);
    return () => window.clearInterval(t);
  }, [following, listed]);

  // outra comparação analisando em segundo plano: a lista se atualiza sozinha
  const background = items.some((c) => c.last?.status === "running" && c.id !== focus);
  useEffect(() => {
    if (!background) return;
    const t = window.setInterval(() => reload().catch(() => undefined), 3000);
    return () => window.clearInterval(t);
  }, [background, reload]);

  const round = run?.batch_id; // a análise refeita atualiza a rodada que está aberta
  const start = useCallback(async (id: string, r: RunRequest) => {
    setError(null); setStarting(true);
    try {
      const started = await api.start(id, { ...r, batch_id: round, main_model: withProvider(mainModel, provider), fast_model: withProvider(fastModel, provider) });
      if (wanted.current === id) { setRun(started); setTab("result"); }
      const [, d] = await Promise.all([reload(), api.comparison(id)]);
      if (wanted.current === id) setDetail(d);
    } catch (e) { setError(message(e)); } finally { setStarting(false); }
  }, [mainModel, fastModel, provider, reload, round]);

  const created = async (c: ComparisonDetail, draft: Draft, analyze: boolean) => {
    wanted.current = c.id;
    setDrafts((d) => ({ ...d, [c.id]: draft }));
    setCreating(false); setAsking(false); setFocus(c.id); setDetail(c); setRun(null); setTab("input");
    window.history.replaceState(null, "", `#${c.id}`);
    if (analyze) await start(c.id, draft); else reload().catch(() => undefined);
  };

  const remove = async () => {
    if (!detail || !window.confirm(`Apagar "${detail.title}", com as imagens e ${plural(detail.runs.length, "análise")}?${detail.batch_id ? " A linha dela sai de todas as rodadas do backtest." : ""} Não dá para desfazer.`)) return;
    try {
      await api.remove(detail.id);
      if (detail.batch_id) { setFocus(null); setDetail(null); setRun(null); openBatch(round ?? detail.batch_id); return; }
      const list = await reload();
      if (list[0]) open(list[0].id); else create();
    } catch (e) { setError(message(e)); }
  };

  const openPhoto = useCallback((list: LightboxItem[], index: number) => setPhotos({ items: list, index }), []);
  const chooseProvider = (id: string) => {
    const c = findChoice(config, id);
    setProvider(id);
    if (c) { setMainModel(c.main); setFastModel(c.fast); }
  };
  const swapPair = (n: number) => {
    if (!run) return;
    start(run.comparison_id, { prompt: run.prompt, pairing: "manual", pairs: run.pairs.map(({ n: k, spec }) => ({ subject: spec.subject, ...toSpec(k === n ? specImages(spec).reverse() : specImages(spec)) })) });
  };

  const models = useMemo(() => (config?.models ?? []).filter((m) => m.provider === provider && !m.text_only), [config, provider]);
  const choice = findChoice(config, provider);
  const chosen = useMemo(() => ({ main: withProvider(mainModel, provider), fast: withProvider(fastModel, provider) }), [mainModel, fastModel, provider]);
  const pick = (id: string) => { api.run(id).then((r) => { if (wanted.current === r.comparison_id) setRun(r); }).catch((e) => setError(message(e))); };
  const closeAsking = useCallback(() => setAsking(false), []);
  const busy = running || starting;
  const simulated = config?.mode === "simulated";

  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0 border-b border-line bg-sheet">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-6 py-2.5">
          <div className="flex items-center gap-3">
            <img src="/icon.svg" alt="" width={36} height={36} className="size-9 shrink-0" />
            <div className="leading-tight"><h1 className="largo text-[20px] font-extrabold tracking-tight text-blueprint">Comparador de Imagens</h1><span className="hidden text-[12px] text-muted sm:block">O que mudou entre o antes e o depois</span></div>
          </div>
          <nav data-tour="nav" aria-label="Seções" className="flex rounded-xl bg-paper p-1 text-[14px]">
            {([["analysis", "Análise", ScanSearch], ["batch", "Backtest", FolderOpen], ["metrics", "Operação", BarChart3]] as const).map(([v, label, Icon]) => (
              <button key={v} type="button" onClick={() => goTo(v)} aria-current={view === v ? "page" : undefined}
                className={`relative flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition-colors ${view === v ? "bg-sheet font-semibold text-blueprint shadow-sm" : "text-muted hover:text-ink"}`}><Icon size={16} aria-hidden />{label}
                {v === "analysis" && running && <span className="pulso absolute right-1 top-1 size-2 rounded-full bg-blueprint" aria-label="análise em andamento" />}
                {v === "batch" && live && <span className="ml-0.5 flex items-center gap-1 rounded-full bg-blueprint px-1.5 py-px text-[11px] font-semibold tabular-nums text-white" title={`${live.title}, rodada ${live.round}: em execução`}><Loader2 size={10} className="animate-spin" aria-hidden />{live.n_done + live.n_errors}/{live.n_items}</span>}
              </button>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2 text-sm">
            {config && (
              <Tooltip side="bottom" content={simulated ? "Nenhum modelo é chamado: as respostas são de demonstração. Mude execution.mode para \"api\" em config/settings.toml." : config.api_available ? <>Com credencial: {providerChoices(config).filter((p) => p.available).map((p) => p.label).join(", ")}<br />Ambiente: {ENV_NAME[config.environment] ?? config.environment}</> : "Nenhum provedor com credencial: preencha config/.secrets.toml e reinicie"}>
                <span className={`hidden cursor-help items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold md:flex ${simulated ? "bg-[#fdf1dc] text-warn" : config.api_available ? "bg-[#e3f2ea] text-ok" : "bg-[#fbefed] text-bad"}`}>
                  {simulated ? <FlaskConical size={13} /> : config.api_available ? <Wifi size={13} /> : <WifiOff size={13} />}{simulated ? "Modo simulado" : config.api_available ? "API pronta" : "API sem credencial"}
                </span>
              </Tooltip>
            )}
            <HelpMenu open={helpOpen} setOpen={setHelpOpen} actions={{ welcome: () => setWelcomeOpen(true), tour: () => setTourOpen(true), glossary: () => setGlossaryOpen(true) }} />
          </div>
        </div>
        {view === "analysis" && config && (
          <div data-tour="models" className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line/70 bg-paper/50 px-6 py-2 text-sm">
            <div className="flex items-center gap-2"><span className="flex items-center gap-1 text-[13px] text-muted">Provedor <InfoTip text={<>Quem responde às próximas análises. A lista fica em <code>config/settings.toml</code>, seção <code>[panel.providers]</code>.</>} /></span>
              <ProviderPicker config={config} value={provider} onChange={chooseProvider} disabled={busy} /></div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1 text-[13px] text-muted">Modelos <InfoTip text={<><b>Principal</b>: compara cada grupo.<br /><b>Rápido</b>: forma os grupos e escreve a síntese.<br />Escolha na lista ou digite outro id no formato provedor:modelo.</>} /></span>
              <ModelCombobox label="Principal" value={mainModel} onChange={setMainModel} options={models} defaultId={choice?.main} defaultProvider={provider || undefined} availableProviders={config.keyed_providers} hint="Compara cada grupo: prefira o modelo mais capaz." />
              <ModelCombobox label="Rápido" value={fastModel} onChange={setFastModel} options={models} defaultId={choice?.fast} defaultProvider={provider || undefined} availableProviders={config.keyed_providers} hint="Grupos e síntese: um modelo mais barato costuma bastar." />
            </div>
          </div>
        )}
        {config && config.outdated !== false && <div role="note" className="flex items-center justify-center gap-2 border-t border-[#e9cf8f] bg-[#fdf6e4] px-6 py-1.5 text-[13px] font-medium"><RotateCcw size={14} className="shrink-0 text-warn" aria-hidden /><span>O app foi atualizado, mas o servidor ainda usa a versão anterior. Quando não houver análise em andamento, reinicie o <code>main.py</code> e recarregue a página.</span></div>}
        {config?.notice && <div role="note" className="flex items-center justify-center gap-2 border-t border-blueprint/20 bg-blueprint-soft px-6 py-1.5 text-[13px] font-medium text-blueprint"><Megaphone size={14} aria-hidden />{config.notice}</div>}
        {error && <div role="alert" className="flex items-center gap-2 border-t border-bad/30 bg-[#fbefed] px-6 py-2 text-sm text-bad"><XCircle size={16} className="shrink-0" /><span className="flex-1">{error}</span><button type="button" aria-label="Dispensar" onClick={() => setError(null)} className="rounded-md p-1 hover:bg-[#f8e4e2]"><X size={15} /></button></div>}
      </header>

      <ErrorBoundary key={`${view} ${batch} ${focus}`}>
      {view === "batch" && config ? (
        <BatchView config={config} models={chosen} focus={batch} setFocus={openBatch} openComparison={open} listed={listed} />
      ) : view === "metrics" ? (
        <main className="grade min-h-0 flex-1 overflow-y-auto"><OperationsView openRun={open} /></main>
      ) : (
        <div className={`grid min-h-0 flex-1 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] md:grid-rows-1 ${collapsed ? "md:grid-cols-[76px_minmax(0,1fr)]" : "md:grid-cols-[340px_minmax(0,1fr)]"}`}>
          <ComparisonList items={items} focus={focus} open={open} create={create} creating={creating} collapsed={collapsed} setCollapsed={setCollapsed} />
          <main className="grade min-h-0 overflow-y-auto">
            {creating && config ? <NewComparison config={config} created={created} cancel={items.length ? () => open(items[0].id) : undefined} />
              : detail && config ? (
                <div className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6">
                  {detail.batch_id && <BatchBar id={round ?? detail.batch_id} comparison={detail.id} back={() => openBatch(round ?? detail.batch_id!)} open={open} />}
                  <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 basis-72">
                      <p className="text-sm text-muted">{plural(detail.images.length, "imagem", "imagens")}{detail.pdfs.length > 0 && ` de ${detail.pdfs.join(", ")}`} · enviada em {when(detail.created_at)}</p>
                      <h2 className="largo flex items-start gap-2 text-[26px] font-bold leading-tight"><span className="min-w-0 [overflow-wrap:anywhere]">{detail.title}</span>
                        <Tooltip content="Apagar a comparação e as imagens"><button type="button" onClick={remove} aria-label="Apagar a comparação" className="mt-1 rounded-md p-1 text-muted hover:bg-[#f8e4e2] hover:text-bad"><Trash2 size={18} /></button></Tooltip></h2>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {(run || tab !== "input") && (
                        <button type="button" data-tour="again" disabled={busy} onClick={() => setAsking(true)} className="flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-blueprint px-3 py-1.5 text-sm font-semibold text-white shadow-sm hover:bg-[#1d44a0] disabled:opacity-60">
                          {busy ? <Loader2 size={15} className="animate-spin" /> : <RotateCcw size={15} />}{busy ? "Analisando…" : "Analisar de novo"}
                        </button>
                      )}
                      {run?.status === "done" && <ExportMenu comparison={detail} run={run} />}
                    </div>
                  </div>

                  <div className="mb-5 flex flex-wrap-reverse items-center justify-end border-b border-line">
                  <nav data-tour="tabs" role="tablist" className="mr-auto flex min-w-0 gap-1 overflow-x-auto">
                    {TABS.map(({ id, label, icon: Icon, hint }) => {
                      const off = id !== "input" && !run;
                      return (
                        <Tooltip key={id} side="bottom" content={off ? "Disponível depois de analisar" : hint}>
                          <button type="button" role="tab" aria-selected={tab === id} disabled={off} onClick={() => setTab(id)} className={`flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-[15px] transition-colors ${tab === id ? "border-blueprint font-semibold text-blueprint" : "border-transparent text-muted hover:text-ink"} disabled:pointer-events-none disabled:opacity-40`}><Icon size={16} aria-hidden />{label}</button>
                        </Tooltip>
                      );
                    })}
                  </nav>
                  <ToggleAll className="my-0.5" />
                  </div>

                  {tab !== "input" && run && <RunHeader run={run} picker={<RunPicker detail={detail} run={run} pick={pick} />} seeRequest={() => setTab("input")} />}
                  {tab === "input" && <InputTab comparison={detail} run={run} waiting={drafts[detail.id]?.prompt} picker={run && <RunPicker detail={detail} run={run} pick={pick} />} analyze={() => setAsking(true)} openPhoto={openPhoto} />}
                  {tab === "result" && run && <ResultTab key={run.id} comparison={detail} run={run} openPhoto={openPhoto} swapPair={swapPair} busy={busy} />}
                  {tab === "calls" && run && <LlmCallsTab run={run} />}
                  {asking && <AnalyzeDialog config={config} comparison={detail} last={run} draft={drafts[detail.id]} models={chosen} start={(r) => start(detail.id, r)} busy={busy} onClose={closeAsking} />}
                </div>
              ) : !error && <div className="flex h-full items-center justify-center text-muted"><Loader2 className="animate-spin" /></div>}
          </main>
        </div>
      )}
      </ErrorBoundary>

      <footer className="shrink-0 border-t border-line bg-sheet px-6 py-1.5 text-center text-[12px] text-muted">DataCraft - Comparador de Imagens</footer>

      {photos && <Lightbox items={photos.items} start={photos.index} onClose={() => setPhotos(null)} />}
      {glossaryOpen && <GlossaryDialog onClose={() => setGlossaryOpen(false)} />}
      {welcomeOpen && <Onboarding onClose={() => setWelcomeOpen(false)} onTour={() => setTourOpen(true)} />}
      <Tour steps={view === "metrics" ? OPS_TOUR : view === "batch" ? BATCH_TOUR : creating ? NEW_TOUR : ANALYSIS_TOUR} open={tourOpen} onClose={() => setTourOpen(false)} />
    </div>
  );
}

/** Seletor da análise aberta, quando há mais de uma. */
function RunPicker({ detail, run, pick }: { detail: ComparisonDetail; run: Run; pick: (id: string) => void }) {
  if (detail.runs.length < 2) return null;
  return (
    <label className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted">Análise
      <select value={run.id} onChange={(e) => pick(e.target.value)} className="w-56 min-w-0 truncate rounded-lg border border-line bg-sheet px-2 py-1.5 text-ink">
        {detail.runs.map((r, i) => <option key={r.id} value={r.id}>{detail.runs.length - i}. {when(r.created_at)} · {r.prompt.slice(0, 50)}</option>)}
      </select>
    </label>
  );
}

/** Relatório aberto a partir de um backtest: volta para a rodada ou passa ao vizinho. */
function BatchBar({ id, comparison, back, open }: { id: string; comparison: string; back: () => void; open: (id: string, run?: string) => void }) {
  const [batch, setBatch] = useState<Batch | null>(null);
  useEffect(() => { api.batch(id).then(setBatch).catch(() => setBatch(null)); }, [id, comparison]);
  const list = batch?.items.filter((i) => i.comparison_id) ?? [], k = list.findIndex((i) => i.comparison_id === comparison);
  const step = (to: number, label: string, Icon: LucideIcon) => (
    <button type="button" disabled={!list[to]} onClick={() => open(list[to].comparison_id!, list[to].run_id ?? undefined)} aria-label={label} title={list[to]?.file ?? label} className="rounded-md border border-line bg-sheet p-1.5 hover:border-blueprint hover:text-blueprint disabled:pointer-events-none disabled:opacity-40"><Icon size={16} /></button>
  );
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-sheet px-3 py-2 text-sm">
      <button type="button" onClick={back} className="flex min-w-0 items-center gap-1.5 rounded-md px-2 py-1 font-medium text-blueprint hover:bg-blueprint-soft"><ArrowLeft size={16} className="shrink-0" /><span className="truncate">Voltar ao backtest{batch && ` ${batch.title}${batch.round > 1 ? `, rodada ${batch.round}` : ""}`}</span></button>
      {k >= 0 && <span className="ml-auto flex items-center gap-2 tabular-nums text-muted">Relatório {k + 1} de {list.length}{step(k - 1, "Relatório anterior", ChevronLeft)}{step(k + 1, "Próximo relatório", ChevronRight)}</span>}
    </div>
  );
}

/** O pedido da análise aberta, quem respondeu e, enquanto roda, as etapas. */
function RunHeader({ run, picker, seeRequest }: { run: Run; picker: ReactNode; seeRequest: () => void }) {
  const [stopping, setStopping] = useState(false);
  useEffect(() => setStopping(false), [run.id]);
  const running = run.status === "running", section = useSection("cabecalho");
  return (
    <section data-tour="run-header" className="mb-5 rounded-xl border border-line bg-sheet p-4 text-sm">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <h3 className="flex font-semibold leading-relaxed"><SectionToggle section={section}>Pedido</SectionToggle></h3>
        <button type="button" onClick={seeRequest} title="Ver o pedido completo" className="group min-w-0 flex-1 basis-40 text-left leading-relaxed"><span className={section.open ? "line-clamp-2" : "line-clamp-1"}><span className="group-hover:text-blueprint">{run.prompt}</span></span></button>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {picker}
          {running && <button type="button" disabled={stopping} onClick={() => { setStopping(true); api.cancel(run.id).catch(() => setStopping(false)); }} className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-line px-3 py-1.5 font-medium hover:border-bad hover:text-bad disabled:opacity-60"><StopCircle size={15} />{stopping ? "Parando…" : "Parar"}</button>}
        </div>
      </div>
      <p {...section.body} className="mt-2 text-[12px] text-muted">{when(run.created_at)} · {run.mode === "api" ? modelName(run.main_model) : "modo simulado"}{!running && <> · {secs(run.duration_s)}{run.mode === "api" && ` · ${brl4(run.cost_brl)}`}</>}</p>
      {running && <div className="mt-4" aria-live="polite"><StageProgress run={run} /></div>}
      {run.status === "error" && <p role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-bad/30 bg-[#fbefed] px-3 py-2"><XCircle size={16} className="mt-0.5 shrink-0 text-bad" /><span><b>A análise não terminou.</b> {run.error}</span></p>}
      {run.status === "canceled" && <p className="mt-3 rounded-lg bg-paper px-3 py-2">Análise parada por você. Os grupos que já tinham terminado continuam abaixo.</p>}
      {run.mode === "simulated" && run.status === "done" && section.open && <p className="mt-3 flex items-start gap-2 rounded-lg border border-[#e9cf8f] bg-[#fdf6e4] px-3 py-2"><FlaskConical size={16} className="mt-0.5 shrink-0 text-warn" /><span><b>Modo simulado.</b> Nenhum modelo analisou as imagens: as marcações vêm de uma diferença de pixels simples e os textos são de demonstração.</span></p>}
    </section>
  );
}

type HelpActions = Record<"welcome" | "tour" | "glossary", () => void>;
const HELP: { id: keyof HelpActions; label: string; hint: string; icon: LucideIcon }[] = [
  { id: "welcome", label: "Conheça o comparador", hint: `As principais funções, em ${SLIDES.length} telas`, icon: Sparkles },
  { id: "tour", label: "Tour guiado", hint: "Passo a passo desta tela", icon: Compass },
  { id: "glossary", label: "Glossário", hint: "Grupo, alinhamento, mapa de diferenças…", icon: BookOpen },
];

function HelpMenu({ open, setOpen, actions }: { open: boolean; setOpen: (v: boolean) => void; actions: HelpActions }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", out);
    window.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", out); window.removeEventListener("keydown", esc); };
  }, [open, setOpen]);
  return (
    <div ref={ref} className="relative text-sm" data-tour="help">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="menu" className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-medium transition-colors ${open ? "border-blueprint bg-blueprint-soft text-blueprint" : "border-line text-muted hover:bg-paper hover:text-ink"}`}><HelpCircle size={16} /> Ajuda</button>
      {open && (
        <div role="menu" className="surgir absolute right-0 z-40 mt-2 w-64 rounded-xl border border-line bg-sheet p-1.5 shadow-xl">
          {HELP.map(({ id, label, hint, icon: Icon }) => <button key={id} type="button" role="menuitem" onClick={() => { setOpen(false); actions[id](); }} className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left hover:bg-paper"><Icon size={16} className="shrink-0 text-blueprint" /><span><b className="block font-medium">{label}</b><span className="text-[12px] text-muted">{hint}</span></span></button>)}
        </div>
      )}
    </div>
  );
}

const HELP_STEP: TourStep = { target: "help", title: "Ajuda sempre à mão", body: <p>Refaça o tour ou abra o glossário pelo menu <b>Ajuda</b>. Os ícones <b>(i)</b> explicam cada termo.</p> };
const MODELS_STEP: TourStep = { target: "models", title: "Provedor e modelos", body: <p>Quem responde às próximas análises. O <b>Principal</b> compara os grupos; o <b>Rápido</b> forma os grupos e escreve a síntese.</p> };
const NEW_TOUR: TourStep[] = [
  { target: "upload", title: "Envie as imagens", body: <p>Solte o <b>antes</b> e o <b>depois</b>, e inclua fotos do <b>durante</b> se houver. Para um relatório com vários locais, mude para <b>PDF ou vários locais</b>.</p> },
  { target: "prompt", title: "Diga o que quer saber", body: <p>Comece por um pedido pronto e ajuste. Quanto mais específico, mais direta a resposta.</p> },
  MODELS_STEP,
  { target: "run", title: "Analise", body: <p>Os grupos são comparados ao mesmo tempo e o resultado aparece conforme cada um termina.</p> },
  HELP_STEP,
];
const ANALYSIS_TOUR: TourStep[] = [
  { target: "list", title: "Suas comparações", body: <p>Tudo o que você enviou, com busca e filtro. O botão no canto (ou a tecla <b>[</b>) recolhe a lista.</p> },
  { target: "new", title: "Nova comparação", body: <p>Fotos do mesmo lugar, de vários lugares ou um PDF.</p> },
  MODELS_STEP,
  { target: "tabs", title: "As três abas", body: <p>O que foi <b>pedido</b> e as fotos lidas, o <b>resultado</b> e o registro técnico das <b>chamadas ao modelo</b>.</p> },
  { target: "sections", title: "Mostre só o que interessa", body: <p>Clique no título de qualquer parte para recolher ou expandir. A escolha fica lembrada neste navegador, e este botão faz tudo de uma vez.</p> },
  { target: "again", title: "Analisar de novo", body: <p>Mude o pedido, troque o modelo ou corrija os grupos, sem reenviar os arquivos. A análise atual continua no histórico.</p> },
  { target: "synthesis", title: "Conclusão do conjunto", body: <p>Com mais de um grupo, a resposta geral vem primeiro, com os grupos em que cada ponto aparece.</p> },
  { target: "viewer", title: "Comparador visual", body: <p>Todas as fotos lado a lado ou duas delas em cortina, sobreposição, alternância e mapa de diferenças. Clique numa marcação para saber o que mudou ali.</p> },
  { target: "answer", title: "A resposta", body: <p>O que o modelo respondeu ao seu pedido e o tamanho da mudança.</p> },
  { target: "changes", title: "Mudanças", body: <p>Cada uma com tipo, relevância e confiança. <b>Ver na imagem</b> aproxima o lugar exato.</p> },
  { target: "export", title: "Exportar", body: <p>PDF, HTML ou JSON, com as fotos marcadas.</p> },
  HELP_STEP,
];
const BATCH_TOUR: TourStep[] = [
  { target: "batches", title: "Backtests", body: <p>Cada backtest reúne PDFs e fotos analisados com o mesmo pedido, em uma ou mais <b>rodadas</b>.</p> },
  { target: "batch-steps", title: "Quatro passos", body: <p>Escolha os relatórios, o pedido e o modelo, decida se usa respostas guardadas e revise antes de executar. A marca em cada passo mostra se falta algo.</p> },
  { target: "batch-folder", title: "Escolha os arquivos", body: <p>Selecione <b>arquivos</b> um a um ou uma <b>pasta</b> inteira, com as subpastas. Cada PDF vira um relatório; as fotos de uma mesma pasta também. Confira a lista antes de analisar.</p> },
  { target: "batch-run", title: "Avance e execute", body: <p>Depois do envio, a execução continua no servidor mesmo se você fechar a página.</p> },
  { target: "batch-live", title: "A execução por dentro", body: <p>Em que etapa está cada relatório, as chamadas ao modelo no tempo, o custo e o log. Fica guardada depois que termina.</p> },
  { target: "batch-round", title: "Nova rodada", body: <p>Roda os mesmos relatórios com outro pedido ou outro modelo, sem enviar de novo. Com duas rodadas, aparece <b>Comparar rodadas</b>.</p> },
  { target: "batch-tiles", title: "O parecer de cada um", body: <p>Quantos relatórios estão em cada situação. Clique num número para filtrar a lista.</p> },
  { target: "batch-items", title: "Relatórios", body: <p>Abra a linha para ver os locais comparados ou o relatório inteiro, com o comparador visual.</p> },
  { target: "batch-export", title: "Base em Excel", body: <p>Uma aba com os relatórios, uma com os locais e outra com as mudanças.</p> },
  HELP_STEP,
];
const OPS_TOUR: TourStep[] = [
  { target: "ops-kpis", title: "Operação", body: <p>Volume, custo e tempo do que está gravado nesta instalação.</p> },
  { target: "ops-tasks", title: "Chamadas por tarefa", body: <p>Onde o custo e o tempo se concentram, por modelo.</p> },
  { target: "ops-runs", title: "Análises recentes", body: <p>Clique numa análise para reabrir o resultado.</p> },
  HELP_STEP,
];
