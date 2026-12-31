import { ArrowLeftRight, FileText, FileUp, Image as ImageIcon, Images, Loader2, Play, Upload, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { api, type AppSettings, type ComparisonDetail } from "../api";
import { plural } from "../format";
import type { Draft } from "./InputTab";
import { PromptBox } from "./PromptBox";
import { Tooltip } from "./ui/Tooltip";

const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
const isImage = (f: File) => f.type.startsWith("image/") || /\.(jpe?g|png|webp|bmp|tiff?|gif)$/i.test(f.name);
const ACCEPT_IMAGE = "image/*";
const ACCEPT_ALL = "image/*,application/pdf,.pdf";

interface Props {
  config: AppSettings;
  /** enviado; com `run`, já começa a análise */
  created: (c: ComparisonDetail, draft: Draft, run: boolean) => void;
  cancel?: () => void;
}

/** Envio: duas imagens (antes e depois) ou um PDF / várias imagens, mais o pedido. */
export function NewComparison({ config, created, cancel }: Props) {
  const [kind, setKind] = useState<"two" | "many">("two");
  const [slots, setSlots] = useState<(File | null)[]>([null, null]);
  const [files, setFiles] = useState<File[]>([]);
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState(config.presets[0]?.prompt ?? "");
  const [busy, setBusy] = useState<"run" | "send" | null>(null);
  const [error, setError] = useState("");

  /** Recebe arquivos de qualquer origem: PDF ou mais de duas imagens vão para o envio em conjunto. */
  const receive = (list: File[], slot?: number) => {
    const ok = list.filter((f) => isPdf(f) || isImage(f));
    const big = ok.find((f) => f.size > config.limits.max_file_mb * 1024 * 1024);
    setError(big ? `${big.name} passa do limite de ${config.limits.max_file_mb} MB.` : ok.length < list.length ? "Envie só imagens (JPG, PNG, WebP…) ou PDF." : "");
    const good = ok.filter((f) => f !== big);
    if (!good.length) return;
    if (kind === "many") { setFiles((f) => [...f, ...good]); return; }
    const placed = [...slots];
    if (good.length === 1 && slot !== undefined) placed[slot] = good[0];
    else if (good.length === 2 && !slots.some(Boolean)) { placed[0] = good[0]; placed[1] = good[1]; }
    else good.forEach((f) => { const free = placed.indexOf(null); if (free >= 0) placed[free] = f; else placed.push(f); });
    if (good.some(isPdf) || placed.length > 2) { setKind("many"); setFiles(placed.filter((f): f is File => !!f)); setSlots([null, null]); }
    else setSlots(placed);
  };

  // colar (Ctrl+V) uma captura de tela
  const latest = useRef(receive);
  latest.current = receive;
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const list = [...(e.clipboardData?.files ?? [])];
      if (list.length) { e.preventDefault(); latest.current(list); }
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, []);

  const chosen = kind === "two" ? slots.filter((f): f is File => !!f) : files;
  const enough = kind === "two" ? chosen.length === 2 : chosen.some(isPdf) || chosen.length >= 2;
  const tooMany = chosen.length > config.limits.max_images;
  const missing = tooMany ? `São arquivos demais: o limite é ${config.limits.max_images}` : !enough ? (kind === "two" ? "Escolha a imagem do antes e a do depois" : "Escolha um PDF ou pelo menos duas imagens") : "";
  const problem = missing || (!prompt.trim() ? "Escreva o que você quer saber" : !config.api_available ? "Nenhum provedor com credencial: preencha config/.secrets.toml e reinicie" : "");

  const send = async (run: boolean) => {
    if (busy || missing || (run && problem)) return;
    setBusy(run ? "run" : "send");
    setError("");
    try {
      const c = await api.create(chosen, title);
      // nos dois espaços, quem diz qual é o antes é a pessoa: o par vai pronto
      const two = kind === "two";
      created(c, { prompt, pairing: two ? "manual" : "auto", pairs: two ? [{ before: c.images[0].id, after: c.images[1].id }] : [] }, run);
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };

  return (
    <div className="mx-auto max-w-[980px] px-6 py-6">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div>
          <h2 className="largo text-[28px] font-bold leading-tight">Nova comparação</h2>
          <p className="text-muted">Envie o antes e o depois, diga o que quer saber e o modelo aponta o que mudou.</p>
        </div>
        {cancel && <button type="button" onClick={cancel} aria-label="Fechar" className="rounded-full p-2 text-muted hover:bg-sheet hover:text-ink"><X size={20} /></button>}
      </div>

      <div className="space-y-6 rounded-2xl border border-line bg-sheet p-6">
        <div data-tour="upload">
          <div role="tablist" aria-label="O que enviar" className="mb-3 inline-flex rounded-lg bg-paper p-1 text-sm">
            {([["two", "Duas imagens", ImageIcon], ["many", "PDF ou várias imagens", Images]] as const).map(([k, label, Icon]) => (
              <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => { setKind(k); setError(""); }}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 transition-colors ${kind === k ? "bg-sheet font-semibold text-blueprint shadow-sm" : "text-muted hover:text-ink"}`}><Icon size={16} aria-hidden />{label}</button>
            ))}
          </div>
          {kind === "two" ? (
            <div className="grid items-center gap-3 sm:grid-cols-[1fr_auto_1fr]">
              <DropSlot label="Antes" file={slots[0]} onFiles={(f) => receive(f, 0)} clear={() => setSlots([null, slots[1]])} />
              <Tooltip content="Trocar o antes com o depois">
                <button type="button" aria-label="Trocar o antes com o depois" disabled={!chosen.length} onClick={() => setSlots([slots[1], slots[0]])} className="mx-auto rounded-full border border-line p-2 text-muted hover:border-blueprint hover:text-blueprint disabled:opacity-40"><ArrowLeftRight size={18} /></button>
              </Tooltip>
              <DropSlot label="Depois" file={slots[1]} onFiles={(f) => receive(f, 1)} clear={() => setSlots([slots[0], null])} />
            </div>
          ) : (
            <Drop accept={ACCEPT_ALL} multiple onFiles={receive} className="flex min-h-36 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-line bg-paper/50 px-6 py-6 text-center">
              <FileUp size={28} className="text-blueprint" />
              <b className="font-semibold">Arraste um PDF ou as imagens, ou clique para escolher</b>
              <span className="text-[13px] text-muted">As imagens do PDF são extraídas com a legenda e a página. Até {config.limits.max_images} imagens e {config.limits.max_file_mb} MB por arquivo.</span>
            </Drop>
          )}
          {kind === "many" && files.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-2">
              {files.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex max-w-full items-center gap-2 rounded-lg border border-line bg-sheet py-1 pl-1.5 pr-1 text-[13px]">
                  {isPdf(f) ? <FileText size={22} className="shrink-0 text-bad" /> : <Preview file={f} className="size-9 shrink-0 rounded object-cover" />}
                  <span className="max-w-52 truncate" title={f.name}>{f.name}</span>
                  <button type="button" aria-label={`Tirar ${f.name}`} onClick={() => setFiles(files.filter((_, k) => k !== i))} className="rounded p-1 text-muted hover:bg-[#f8e4e2] hover:text-bad"><X size={14} /></button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <PromptBox value={prompt} onChange={setPrompt} presets={config.presets} onSubmit={() => send(true)} />

        <label className="block text-sm"><span className="font-semibold">Título</span> <span className="text-[12px] text-muted">opcional</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="Sem título, usa o nome dos arquivos" className="mt-1 block w-full max-w-md rounded-lg border border-line px-3 py-1.5 outline-none focus:border-blueprint" />
        </label>

        {error && <p role="alert" className="rounded-lg border border-bad/30 bg-[#fbefed] px-3 py-2 text-sm text-bad">{error}</p>}
        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <Tooltip content={problem}>
            <button type="button" data-tour="run" onClick={() => send(true)} disabled={!!problem || !!busy} className="flex items-center gap-2 rounded-lg bg-blueprint px-5 py-2 font-semibold text-white shadow-sm hover:bg-[#1d44a0] disabled:pointer-events-none disabled:opacity-50">
              {busy === "run" ? <Loader2 size={17} className="animate-spin" /> : <Play size={17} />}{busy === "run" ? "Enviando…" : "Analisar"}
            </button>
          </Tooltip>
          {kind === "many" && (
            <Tooltip content={missing || "Só extrai as imagens: você confere, forma os pares e analisa depois"}>
              <button type="button" onClick={() => send(false)} disabled={!!missing || !!busy} className="flex items-center gap-2 rounded-lg border border-line px-4 py-2 font-medium hover:border-blueprint/50 disabled:pointer-events-none disabled:opacity-50">
                {busy === "send" ? <Loader2 size={17} className="animate-spin" /> : <Upload size={17} />} Conferir as imagens antes
              </button>
            </Tooltip>
          )}
          <span className="text-[13px] text-muted">{problem ? `${problem}.` : kind === "many" ? plural(chosen.length, "arquivo") : ""}</span>
        </div>
      </div>
    </div>
  );
}

function DropSlot({ label, file, onFiles, clear }: { label: string; file: File | null; onFiles: (f: File[]) => void; clear: () => void }) {
  return (
    <div className="relative">
      <Drop accept={ACCEPT_IMAGE} onFiles={onFiles} label={`Escolher a imagem: ${label}`}
        className={`flex h-60 flex-col items-center justify-center gap-1 overflow-hidden rounded-xl border-2 text-center ${file ? "border-line bg-paper" : "border-dashed border-line bg-paper/50 px-4"}`}>
        {file ? <Preview file={file} className="size-full object-contain" /> : (
          <><ImageIcon size={28} className="text-blueprint" /><b className="font-semibold">{label}</b><span className="text-[13px] text-muted">Arraste, cole ou clique para escolher</span></>
        )}
      </Drop>
      {file && (
        <>
          <span className="pointer-events-none absolute left-2.5 top-2.5 rounded-md bg-ink/80 px-2 py-0.5 text-[12px] font-semibold uppercase tracking-wide text-white">{label}</span>
          <button type="button" aria-label={`Tirar a imagem: ${label}`} onClick={clear} className="absolute right-2 top-2 rounded-full bg-sheet p-1.5 text-muted shadow hover:text-bad"><X size={15} /></button>
          <p className="mt-1 truncate text-[12px] text-muted" title={file.name}>{file.name}</p>
        </>
      )}
    </div>
  );
}

/** Área de soltar que também é o botão de escolher arquivo. */
function Drop({ accept, multiple, onFiles, className, label, children }: { accept: string; multiple?: boolean; onFiles: (f: File[]) => void; className: string; label?: string; children: React.ReactNode }) {
  const [over, setOver] = useState(false);
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); onFiles([...e.dataTransfer.files]); };
  return (
    <label onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}
      className={`${className} cursor-pointer transition-colors focus-within:border-blueprint hover:border-blueprint/60 ${over ? "!border-blueprint !bg-blueprint-soft" : ""}`}>
      <input type="file" accept={accept} multiple={multiple} aria-label={label} className="sr-only" onChange={(e) => { onFiles([...(e.target.files ?? [])]); e.target.value = ""; }} />
      {children}
    </label>
  );
}

function Preview({ file, className }: { file: File; className: string }) {
  const url = useMemo(() => URL.createObjectURL(file), [file]);
  const [broken, setBroken] = useState(false);
  return broken ? <span className="p-2 text-[13px] text-muted">sem prévia</span> : <img src={url} alt="" className={className} onError={() => setBroken(true)} />;
}
