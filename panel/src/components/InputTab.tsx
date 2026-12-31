import { FileText, Loader2, Play, Plus, ZoomIn } from "lucide-react";
import { useState } from "react";
import { fileUrl, type AppSettings, type ComparisonDetail, type PairingMode, type PairSpec, type Run, type RunRequest } from "../api";
import { imageTitle, origin, plural } from "../format";
import { PairEditor, completePairs, placeImage, sequencePairs } from "./PairEditor";
import { PromptBox } from "./PromptBox";
import type { LightboxItem } from "./ui/Lightbox";
import { Card } from "./ui/Panel";
import { InfoTip, Tooltip } from "./ui/Tooltip";

export type Draft = Pick<RunRequest, "prompt" | "pairing" | "pairs">;

interface Props {
  config: AppSettings;
  comparison: ComparisonDetail;
  /** última análise: o formulário começa com o pedido e os pares dela */
  last: Run | null;
  /** pedido escrito na tela de envio, ainda não analisado */
  draft?: Draft;
  start: (r: RunRequest) => void;
  running: boolean;
  openPhoto: (items: LightboxItem[], index: number) => void;
}

/** Imagens da comparação e o pedido: monte os pares, escreva o que quer saber e analise. */
export function InputTab({ config, comparison, last, draft, start, running, openPhoto }: Props) {
  const { images } = comparison, two = images.length === 2;
  const from = last ?? draft;
  const lastPairs = last ? last.pairs.map((p) => ({ before: p.spec.before, after: p.spec.after })) : draft?.pairs;
  const [prompt, setPrompt] = useState(from?.prompt ?? config.presets[0]?.prompt ?? "");
  const [mode, setMode] = useState<PairingMode>(from?.pairing ?? "auto");
  const [pairs, setPairs] = useState<PairSpec[]>(lastPairs?.length ? lastPairs : two ? sequencePairs(images) : []);
  const [refresh, setRefresh] = useState(false);

  const pairing: PairingMode = two ? "manual" : mode;
  const ready = completePairs(pairs);
  const problem = running ? "Aguarde a análise atual terminar"
    : !config.api_available ? "Nenhum provedor com credencial: preencha config/.secrets.toml e reinicie"
    : !prompt.trim() ? "Escreva o que você quer saber"
    : pairing === "manual" && !ready.length ? "Forme ao menos um par" : "";
  const submit = () => { if (!problem) start({ prompt, pairing, pairs: pairing === "manual" ? ready : [], refresh }); };
  const items = images.map((i) => ({ url: fileUrl(comparison.id, "images", i.file), caption: `${imageTitle(i)} · ${origin(i)}` }));
  const role = (id: string) => (pairing === "manual" ? ready.flatMap((p, k) => (p.before === id ? [`${two ? "" : `${k + 1} · `}antes`] : p.after === id ? [`${two ? "" : `${k + 1} · `}depois`] : [])) : []);

  return (
    <div className="space-y-5">
      <Card title="Pedido">
        <div className="space-y-5">
          <PairEditor comparisonId={comparison.id} images={images} mode={mode} setMode={setMode} pairs={pairs} setPairs={setPairs} maxPairs={config.limits.max_pairs} />
          <PromptBox value={prompt} onChange={setPrompt} presets={config.presets} onSubmit={submit} />
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
            <Tooltip content={problem}>
              <button type="button" onClick={submit} disabled={!!problem} className="flex items-center gap-2 rounded-lg bg-blueprint px-4 py-2 font-semibold text-white shadow-sm hover:bg-[#1d44a0] disabled:pointer-events-none disabled:opacity-50">
                {running ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />}{running ? "Analisando…" : comparison.runs.length ? "Analisar de novo" : "Analisar"}
              </button>
            </Tooltip>
            {comparison.runs.length > 0 && config.mode === "api" && (
              <label className="flex cursor-pointer items-center gap-2 text-muted"><input type="checkbox" checked={refresh} onChange={(e) => setRefresh(e.target.checked)} className="size-4 accent-blueprint" />Ignorar respostas gravadas <InfoTip term="cache" /></label>
            )}
            {problem && !running && <span className="text-[13px] text-muted">{problem}.</span>}
          </div>
        </div>
      </Card>

      <section data-tour="gallery">
        <h3 className="mb-2 font-semibold">{plural(images.length, "imagem", "imagens")}</h3>
        {comparison.pdfs.length > 0 && (
          <p className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">Extraídas de
            {comparison.pdfs.map((p) => <a key={p} href={fileUrl(comparison.id, "original", p)} target="_blank" rel="noreferrer" className="flex items-center gap-1 font-medium text-blueprint hover:underline"><FileText size={14} />{p}</a>)}
          </p>
        )}
        <ul className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(190px,1fr))]">
          {images.map((img, k) => (
            <li key={img.id} className="group relative overflow-hidden rounded-xl border border-line bg-sheet">
              <button type="button" onClick={() => openPhoto(items, k)} aria-label={`Ampliar a imagem ${k + 1}`} className="relative block h-36 w-full bg-paper">
                <img src={items[k].url} alt={imageTitle(img)} loading="lazy" className="size-full object-contain" />
                <span className="absolute inset-0 hidden items-center justify-center bg-ink/30 text-white group-hover:flex"><ZoomIn size={22} /></span>
              </button>
              <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-ink/80 px-1.5 text-[12px] font-bold tabular-nums text-white">{k + 1}</span>
              <div className="p-2.5 text-[13px]">
                <p className="line-clamp-2 font-medium leading-snug" title={imageTitle(img)}>{imageTitle(img)}</p>
                <p className="truncate text-[12px] text-muted" title={origin(img)}>{origin(img)}</p>
                {img.taken_at && <p className="text-[12px] text-muted">Foto de {new Date(img.taken_at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</p>}
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  {role(img.id).map((r) => <span key={r} className="rounded bg-blueprint-soft px-1.5 text-[11px] font-semibold text-blueprint">{r}</span>)}
                  {!role(img.id).length && img.hint && <Tooltip content="Sugerido pela legenda ou pelo nome do arquivo"><span className="cursor-help rounded bg-paper px-1.5 text-[11px] font-semibold text-muted">{img.hint === "before" ? "antes?" : "depois?"}</span></Tooltip>}
                  {!two && mode === "manual" && <button type="button" onClick={() => setPairs(placeImage(pairs, img.id, config.limits.max_pairs))} className="ml-auto flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[12px] font-medium text-blueprint hover:bg-blueprint-soft"><Plus size={13} /> usar no par</button>}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
