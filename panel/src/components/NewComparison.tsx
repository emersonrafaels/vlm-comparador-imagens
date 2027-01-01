import { ArrowLeftRight, FileText, FileUp, Image as ImageIcon, Images, Loader2, Play, Plus, Upload, X } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { api, type AppSettings, type ComparisonDetail } from "../api";
import { plural, stageLabels, toSpec } from "../format";
import type { Draft } from "./AnalyzeDialog";
import { PromptBox } from "./PromptBox";
import { Tooltip } from "./ui/Tooltip";

const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
const isImage = (f: File) => f.type.startsWith("image/") || /\.(jpe?g|png|webp|bmp|tiff?|gif)$/i.test(f.name);
const ACCEPT_IMAGE = "image/*";
const ACCEPT_ALL = "image/*,application/pdf,.pdf";

const present = (l: (File | null)[]) => l.filter((f): f is File => !!f);
/** A lista com o item `i` e o seguinte trocados. */
const swapAt = <T,>(l: T[], i: number): T[] => l.map((x, k) => (k === i ? l[i + 1] : k === i + 1 ? l[i] : x));

interface Props {
  config: AppSettings;
  /** enviado; com `run`, já começa a análise */
  created: (c: ComparisonDetail, draft: Draft, run: boolean) => void;
  cancel?: () => void;
}

// "antes, depois, durante" é a ordem alfabética com que o sistema entrega os arquivos
const moment = (f: File) => {
  const found = [/antes|before/i, /durante|during/i, /depois|after|(^|[^a-zà-ÿ])p[oó]s([^a-zà-ÿ]|$)/i].flatMap((r, i) => (r.test(f.name) ? [i] : []));
  return found.length === 1 ? found[0] : null;
};
/** Do antes ao depois, quando todos os nomes dizem o momento; senão, na ordem em que vieram. */
const inOrder = (list: File[]) => (list.every((f) => moment(f) !== null) ? [...list].sort((a, b) => moment(a)! - moment(b)!) : list);

