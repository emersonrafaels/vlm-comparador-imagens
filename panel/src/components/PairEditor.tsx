import { ArrowLeftRight, ArrowRight, ListOrdered, MousePointerClick, Plus, Sparkles, Trash2, type LucideIcon } from "lucide-react";
import { fileUrl, type ImageItem, type PairingMode, type PairSpec } from "../api";
import { InfoTip } from "./ui/Tooltip";

const MODES: { id: PairingMode; label: string; icon: LucideIcon; hint: string }[] = [
  { id: "auto", label: "Automático", icon: Sparkles, hint: "O modelo rápido lê as legendas e as imagens, junta as que mostram o mesmo lugar e decide qual é o antes. É a única opção que faz uma chamada a mais." },
  { id: "sequence", label: "Em sequência", icon: ListOrdered, hint: "Imagem 1 com 2, 3 com 4 e assim por diante, na ordem abaixo. Se a legenda disser “antes” e “depois”, ela decide o lado." },
  { id: "manual", label: "À mão", icon: MousePointerClick, hint: "Você escolhe o antes e o depois de cada par. O botão “usar no par”, nas imagens abaixo, preenche o próximo espaço livre." },
];

interface Props {
  comparisonId: string;
  images: ImageItem[];
  mode: PairingMode;
  setMode: (m: PairingMode) => void;
  pairs: PairSpec[];
  setPairs: (p: PairSpec[]) => void;
  maxPairs: number;
}

/** 1 com 2, 3 com 4…; a legenda, quando diz os dois momentos, decide o lado. */
export function sequencePairs(images: ImageItem[], max = Infinity): PairSpec[] {
  const out: PairSpec[] = [];
  for (let i = 0; i + 1 < images.length && out.length < max; i += 2) {
    const [a, b] = [images[i], images[i + 1]];
    out.push(a.hint === "after" && b.hint === "before" ? { before: b.id, after: a.id } : { before: a.id, after: b.id });
  }
  return out;
}

export const completePairs = (pairs: PairSpec[]) => pairs.filter((p) => p.before && p.after);

/** Coloca a imagem no primeiro espaço livre dos pares (ou abre um par novo). */
export function placeImage(pairs: PairSpec[], id: string, max: number): PairSpec[] {
  const k = pairs.findIndex((p) => !p.before || !p.after);
  if (k >= 0) return pairs.map((p, i) => (i !== k ? p : p.before ? { ...p, after: id } : { ...p, before: id }));
  return pairs.length < max ? [...pairs, { before: id, after: "" }] : pairs;
}

