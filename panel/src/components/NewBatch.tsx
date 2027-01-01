import { ChevronRight, FileText, FileUp, FolderOpen, Images, Loader2, Play, RotateCcw, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { api, type AppSettings } from "../api";
import { modelName, plural } from "../format";
import { PromptBox } from "./PromptBox";
import { InfoBox } from "./ui/InfoBox";
import { Meter } from "./ui/Panel";
import { InfoTip, Tooltip } from "./ui/Tooltip";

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

/** Um relatório do lote: um PDF ou as fotos de uma mesma pasta. */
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
  models: { main: string; fast: string };
  /** lote enviado e começado */
  created: (id: string) => void;
  cancel?: () => void;
}

/** Novo lote: os PDFs e as fotos, o pedido e o envio, um arquivo por vez. */
export function NewBatch({ config, models, created, cancel }: Props) {
  const [found, setFound] = useState<Found[]>([]);
  const [ignored, setIgnored] = useState(0);
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState((config.presets.find((p) => p.id === "service") ?? config.presets[0])?.prompt ?? "");
  const [error, setError] = useState("");
  const [over, setOver] = useState(false);
  const [sending, setSending] = useState<{ id: string; sent: number; total: number } | null>(null);
  const [missed, setMissed] = useState<{ id: string; files: Found[] } | null>(null);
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
  const problem = !found.length ? "Escolha os PDFs, as fotos ou uma pasta"
    : reports.length > limit ? `São ${reports.length} relatórios: o limite é ${limit} por lote. Divida em lotes menores`
    : !prompt.trim() ? "Escreva o que você quer saber"
    : !config.api_available ? "Nenhum provedor com credencial: preencha config/.secrets.toml e reinicie" : "";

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
    created(id); // mesmo sem começar, o lote existe: a tela dele tem o botão de analisar
  };
  const submit = async () => {
    if (problem || sending) return;
    setError("");
    try { await upload((await api.createBatch({ title, prompt, main_model: models.main, fast_model: models.fast })).id, reports.flatMap((r) => r.files)); }
    catch (e) { setError((e as Error).message); setSending(null); }
  };
  const stop = () => {
    const id = sending?.id ?? missed?.id;
    abort.current?.abort();
    setSending(null); setMissed(null);
    if (id) api.removeBatch(id).catch(() => undefined);
  };

  const button = "flex items-center gap-2 rounded-lg px-4 py-2 font-semibold";
  return (
    <div className="mx-auto max-w-[980px] px-4 py-6 sm:px-6">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div>
          <h2 className="largo flex items-center gap-2 text-[28px] font-bold leading-tight">Novo lote <InfoTip term="batch" /></h2>
          <p className="text-muted">Escolha vários PDFs e fotos, ou uma pasta inteira. Tudo é analisado com o mesmo pedido e o resultado sai numa base em Excel.</p>
        </div>
        {cancel && !sending && <button type="button" onClick={cancel} aria-label="Fechar" className="rounded-full p-2 text-muted hover:bg-sheet hover:text-ink"><X size={20} /></button>}
      </div>

      <div className="space-y-6 rounded-2xl border border-line bg-sheet p-5 sm:p-6">
        <fieldset disabled={!!sending || !!missed} className="min-w-0 space-y-6 disabled:opacity-60">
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
          <PromptBox value={prompt} onChange={setPrompt} presets={config.presets} onSubmit={submit} />
          <label className="block text-sm"><span className="font-semibold">Nome do lote</span> <span className="text-[12px] text-muted">opcional; vira o nome da base</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="Ex.: Pintura de agências, dezembro" className="mt-1 block w-full max-w-md rounded-lg border border-line px-3 py-1.5 outline-none focus:border-blueprint" />
          </label>
        </fieldset>

        {error && <p role="alert" className="rounded-lg border border-bad/30 bg-[#fbefed] px-3 py-2 text-sm text-bad">{error}</p>}
        {missed && (
          <InfoBox tone="warn" title={plural(missed.files.length, "arquivo não foi enviado", "arquivos não foram enviados")}>
            <p className="line-clamp-3">{missed.files.map((f) => f.path).join(", ")}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" onClick={() => upload(missed.id, missed.files)} className="flex items-center gap-1.5 rounded-lg bg-blueprint px-3 py-1.5 font-semibold text-white"><RotateCcw size={14} /> Enviar de novo</button>
              <button type="button" onClick={() => begin(missed.id)} className="rounded-lg border border-line bg-sheet px-3 py-1.5 font-medium">Analisar sem eles</button>
              <button type="button" onClick={stop} className="rounded-lg px-3 py-1.5 text-muted hover:text-bad">Desistir do lote</button>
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
                <Tooltip content={problem}>
                  <button type="button" data-tour="batch-run" onClick={submit} disabled={!!problem} className={`${button} bg-blueprint text-white shadow-sm hover:bg-[#1d44a0] disabled:pointer-events-none disabled:opacity-50`}><Play size={17} /> {found.length ? `Analisar ${plural(reports.length, "relatório")}` : "Analisar"}</button>
                </Tooltip>
                <span className="min-w-0 flex-1 basis-60 text-[13px] text-muted">{problem ? `${problem}.` : config.mode === "simulated" ? "Modo simulado: nenhum modelo é chamado." : `Com ${modelName(models.main)}. Cada grupo de fotos de cada relatório é uma chamada paga.`}</span>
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
