import { ArrowLeft, ArrowRight, ChevronRight, Database, FileText, FileUp, FolderOpen, Images, Loader2, Play, RefreshCw, RotateCcw, X, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { api, type AppSettings, type Batch, type BatchSummary } from "../api";
import { EFFORT, brl, duration, modelName, plural } from "../format";
import { PromptBox } from "./PromptBox";
import { InfoBox } from "./ui/InfoBox";
import { ModelCombobox } from "./ui/ModelCombobox";
import { Meter } from "./ui/Panel";
import { ProviderPicker, findChoice, withProvider } from "./ui/ProviderPicker";
import { Steps } from "./ui/Steps";
import { InfoTip } from "./ui/Tooltip";

/** Arquivo escolhido, com o caminho a partir da pasta escolhida (inclusive). */
interface Found { file: File; path: string }
const PARALLEL = 3; // envios ao mesmo tempo
const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
const isImage = (f: File) => f.type.startsWith("image/") || /\.(jpe?g|png|webp|bmp|tiff?|gif)$/i.test(f.name);
const ACCEPT = "application/pdf,.pdf,image/*";
const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
const mb = (n: number) => n < 52_429 ? "menos de 0,1 MB" : `${(n / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;

/** Tudo o que há numa pasta solta na tela, com as subpastas. */
async function walk(entry: FileSystemEntry, prefix = ""): Promise<Found[]> {
  if (entry.isFile) return [{ file: await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no)), path: prefix + entry.name }];
  const reader = (entry as FileSystemDirectoryEntry).createReader(), out: Found[] = [];
  for (;;) { // o navegador entrega a pasta em partes
    const part = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
    if (!part.length) return out;
    for (const e of part) out.push(...await walk(e, `${prefix}${entry.name}/`));
  }
}

/** Um relatório do backtest: um PDF ou as fotos de uma mesma pasta. */
interface Report { key: string; name: string; folder: string; photos: boolean; files: Found[] }
const byName = (a: string, b: string) => a.localeCompare(b, "pt-BR", { numeric: true });

/** Como o servidor vai separar os arquivos: um relatório por PDF e um por pasta com fotos. */
function reportsOf(found: Found[]): Report[] {
  const out = new Map<string, Report>();
  for (const f of found) {
    const folder = folderOf(f.path), photos = !isPdf(f.file), key = photos ? `fotos:${folder}` : f.path;
    const known = out.get(key);
    if (known) known.files.push(f);
    else if (!photos) out.set(key, { key, name: f.path.slice(folder.length), folder, photos, files: [f] });
    else { const up = folderOf(folder.slice(0, -1)); out.set(key, { key, name: folder ? folder.slice(up.length, -1) : "Fotos avulsas", folder: up, photos, files: [f] }); }
  }
  return [...out.values()].sort((a, b) => byName(a.folder, b.folder) || byName(a.name, b.name));
}

/** Caminhos sem a pasta escolhida, que já é o título. Ela fica se tem fotos soltas dentro, que levam o nome dela. */
function withoutRoot(found: Found[]): Found[] {
  const root = found[0].path.split("/")[0] + "/";
  const strip = found.every((f) => f.path.startsWith(root)) && !found.some((f) => folderOf(f.path) === root && !isPdf(f.file));
  return strip ? found.map((f) => ({ ...f, path: f.path.slice(root.length) })) : found;
}

interface Props {
  config: AppSettings;
  /** modelos em uso na Análise, com o provedor: são o ponto de partida */
  models: { main: string; fast: string };
  /** rodada de que esta parte: mesmos relatórios, com os dados dela preenchidos */
  source?: Batch;
  /** rodada que está rodando agora; só há uma de cada vez */
  active?: BatchSummary;
  /** backtest enviado e começado */
  created: (id: string) => void;
  cancel?: () => void;
}

const FILES = 0, REQUEST = 1, REUSE = 2, REVIEW = 3;

/** Novo backtest ou nova rodada, em quatro passos: relatórios, pedido e modelo, reaproveitamento e revisão. */
export function NewBatch({ config, models, source, active, created, cancel }: Props) {
  const simulated = config.mode === "simulated";
  const start = source && source.mode === "api" ? { main: source.main_model, fast: source.fast_model } : models;
  const [step, setStep] = useState(source ? REQUEST : FILES);
  const [provider, setProvider] = useState(start.main.split(":")[0]);
  const [main, setMain] = useState(start.main);
  const [fast, setFast] = useState(start.fast);
  const [effort, setEffort] = useState(source?.effort ?? config.effort);
  const [refresh, setRefresh] = useState(false);
  const [found, setFound] = useState<Found[]>([]);
  const [ignored, setIgnored] = useState(0);
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState(source?.prompt ?? (config.presets.find((p) => p.id === "service") ?? config.presets[0])?.prompt ?? "");
  const [error, setError] = useState("");
  const [over, setOver] = useState(false);
  const [sending, setSending] = useState<{ id: string; sent: number; total: number } | null>(null);
  const [missed, setMissed] = useState<{ id: string; files: Found[] } | null>(null);
  const [starting, setStarting] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const { max_batch_files: limit, max_file_mb: size, max_images: most } = config.limits;

  useEffect(() => {
    if (!sending) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [sending]);

  const receive = (list: Found[]) => {
    const good = list.filter((f) => isPdf(f.file) || isImage(f.file));
    setIgnored((n) => n + list.length - good.length);
    setError(good.length ? "" : "Não há PDF nem imagem no que você escolheu.");
    if (!good.length) return;
    // soma ao que já estava; o mesmo arquivo não entra duas vezes, e outro de mesmo nome ganha um número
    const all = [...found], paths = new Map(all.map((f) => [f.path, f.file]));
    for (const f of good) {
      const dot = f.path.lastIndexOf("."), same = (x?: File) => x?.size === f.file.size && x.lastModified === f.file.lastModified;
      let path = f.path;
      for (let n = 2; paths.has(path) && !same(paths.get(path)); n++) path = `${f.path.slice(0, dot)} (${n})${f.path.slice(dot)}`;
      if (!paths.has(path)) { paths.set(path, f.file); all.push({ file: f.file, path }); }
    }
    setFound(all);
    const root = good[0].path.split("/")[0];
    if (!title && good.every((f) => f.path.startsWith(`${root}/`))) setTitle(root);
  };
  const drop = async (e: DragEvent) => {
    e.preventDefault(); setOver(false);
    const entries = [...e.dataTransfer.items].flatMap((i) => i.webkitGetAsEntry() ?? []); // só vale durante o evento
    try { receive((await Promise.all(entries.map((x) => walk(x)))).flat()); } catch { setError("Não foi possível ler o que foi solto. Use os botões Escolher arquivos ou Escolher pasta."); }
  };
  const choose = (files: FileList | null) => { if (files?.length) receive([...files].map((file) => ({ file, path: file.webkitRelativePath || file.name }))); };

  const big = found.filter((f) => f.file.size > size * 1024 * 1024);
  const reports = useMemo(() => (found.length ? reportsOf(withoutRoot(found)) : []), [found]);
  const alone = reports.filter((r) => r.photos && r.files.length < 2), crowded = reports.filter((r) => r.photos && r.files.length > most);
  const discard = (gone: Found[]) => { const paths = new Set(gone.map((f) => f.file)); setFound(found.filter((f) => !paths.has(f.file))); };
  const body = { prompt, main_model: withProvider(main, provider), fast_model: withProvider(fast, provider), effort, refresh };
  const options = config.models.filter((m) => m.provider === provider && !m.text_only), choice = findChoice(config, provider);
  const keyless = !simulated && [body.main_model, body.fast_model].map((m) => m.split(":")[0]).find((p) => !config.keyed_providers.includes(p));
  const total = source ? source.items.length : reports.length;
  // o que impede de começar, com o passo em que se resolve
  const problems: { step: number; text: string }[] = [
    !source && !found.length && { step: FILES, text: "Escolha os PDFs, as fotos ou uma pasta" },
    !source && reports.length > limit && { step: FILES, text: `São ${reports.length} relatórios, e o limite é ${limit}. Divida em backtests menores` },
    prompt.trim().length < 3 && { step: REQUEST, text: "Escreva o que você quer saber" },
    !main.trim() && { step: REQUEST, text: "Escolha o modelo principal" },
    !fast.trim() && { step: REQUEST, text: "Escolha o modelo rápido" },
    keyless && { step: REQUEST, text: `O provedor ${keyless} está sem credencial: preencha config/.secrets.toml e reinicie` },
    active && { step: REVIEW, text: `A rodada ${active.round} de "${active.title}" está em execução. Espere terminar ou interrompa` },
  ].filter((x) => !!x);
  const missing = (n: number) => problems.find((p) => p.step === n)?.text;
  const unchanged = !!source && !simulated && source.mode === "api" && source.prompt === prompt.trim() && source.main_model === body.main_model && source.fast_model === body.fast_model && source.effort === effort && source.prompts_version === config.prompts_version;

  /** Envia os arquivos; se algum não chega, pergunta antes de analisar sem ele. */
  const upload = async (id: string, files: Found[]) => {
    const control = abort.current = new AbortController();
    setMissed(null); setSending({ id, sent: 0, total: files.length });
    const failed: Found[] = [], queue = [...files];
    const worker = async () => {
      for (let f = queue.shift(); f && !control.signal.aborted; f = queue.shift()) {
        try { await api.addBatchFile(id, f.file, f.path, control.signal); } catch { if (!control.signal.aborted) failed.push(f); }
        setSending((s) => s && { ...s, sent: s.sent + 1 });
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    if (control.signal.aborted) return;
    setSending(null);
    if (failed.length) setMissed({ id, files: failed }); else await begin(id);
  };
  const begin = async (id: string) => {
    try { await api.runBatch(id, "start"); } catch (e) { setError((e as Error).message); }
    created(id); // mesmo sem começar, o backtest existe: a tela dele tem o botão de analisar
  };
  const submit = async () => {
    if (problems.length || sending || starting) return;
    setError(""); setStarting(true);
    try {
      if (source) created((await api.newRound(source.id, body)).id);
      else await upload((await api.createBatch({ title, ...body })).id, reports.flatMap((r) => r.files));
    } catch (e) { setError((e as Error).message); setSending(null); } finally { setStarting(false); }
  };
  const stop = () => {
    const id = sending?.id ?? missed?.id;
    abort.current?.abort();
    setSending(null); setMissed(null);
    if (id) api.removeBatch(id).catch(() => undefined);
  };

  const locked = !!sending || !!missed || starting;
  const reuseOption = (v: boolean, Icon: LucideIcon, label: string, text: ReactNode) => (
    <label className={`flex cursor-pointer gap-3 rounded-xl border p-4 transition-colors focus-within:ring-2 focus-within:ring-blueprint/40 ${refresh === v ? "border-blueprint bg-blueprint-soft/60" : "border-line hover:border-blueprint/50"}`}>
      <input type="radio" name="reuse" checked={refresh === v} onChange={() => setRefresh(v)} className="mt-1 accent-blueprint" />
      <span className="min-w-0 text-sm"><b className="flex items-center gap-1.5 font-semibold"><Icon size={15} className="text-blueprint" aria-hidden />{label}</b><span className="mt-0.5 block text-muted">{text}</span></span>
    </label>
  );
  const first = [...new Set(problems.map((p) => p.step))];
  return (
    <div className="mx-auto max-w-[980px] px-4 py-6 sm:px-6">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="largo flex items-center gap-2 text-[28px] font-bold leading-tight">{source ? "Nova rodada" : "Novo backtest"} <InfoTip term={source ? "round" : "batch"} /></h2>
          <p className="text-muted [overflow-wrap:anywhere]">{source ? <>Os mesmos relatórios de <b className="font-semibold text-ink">{source.title}</b>, com outro pedido ou outro modelo. Nada é enviado de novo, e dá para comparar as rodadas no fim.</> : "Envie vários PDFs e fotos, ou uma pasta inteira. Tudo é analisado com o mesmo pedido, você acompanha a execução e o resultado sai numa base em Excel."}</p>
        </div>
        {cancel && !locked && <button type="button" onClick={cancel} aria-label="Fechar" className="rounded-full p-2 text-muted hover:bg-sheet hover:text-ink"><X size={20} /></button>}
      </div>

      <div data-tour="batch-steps"><Steps current={step} onSelect={setStep} disabled={locked} steps={[
        { label: "Relatórios", state: missing(FILES) ? "pending" : "ok", hint: source ? `os ${total} da rodada ${source.round}` : missing(FILES) ? (found.length ? "passa do limite" : "escolha os arquivos") : plural(total, "relatório") },
        { label: "Pedido e modelo", state: missing(REQUEST) ? "pending" : "ok", hint: missing(REQUEST) ? "falta preencher" : simulated ? "modo simulado" : modelName(body.main_model) },
        { label: "Reaproveitamento", state: "neutral", hint: simulated ? "não se aplica" : refresh ? "chama de novo" : "usa o que há guardado" },
        { label: "Revisar e executar", state: first.length ? "pending" : "ok", hint: first.length ? plural(problems.length, "pendência") : "tudo pronto" },
      ]} /></div>

      <div className="mt-4 space-y-6 rounded-2xl border border-line bg-sheet p-5 sm:p-6">
        <fieldset disabled={locked} className="min-w-0 space-y-6 disabled:opacity-60">
          {step === FILES && source && (
            <div className="text-sm"><p><b>{plural(total, "relatório")}</b>, os mesmos da rodada {source.round}. Para mudar os arquivos, crie outro backtest.</p>
              <ul className="mt-2 max-h-72 divide-y divide-line/70 overflow-y-auto rounded-lg border border-line text-[13px]">{source.items.map((i) => <li key={i.id} className="flex items-center gap-2 px-2.5 py-1.5">{i.photos.length ? <Images size={16} className="shrink-0 text-blueprint" /> : <FileText size={16} className="shrink-0 text-bad" />}<span className="min-w-0 flex-1 truncate"><span className="text-muted">{i.folder && `${i.folder}/`}</span>{i.file}</span>{!i.comparison_id && <span className="shrink-0 text-bad">não foi lido</span>}</li>)}</ul></div>
          )}
          {step === FILES && !source && (<>
          <div data-tour="batch-folder">
            <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}
              className={`flex min-h-40 flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-6 text-center transition-colors ${over ? "border-blueprint bg-blueprint-soft" : "border-line bg-paper/50"}`}>
              <b className="font-semibold">{found.length ? "Arraste mais arquivos ou pastas, ou clique para acrescentar" : "Arraste PDFs, fotos ou pastas para cá, ou clique para escolher"}</b>
              <div className="flex flex-wrap justify-center gap-2">
                <Pick icon={FileUp} label="Escolher arquivos" main onFiles={choose} accept={ACCEPT} />
                <Pick icon={FolderOpen} label="Escolher pasta" onFiles={choose} folder />
              </div>
              <span className="text-[13px] text-muted">Cada PDF vira um relatório. As fotos de uma mesma pasta viram um relatório só, e as escolhidas uma a uma também.<br />Até {limit} relatórios, {most} fotos em cada e {size} MB por arquivo.</span>
            </div>
            {found.length > 0 && (
              <div className="mt-3">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <p><b>{plural(reports.length, "relatório")}</b> <span className="text-muted">· {plural(found.length, "arquivo")}, {mb(found.reduce((s, f) => s + f.file.size, 0))}{ignored > 0 && ` · ${plural(ignored, "outro arquivo ignorado", "outros arquivos ignorados")}`}</span></p>
                  <button type="button" onClick={() => { setFound([]); setIgnored(0); setTitle(""); }} className="shrink-0 font-medium text-muted hover:text-bad">Limpar lista</button>
                </div>
                <ul className="mt-2 max-h-72 divide-y divide-line/70 overflow-y-auto rounded-lg border border-line text-[13px]">
                  {reports.map((r) => <ReportRow key={r.key} report={r} big={big} remove={discard} />)}
                </ul>
                {alone.length > 0 && <InfoBox tone="warn" className="mt-2">{alone.map((r) => r.name).join(", ")}: só há uma foto, e são precisas duas para comparar. Acrescente outra ou tire da lista; assim, aparece como falha na base.</InfoBox>}
                {crowded.length > 0 && <InfoBox tone="warn" className="mt-2">{crowded.map((r) => r.name).join(", ")}: passa de {most} fotos e aparece como falha na base. Separe em pastas, uma por local ou atendimento.</InfoBox>}
                {big.length > 0 && <InfoBox tone="tip" className="mt-2">{plural(big.length, "arquivo passa", "arquivos passam")} de {size} MB e não {big.length === 1 ? "será analisado" : "serão analisados"}: na base, {big.length === 1 ? "aparece" : "aparecem"} como falha.</InfoBox>}
              </div>
            )}
          </div>
          <label className="block text-sm"><span className="font-semibold">Nome do backtest</span> <span className="text-[12px] text-muted">opcional; vira o nome da base</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="Ex.: Pintura de agências, dezembro" className="mt-1 block w-full max-w-md rounded-lg border border-line px-3 py-1.5 outline-none focus:border-blueprint" />
          </label>
          </>)}
          {step === REQUEST && (<>
            <PromptBox value={prompt} onChange={setPrompt} presets={config.presets} onSubmit={() => setStep(REVIEW)} action="revisa" />
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2"><span className="text-sm font-semibold">Provedor</span>
                <ProviderPicker config={config} value={provider} disabled={locked} onChange={(id) => { const c = findChoice(config, id); setProvider(id); if (c) { setMain(c.main); setFast(c.fast); } }} /></div>
              <div className="flex flex-wrap items-center gap-2"><span className="flex items-center gap-1 text-sm font-semibold">Modelos <InfoTip text={<><b>Principal</b>: compara cada grupo.<br /><b>Rápido</b>: forma os grupos e escreve a conclusão.</>} /></span>
                <ModelCombobox label="Principal" value={main} onChange={setMain} options={options} defaultId={choice?.main} defaultProvider={provider || undefined} availableProviders={config.keyed_providers} hint="Compara cada grupo: prefira o modelo mais capaz." />
                <ModelCombobox label="Rápido" value={fast} onChange={setFast} options={options} defaultId={choice?.fast} defaultProvider={provider || undefined} availableProviders={config.keyed_providers} hint="Grupos e conclusão: um modelo mais barato costuma bastar." /></div>
              <label className="flex flex-wrap items-center gap-2 text-sm"><span className="flex items-center gap-1 font-semibold">Esforço <InfoTip text="Quanto o modelo pensa antes de responder. Mais esforço custa mais e demora mais. Nem todo modelo aceita." /></span>
                <select value={effort} onChange={(e) => setEffort(e.target.value)} className="rounded-lg border border-line bg-sheet px-2.5 py-1.5">{Object.entries(EFFORT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              {missing(REQUEST) && prompt.trim().length >= 3 && <p className="text-sm text-bad">{missing(REQUEST)}.</p>}
            </div>
          </>)}
          {step === REUSE && (simulated ? <p className="text-sm text-muted">No modo simulado, nenhum modelo é chamado e nenhuma resposta fica guardada.</p> : (
            <div role="radiogroup" aria-label="Respostas guardadas" className="grid gap-3 sm:grid-cols-2">
              {reuseOption(false, Database, "Usar as respostas guardadas", "Se as mesmas fotos já foram analisadas com este pedido e este modelo, a resposta volta na hora e sem custo. Só o que falta é chamado.")}
              {reuseOption(true, RefreshCw, "Chamar o modelo de novo", "Todas as chamadas são feitas e pagas. Serve para ver quanto a resposta varia de uma vez para outra. Repetir um relatório que falhou paga de novo também os grupos dele que já estavam prontos.")}
              {unchanged && !refresh && <InfoBox tone="tip" className="sm:col-span-2" title={`Nada mudou desde a rodada ${source!.round}`}>Pedido, modelos, esforço e instruções são os mesmos: as respostas guardadas voltam iguais. Mude algo no passo 2 ou chame o modelo de novo.</InfoBox>}
            </div>
          ))}
          {step === REVIEW && (
            <dl className="divide-y divide-line/70 text-sm">
              {([
                ["Relatórios", source ? `${total}, os mesmos da rodada ${source.round}` : found.length ? `${total}, em ${plural(found.length, "arquivo")}` : "nenhum"],
                ["Nome", source?.title ?? (title.trim() || "pela data de hoje")],
                ["Pedido", prompt.trim() || "vazio"],
                ["Modelos", simulated ? "modo simulado, nenhum modelo é chamado" : `${modelName(body.main_model)} (principal) e ${modelName(body.fast_model)} (rápido)`],
                ["Esforço", EFFORT[effort] ?? effort],
                ["Respostas guardadas", simulated ? "não se aplica" : refresh ? "não usa: todas as chamadas são pagas" : unchanged ? "usa, e nada mudou desde a rodada anterior" : "usa, quando há"],
                ...(source && source.mode === "api" ? [["Rodada anterior", `custou ${brl(source.items.reduce((s, i) => s + i.cost_brl, 0))}${source.elapsed_s ? ` e levou ${duration(source.elapsed_s)}` : ""}`]] : []),
              ] as [string, string][]).map(([k, v]) => <div key={k} className="grid gap-x-4 py-2 sm:grid-cols-[11rem_minmax(0,1fr)]"><dt className="text-muted">{k}</dt><dd className="whitespace-pre-line [overflow-wrap:anywhere]">{v}</dd></div>)}
            </dl>
          )}
          {step === REVIEW && problems.length > 0 && (
            <InfoBox tone="tip" title="Falta resolver"><ul className="mt-1 space-y-1">{problems.map((p) => <li key={p.text}>{p.step === REVIEW ? `${p.text}.` : <button type="button" onClick={() => setStep(p.step)} className="text-left underline decoration-line underline-offset-2 hover:text-blueprint">{p.text}</button>}</li>)}</ul></InfoBox>
          )}
        </fieldset>

        {error && <p role="alert" className="rounded-lg border border-bad/30 bg-[#fbefed] px-3 py-2 text-sm text-bad">{error}</p>}
        {missed && (
          <InfoBox tone="warn" title={plural(missed.files.length, "arquivo não foi enviado", "arquivos não foram enviados")}>
            <p className="line-clamp-3">{missed.files.map((f) => f.path).join(", ")}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" onClick={() => upload(missed.id, missed.files)} className="flex items-center gap-1.5 rounded-lg bg-blueprint px-3 py-1.5 font-semibold text-white"><RotateCcw size={14} /> Enviar de novo</button>
              <button type="button" onClick={() => begin(missed.id)} className="rounded-lg border border-line bg-sheet px-3 py-1.5 font-medium">Analisar sem eles</button>
              <button type="button" onClick={stop} className="rounded-lg px-3 py-1.5 text-muted hover:text-bad">Desistir do backtest</button>
            </div>
          </InfoBox>
        )}
        {!missed && (
          <div className="border-t border-line pt-4">
            {sending ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm" aria-live="polite">
                <Loader2 size={18} className="animate-spin text-blueprint" /><span className="tabular-nums">Enviando {sending.sent} de {sending.total}. Não feche esta página até terminar.</span>
                <div className="min-w-40 flex-1"><Meter value={sending.sent} max={sending.total} color="#2450b8" /></div>
                <button type="button" onClick={stop} className="rounded-lg border border-line px-3 py-1.5 font-medium hover:border-bad hover:text-bad">Cancelar envio</button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                {step > FILES && <button type="button" disabled={starting} onClick={() => setStep(step - 1)} className="flex items-center gap-1.5 rounded-lg border border-line px-3.5 py-2 text-sm font-medium hover:border-blueprint hover:text-blueprint"><ArrowLeft size={16} /> Voltar</button>}
                {step < REVIEW ? (
                  <button type="button" data-tour="batch-run" disabled={!!missing(step)} onClick={() => setStep(step + 1)} className="ml-auto flex items-center gap-1.5 rounded-lg bg-blueprint px-4 py-2 font-semibold text-white shadow-sm hover:bg-[#1d44a0] disabled:opacity-50">Avançar <ArrowRight size={17} /></button>
                ) : (<>
                  <span className="min-w-0 flex-1 basis-60 text-[13px] text-muted">{simulated ? "Modo simulado: nenhum modelo é chamado." : `Cada grupo de fotos de cada relatório é uma chamada ao modelo, paga${refresh ? "" : " se não houver resposta guardada"}.`}</span>
                  <button type="button" disabled={!!problems.length || starting} onClick={submit} className="flex items-center gap-2 rounded-lg bg-blueprint px-4 py-2 font-semibold text-white shadow-sm hover:bg-[#1d44a0] disabled:opacity-50">{starting ? <Loader2 size={17} className="animate-spin" /> : <Play size={17} />} Executar {source ? "rodada" : plural(total, "relatório")}</button>
                </>)}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Botão que abre o seletor do sistema. O de pasta esconde os arquivos no Windows, por isso são dois. */
function Pick({ icon: Icon, label, main, folder, accept, onFiles }: { icon: typeof FileUp; label: string; main?: boolean; folder?: boolean; accept?: string; onFiles: (l: FileList | null) => void }) {
  return (
    <label className={`flex cursor-pointer items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold focus-within:ring-2 focus-within:ring-blueprint/40 ${main ? "bg-blueprint text-white shadow-sm hover:bg-[#1d44a0]" : "border border-line bg-sheet hover:border-blueprint hover:text-blueprint"}`}>
      <input type="file" multiple accept={accept} {...(folder ? { webkitdirectory: "" } : {})} className="sr-only" onChange={(e) => { onFiles(e.target.files); e.target.value = ""; }} />
      <Icon size={17} aria-hidden /> {label}
    </label>
  );
}

/** Um relatório na lista; o de fotos abre para mostrar e tirar cada uma. */
function ReportRow({ report: r, big, remove }: { report: Report; big: Found[]; remove: (f: Found[]) => void }) {
  const [open, setOpen] = useState(false);
  const cross = (label: string, files: Found[]) => <button type="button" aria-label={`Tirar ${label}`} onClick={() => remove(files)} className="rounded p-1 text-muted hover:bg-[#f8e4e2] hover:text-bad"><X size={14} /></button>;
  const weight = (files: Found[]) => <span className={`shrink-0 tabular-nums ${files.some((f) => big.includes(f)) ? "font-semibold text-bad" : "text-muted"}`}>{mb(files.reduce((s, f) => s + f.file.size, 0))}</span>;
  const name = <span className="min-w-0 truncate" title={r.folder + r.name}><span className="text-muted">{r.folder}</span>{r.name}</span>;
  return (
    <li>
      <div className="flex items-center gap-2 px-2.5 py-1.5">
        {r.photos ? <Images size={16} className="shrink-0 text-blueprint" /> : <FileText size={16} className="shrink-0 text-bad" />}
        {r.photos ? (
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left hover:text-blueprint">
            {name}<span className="shrink-0 text-muted">· {plural(r.files.length, "foto")}</span><ChevronRight size={14} className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
          </button>
        ) : <span className="flex min-w-0 flex-1">{name}</span>}
        {weight(r.files)}{cross(r.name, r.files)}
      </div>
      {open && (
        <ul className="border-t border-line/70 bg-paper/50 py-1 pl-8 pr-2.5">
          {r.files.map((f) => {
            const file = f.path.slice(folderOf(f.path).length);
            return <li key={f.path} className="flex items-center gap-2 py-0.5"><span className="min-w-0 flex-1 truncate" title={file}>{file}</span>{weight([f])}{cross(file, [f])}</li>;
          })}
        </ul>
      )}
    </li>
  );
}