/** Como as imagens viram pares de antes e depois. Com duas imagens, basta dizer qual é qual. */
export function PairEditor({ comparisonId, images, mode, setMode, pairs, setPairs, maxPairs }: Props) {
  const set = (k: number, p: Partial<PairSpec>) => setPairs(pairs.map((x, i) => (i === k ? { ...x, ...p } : x)));
  const two = images.length === 2;
  const current = MODES.find((m) => m.id === mode)!;
  return (
    <div data-tour="pairing">
      <h3 className="flex items-center gap-1.5 font-semibold">{two ? "Antes e depois" : "Pares de antes e depois"} <InfoTip term={two ? "pair" : "pairing"} /></h3>
      {!two && (
        <>
          <div role="radiogroup" aria-label="Formação dos pares" className="mt-1.5 inline-flex flex-wrap rounded-lg border border-line bg-sheet p-0.5 text-sm">
            {MODES.map((m) => {
              const Icon = m.icon;
              return (
                <button key={m.id} type="button" role="radio" aria-checked={mode === m.id}
                  onClick={() => { setMode(m.id); if (m.id === "manual" && !completePairs(pairs).length) setPairs(sequencePairs(images, maxPairs)); }}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1 transition-colors ${mode === m.id ? "bg-blueprint-soft font-semibold text-blueprint shadow-sm" : "text-muted hover:text-ink"}`}><Icon size={15} aria-hidden />{m.label}</button>
              );
            })}
          </div>
          <p className="mt-1.5 text-[13px] text-muted">{current.hint}</p>
        </>
      )}
      {(two || mode === "manual") && (
        <>
          <ul className={`mt-2 grid gap-2.5 ${two ? "max-w-xl" : "lg:grid-cols-2"}`}>
            {pairs.map((p, k) => (
              <li key={k} className="flex items-center gap-2 rounded-xl border border-line bg-sheet p-2.5">
                {!two && <span className="w-5 shrink-0 text-center text-[13px] font-bold tabular-nums text-muted">{k + 1}</span>}
                <Slot label="Antes" comparisonId={comparisonId} images={images} value={p.before} onChange={(v) => set(k, { before: v })} fixed={two} />
                <ArrowRight size={16} className="shrink-0 text-muted" aria-hidden />
                <Slot label="Depois" comparisonId={comparisonId} images={images} value={p.after} onChange={(v) => set(k, { after: v })} fixed={two} />
                <span className="flex shrink-0 flex-col gap-1">
                  <button type="button" aria-label={`Trocar antes e depois${two ? "" : ` do par ${k + 1}`}`} title="Trocar antes e depois" onClick={() => set(k, { before: p.after, after: p.before })} className="rounded-md p-1.5 text-muted hover:bg-blueprint-soft hover:text-blueprint"><ArrowLeftRight size={16} /></button>
                  {!two && <button type="button" aria-label={`Remover o par ${k + 1}`} title="Remover o par" onClick={() => setPairs(pairs.filter((_, i) => i !== k))} className="rounded-md p-1.5 text-muted hover:bg-[#f8e4e2] hover:text-bad"><Trash2 size={16} /></button>}
                </span>
              </li>
            ))}
          </ul>
          {!two && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              <button type="button" disabled={pairs.length >= maxPairs} onClick={() => setPairs([...pairs, { before: "", after: "" }])} className="flex items-center gap-1 rounded-lg border border-line bg-sheet px-2.5 py-1 font-medium hover:border-blueprint/50 disabled:opacity-50"><Plus size={14} /> Novo par</button>
              <button type="button" onClick={() => setPairs(sequencePairs(images, maxPairs))} className="rounded-lg border border-line bg-sheet px-2.5 py-1 hover:border-blueprint/50">Preencher em sequência</button>
              {pairs.length > 0 && <button type="button" onClick={() => setPairs([])} className="rounded-lg px-2.5 py-1 text-muted hover:text-bad">Limpar</button>}
              {pairs.length >= maxPairs && <span className="text-[13px] text-muted">Limite de {maxPairs} pares por análise.</span>}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Slot({ label, comparisonId, images, value, onChange, fixed }: { label: string; comparisonId: string; images: ImageItem[]; value: string; onChange: (v: string) => void; fixed: boolean }) {
  const img = images.find((i) => i.id === value);
  return (
    <label className="min-w-0 flex-1 text-[12px]">
      <span className="font-semibold text-muted">{label}</span>
      <span className={`mt-0.5 flex h-24 items-center justify-center overflow-hidden rounded-lg border ${img ? "border-line bg-paper" : "border-dashed border-muted/40 bg-paper/60 text-muted"}`}>
        {img ? <img src={fileUrl(comparisonId, "images", img.file)} alt="" className="size-full object-contain" /> : "escolha"}
      </span>
      {fixed ? <span className="mt-1 block truncate" title={img?.name}>{img?.name}</span> : (
        <select value={value} onChange={(e) => onChange(e.target.value)} className="mt-1 w-full truncate rounded-md border border-line bg-sheet px-1 py-0.5">
          <option value="">—</option>
          {images.map((i, n) => <option key={i.id} value={i.id}>{n + 1}. {i.caption || i.name}{i.page ? ` (p. ${i.page})` : ""}</option>)}
        </select>
      )}
    </label>
  );
}
