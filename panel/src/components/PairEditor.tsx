import { ArrowLeftRight, ListOrdered, MousePointerClick, Plus, Sparkles, Trash2, X, type LucideIcon } from "lucide-react";
import { Fragment } from "react";
import { fileUrl, type ImageItem, type PairingMode } from "../api";
import { stageLabels } from "../format";
import { InfoTip } from "./ui/Tooltip";

const MODES: { id: PairingMode; label: string; icon: LucideIcon; hint: string }[] = [
  { id: "auto", label: "Automático", icon: Sparkles, hint: "Junta as fotos do mesmo lugar e põe em ordem: antes, durante e depois. Cada grupo pode ter um tamanho. Se as legendas não bastam, o modelo rápido olha as imagens, em uma chamada a mais." },
  { id: "sequence", label: "Em sequência", icon: ListOrdered, hint: "Agrupa na ordem em que as fotos foram lidas, com o número de fotos que você escolher. Se as legendas ou as seções do PDF disserem “antes”, “durante” e “depois”, elas decidem os grupos." },
  { id: "manual", label: "À mão", icon: MousePointerClick, hint: "Você monta cada grupo, do antes ao depois. Clique numa foto abaixo para pôr no próximo espaço livre." },
];

/** Grupo em edição: ids do antes ao depois; vazio = espaço ainda sem foto. */
type Group = string[];

interface Props {
  comparisonId: string;
  images: ImageItem[];
  /** grupos que as legendas definem */
  captionGroups: Group[];
  mode: PairingMode;
  setMode: (m: PairingMode) => void;
  groups: Group[];
  setGroups: (g: Group[]) => void;
  /** fotos por grupo em sequência */
  size: number;
  setSize: (n: number) => void;
  maxGroups: number;
  maxSize: number;
}

/** De `size` em `size`, na ordem das imagens; dentro de cada grupo, a legenda acerta a ordem quando pode. */
export function sequenceGroups(images: ImageItem[], size: number, max = Infinity): Group[] {
  const order = { before: 0, during: 1, after: 2 };
  const out: Group[] = [];
  for (let i = 0; i + 1 < images.length && out.length < max; i += size) {
    const part = images.slice(i, i + size), hints = part.map((x) => x.hint);
    const known = !hints.includes(null) && ["before", "after"].every((m) => hints.filter((h) => h === m).length === 1);
    out.push((known ? [...part].sort((a, b) => order[a.hint!] - order[b.hint!]) : part).map((x) => x.id));
  }
  return out;
}

/** Só os grupos com antes e depois, sem os espaços do durante que ficaram vazios. */
export const completeGroups = (groups: Group[]) => groups.filter((g) => g[0] && g[g.length - 1]).map((g) => g.filter(Boolean));

/** Coloca a imagem no primeiro espaço livre dos grupos (ou abre um grupo novo). */
export function placeImage(groups: Group[], id: string, max: number): Group[] {
  const k = groups.findIndex((g) => g.includes(""));
  if (k >= 0) return groups.map((g, i) => (i === k ? g.map((x, s) => (s === g.indexOf("") ? id : x)) : g));
  return groups.length < max ? [...groups, [id, ""]] : groups;
}