/** Envio: as fotos do mesmo lugar (antes, durantes e depois) ou um PDF / fotos de vários lugares, mais o pedido. */
export function NewComparison({ config, created, cancel }: Props) {
  const [kind, setKind] = useState<"one" | "many">("one");
  const [slots, setSlots] = useState<(File | null)[]>([null, null]);
  const [files, setFiles] = useState<File[]>([]);
  const max = config.limits.max_group_images;
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState(config.presets[0]?.prompt ?? "");
  const [busy, setBusy] = useState<"run" | "send" | null>(null);
  const [error, setError] = useState("");

  /** Recebe arquivos de qualquer origem: PDF ou fotos demais para um grupo vão para o envio em conjunto. */
  const receive = (list: File[], slot?: number) => {
    const ok = list.filter((f) => isPdf(f) || isImage(f));
    const big = ok.find((f) => f.size > config.limits.max_file_mb * 1024 * 1024);
    setError(big ? `${big.name} passa do limite de ${config.limits.max_file_mb} MB.` : ok.length < list.length ? "Envie só imagens (JPG, PNG, WebP…) ou PDF." : "");
    const good = ok.filter((f) => f !== big);
    if (!good.length) return;
    if (kind === "many") { setFiles((f) => [...f, ...good]); return; }
    let placed = [...slots];
    if (good.length === 1 && slot !== undefined) placed[slot] = good[0];
    else {
      good.forEach((f) => { const free = placed.indexOf(null); if (free >= 0) placed[free] = f; else placed.push(f); });
      if (!placed.includes(null)) placed = inOrder(placed as File[]);
    }
    if (good.some(isPdf) || placed.length > max) { setKind("many"); setFiles(present(placed)); setSlots([null, null]); }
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

  /** Troca de aba levando os arquivos, quando cabem. */
  const choose = (k: "one" | "many") => {
    setError("");
    if (k === kind) return;
    if (k === "many") { setFiles(present(slots)); setSlots([null, null]); }
    else if (files.length <= max && !files.some(isPdf)) { const l: (File | null)[] = inOrder(files); while (l.length < 2) l.push(null); setSlots(l); setFiles([]); }
    setKind(k);
  };
  const setSlot = (i: number, f: File | null) => setSlots(slots.map((x, k) => (k === i ? f : x)));
  const labels = stageLabels(slots.length);

  const chosen = kind === "one" ? present(slots) : files;
  const enough = kind === "one" ? chosen.length === slots.length : chosen.some(isPdf) || chosen.length >= 2;
  const tooMany = chosen.length > config.limits.max_images;
  const missing = tooMany ? `São arquivos demais: o limite é ${config.limits.max_images}` : !enough ? (kind === "one" ? (slots.length === 2 ? "Escolha a imagem do antes e a do depois" : "Escolha a imagem de cada espaço ou tire o que sobrar") : "Escolha um PDF ou pelo menos duas imagens") : "";
  const problem = missing || (!prompt.trim() ? "Escreva o que você quer saber" : !config.api_available ? "Nenhum provedor com credencial: preencha config/.secrets.toml e reinicie" : "");

  const send = async (run: boolean) => {
    if (busy || missing || (run && problem)) return;
    setBusy(run ? "run" : "send");
    setError("");
    try {
      const c = await api.create(chosen, title);
      // nos espaços, quem diz a ordem é a pessoa: o grupo vai pronto
      const one = kind === "one";
      created(c, { prompt, pairing: one ? "manual" : "auto", pairs: one ? [toSpec(c.images.map((i) => i.id))] : [] }, run);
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
          <p className="text-muted">Envie o antes, o depois e, se houver, fotos do durante. Diga o que quer saber e o modelo aponta o que mudou.</p>
        </div>
        {cancel && <button type="button" onClick={cancel} aria-label="Fechar" className="rounded-full p-2 text-muted hover:bg-sheet hover:text-ink"><X size={20} /></button>}
      </div>

      <div className="space-y-6 rounded-2xl border border-line bg-sheet p-6">
        <div data-tour="upload">
          <div role="tablist" aria-label="O que enviar" className="mb-3 inline-flex rounded-lg bg-paper p-1 text-sm">
            {([["one", "Fotos do mesmo lugar", ImageIcon], ["many", "PDF ou vários locais", Images]] as const).map(([k, label, Icon]) => (
              <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => choose(k)}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 transition-colors ${kind === k ? "bg-sheet font-semibold text-blueprint shadow-sm" : "text-muted hover:text-ink"}`}><Icon size={16} aria-hidden />{label}</button>
            ))}
          </div>
          {kind === "one" ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {slots.map((f, i) => (
                  <Fragment key={i}>
                    {i > 0 && (
                      <Tooltip content="Trocar estas duas de lugar">
                        <button type="button" aria-label={`Trocar de lugar: ${labels[i - 1]} e ${labels[i]}`} disabled={!f && !slots[i - 1]} onClick={() => setSlots(swapAt(slots, i - 1))} className="rounded-full border border-line p-1.5 text-muted hover:border-blueprint hover:text-blueprint disabled:opacity-40"><ArrowLeftRight size={16} /></button>
                      </Tooltip>
                    )}
                    <div className={`min-w-0 flex-[1_1_160px] ${slots.length > 4 ? "max-w-[270px]" : ""}`}>
                      <DropSlot label={labels[i]} file={f} multiple onFiles={(l) => receive(l, i)} clear={() => setSlot(i, null)} remove={!f && slots.length > 2 ? () => setSlots(slots.filter((_, k) => k !== i)) : undefined} />
                    </div>
                  </Fragment>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
                <button type="button" disabled={slots.length >= max} onClick={() => setSlots([...slots.slice(0, -1), null, slots[slots.length - 1]])} className="flex items-center gap-1 rounded-lg border border-line bg-sheet px-2.5 py-1 font-medium text-ink hover:border-blueprint/50 disabled:opacity-50"><Plus size={14} /> Foto do durante</button>
                De 2 a {max} fotos do mesmo lugar, da mais antiga para a mais recente. Pode soltar todas de uma vez.
              </div>
            </>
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
            <Tooltip content={missing || "Só extrai as imagens: você confere, ajusta os grupos se precisar e analisa depois"}>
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

function DropSlot({ label, file, multiple, onFiles, clear, remove }: { label: string; file: File | null; multiple?: boolean; onFiles: (f: File[]) => void; clear: () => void; remove?: () => void }) {
  return (
    <div className="relative">
      <Drop accept={ACCEPT_IMAGE} multiple={multiple} onFiles={onFiles} label={`Escolher a imagem: ${label}`}
        className={`flex h-60 flex-col items-center justify-center gap-1 overflow-hidden rounded-xl border-2 text-center ${file ? "border-line bg-paper" : "border-dashed border-line bg-paper/50 px-4"}`}>
        {file ? <Preview file={file} className="size-full object-contain" /> : (
          <><ImageIcon size={28} className="text-blueprint" /><b className="font-semibold">{label}</b><span className="text-[13px] text-muted">Arraste, cole ou clique para escolher</span></>
        )}
      </Drop>
      {remove && <button type="button" aria-label={`Tirar o espaço: ${label}`} title="Tirar este espaço" onClick={remove} className="absolute right-2 top-2 rounded-full bg-sheet p-1.5 text-muted shadow hover:text-bad"><X size={15} /></button>}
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