/** Como as imagens viram grupos, do antes ao depois. Com duas imagens, basta dizer qual é qual. */
export function PairEditor({ comparisonId, images, captionGroups, mode, setMode, groups, setGroups, size, setSize, maxGroups, maxSize }: Props) {
  const set = (k: number, g: Group) => setGroups(groups.map((x, i) => (i === k ? g : x)));
  const fill = (n: number) => setGroups(sequenceGroups(images, n, maxGroups));
  const two = images.length === 2;
  const current = MODES.find((m) => m.id === mode)!;
  const sizes = Array.from({ length: Math.min(maxSize, images.length) - 1 }, (_, i) => i + 2);
  const sizePicker = (
    <label className="flex items-center gap-1.5 text-[13px] text-muted">Fotos por grupo
      <select value={size} onChange={(e) => { const n = Number(e.target.value); setSize(n); if (mode === "manual") fill(n); }} className="rounded-md border border-line bg-sheet px-1.5 py-0.5 text-ink">
        {sizes.map((n) => <option key={n} value={n}>{n} ({stageLabels(n).map((l) => l.toLowerCase()).join(", ")})</option>)}
      </select>
    </label>
  );
  return (
    <div data-tour="pairing">
      <h3 className="flex items-center gap-1.5 font-semibold">{two ? "Antes e depois" : "Grupos: antes, durante e depois"} <InfoTip term={two ? "pair" : "pairing"} /></h3>
      {!two && (
        <>
          <div role="radiogroup" aria-label="Formação dos grupos" className="mt-1.5 inline-flex flex-wrap rounded-lg border border-line bg-sheet p-0.5 text-sm">
            {MODES.map((m) => {
              const Icon = m.icon;
              return (
                <button key={m.id} type="button" role="radio" aria-checked={mode === m.id}
                  onClick={() => { setMode(m.id); if (m.id === "manual" && !completeGroups(groups).length) { if (captionGroups.length) setGroups(captionGroups.slice(0, maxGroups)); else fill(size); } }}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1 transition-colors ${mode === m.id ? "bg-blueprint-soft font-semibold text-blueprint shadow-sm" : "text-muted hover:text-ink"}`}><Icon size={15} aria-hidden />{m.label}</button>
              );
            })}
          </div>
          <p className="mt-1.5 text-[13px] text-muted">{current.hint}</p>
          {mode === "sequence" && <div className="mt-2">{sizePicker}</div>}
        </>
      )}
      {(two || mode === "manual") && (
        <>
          <ul className={`mt-2 grid items-start gap-2.5 ${two ? "max-w-xl" : groups.some((g) => g.length > 2) ? "" : "lg:grid-cols-2"}`}>
            {groups.map((g, k) => {
              const labels = stageLabels(g.length);
              return (
                <li key={k} className="flex items-center gap-2 rounded-xl border border-line bg-sheet p-2.5">
                  {!two && <span className="w-5 shrink-0 text-center text-[13px] font-bold tabular-nums text-muted">{k + 1}</span>}
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                    {g.map((id, i) => (
                      <Fragment key={i}>
                        {i > 0 && <button type="button" aria-label={`Trocar de lugar: ${labels[i - 1]} e ${labels[i]}${two ? "" : `, grupo ${k + 1}`}`} title="Trocar estas duas de lugar" onClick={() => set(k, g.map((x, s) => (s === i - 1 ? g[i] : s === i ? g[i - 1] : x)))} className="shrink-0 rounded-md p-1 text-muted hover:bg-blueprint-soft hover:text-blueprint"><ArrowLeftRight size={16} /></button>}
                        <Slot label={labels[i]} comparisonId={comparisonId} images={images} value={id} fixed={two} onChange={(v) => set(k, g.map((x, s) => (s === i ? v : x)))}
                          remove={g.length > 2 ? () => set(k, g.filter((_, s) => s !== i)) : undefined} />
                      </Fragment>
                    ))}
                  </div>
                  {!two && (
                    <span className="flex shrink-0 flex-col gap-1">
                      <button type="button" disabled={g.length >= maxSize} aria-label={`Incluir foto do durante no grupo ${k + 1}`} title="Incluir foto do durante" onClick={() => set(k, [...g.slice(0, -1), "", g[g.length - 1]])} className="rounded-md p-1.5 text-muted hover:bg-blueprint-soft hover:text-blueprint disabled:pointer-events-none disabled:opacity-40"><Plus size={16} /></button>
                      <button type="button" aria-label={`Remover o grupo ${k + 1}`} title="Remover o grupo" onClick={() => setGroups(groups.filter((_, i) => i !== k))} className="rounded-md p-1.5 text-muted hover:bg-[#f8e4e2] hover:text-bad"><Trash2 size={16} /></button>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {!two && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              <button type="button" disabled={groups.length >= maxGroups} onClick={() => setGroups([...groups, Array(size).fill("")])} className="flex items-center gap-1 rounded-lg border border-line bg-sheet px-2.5 py-1 font-medium hover:border-blueprint/50 disabled:opacity-50"><Plus size={14} /> Novo grupo</button>
              <button type="button" onClick={() => fill(size)} className="rounded-lg border border-line bg-sheet px-2.5 py-1 hover:border-blueprint/50">Preencher em sequência</button>
              {captionGroups.length > 0 && <button type="button" onClick={() => setGroups(captionGroups.slice(0, maxGroups))} className="rounded-lg border border-line bg-sheet px-2.5 py-1 hover:border-blueprint/50">Usar as legendas</button>}
              {sizePicker}
              {groups.length > 0 && <button type="button" onClick={() => setGroups([])} className="rounded-lg px-2.5 py-1 text-muted hover:text-bad">Limpar</button>}
              {groups.length >= maxGroups && <span className="text-[13px] text-muted">Limite de {maxGroups} grupos por análise.</span>}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Slot({ label, comparisonId, images, value, onChange, fixed, remove }: { label: string; comparisonId: string; images: ImageItem[]; value: string; onChange: (v: string) => void; fixed: boolean; remove?: () => void }) {
  const img = images.find((i) => i.id === value);
  return (
    <div className="relative min-w-0 max-w-64 flex-[1_1_120px]">
      <label className="block text-[12px]">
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
      {remove && <button type="button" aria-label={`Tirar do grupo: ${label}`} title="Tirar do grupo" onClick={remove} className="absolute right-0 top-0 rounded p-0.5 text-muted hover:bg-[#f8e4e2] hover:text-bad"><X size={13} /></button>}
    </div>
  );
}
