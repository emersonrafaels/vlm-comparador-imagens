import { ChevronRight, Loader2, Play, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fileUrl, type AppSettings, type ComparisonDetail, type PairingMode, type Run, type RunRequest } from "../api";
import { PAIRING, imageTitle, plural, specImages, stageLabels, toSpec } from "../format";
import { PairEditor, completeGroups, placeImage, sequenceGroups } from "./PairEditor";
import { PromptBox } from "./PromptBox";
import { Tooltip } from "./ui/Tooltip";

export type Draft = Pick<RunRequest, "prompt" | "pairing" | "pairs" | "group_size">;

interface Props {
  config: AppSettings;
  comparison: ComparisonDetail;
  /** análise aberta: a janela começa com o pedido e os grupos dela */
  last: Run | null;
  /** pedido escrito na tela de envio, ainda não analisado */
  draft?: Draft;
  /** modelos escolhidos no topo, com o provedor */
  models: { main: string; fast: string };
  start: (r: RunRequest) => void;
  busy: boolean;
  onClose: () => void;
}

/** Nova análise das mesmas imagens: o pedido e, se for preciso corrigir, os grupos. */
export function AnalyzeDialog({ config, comparison, last, draft, models, start, busy, onClose }: Props) {
  const { images } = comparison, two = images.length === 2;
  const from = last ?? draft;
  const lastGroups = (last ? last.pairs.map((p) => p.spec) : draft?.pairs ?? []).map(specImages);
  const [prompt, setPrompt] = useState(from?.prompt ?? config.presets[0]?.prompt ?? "");
  const [mode, setMode] = useState<PairingMode>(from?.pairing ?? "auto");
  const [groupSize, setGroupSize] = useState(from?.group_size ?? 2);
  const [groups, setGroups] = useState<string[][]>(lastGroups.length ? lastGroups : two ? sequenceGroups(images, 2) : []);
  const [adjusting, setAdjusting] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  const pairing: PairingMode = two ? "manual" : mode;
  const ready = completeGroups(groups);
  const problem = busy ? "Aguarde a análise atual terminar"
    : !config.api_available ? "Nenhum provedor com credencial: preencha config/.secrets.toml e reinicie"
    : !prompt.trim() ? "Escreva o que você quer saber"
    : pairing === "manual" && !ready.length ? "Forme ao menos um grupo" : "";
  // o mesmo pedido, concluído por inteiro, voltaria igual das respostas gravadas: aí o modelo é chamado de novo
  const same = !!last && last.status === "done" && last.pairs.every((p) => p.status === "done") && last.prompt === prompt.trim() && last.pairing === pairing
    && last.main_model === models.main && last.fast_model === models.fast
    && (pairing === "manual" ? JSON.stringify(ready) === JSON.stringify(lastGroups) : pairing === "auto" || last.group_size === groupSize);
  /** Um grupo ajustado à mão continua com o nome do grupo de onde veio a maior parte das fotos. */
  const named = (ids: string[]) => ({ ...toSpec(ids), subject: last?.pairs.find(({ spec }) => specImages(spec).filter((x) => ids.includes(x)).length * 2 > ids.length)?.spec.subject ?? "" });
  const submit = () => {
    if (problem) return;
    start({ prompt, pairing, pairs: pairing === "manual" ? ready.map(named) : [], group_size: groupSize, refresh: same });
    onClose();
  };
  const role = (id: string) => ready.flatMap((g, k) => (g.includes(id) ? [`${k + 1} · ${stageLabels(g.length)[g.indexOf(id)].toLowerCase()}`] : []))[0];

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="analisar" className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/60 p-3 sm:p-6">
      <div ref={box} tabIndex={-1} className={`surgir w-full rounded-2xl bg-sheet shadow-2xl outline-none ${adjusting && !two ? "max-w-5xl" : "max-w-2xl"}`}>
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 id="analisar" className="largo text-xl font-bold">{last ? "Analisar de novo" : "Analisar"}</h2>
            <p className="truncate text-[13px] text-muted">{comparison.title} · {plural(images.length, "foto")}{last && " · a análise atual continua no histórico"}</p>
          </div>
          <button type="button" aria-label="Fechar" onClick={onClose} className="rounded-full p-1.5 text-muted hover:bg-paper hover:text-ink"><X size={18} /></button>
        </header>
        <div className="space-y-5 px-5 py-5 sm:px-6">
          <PromptBox value={prompt} onChange={setPrompt} presets={config.presets} onSubmit={submit} />
          <section className="rounded-xl border border-line">
            <button type="button" aria-expanded={adjusting} onClick={() => setAdjusting(!adjusting)} className="flex w-full items-center gap-2 rounded-xl px-3.5 py-2.5 text-left hover:bg-paper/60">
              <ChevronRight size={16} className={`shrink-0 text-muted transition-transform ${adjusting ? "rotate-90" : ""}`} />
              <span className="min-w-0 flex-1"><b className="font-semibold">{two ? "Trocar o antes e o depois" : "Ajustar grupos"}</b>
                <span className="block text-[13px] text-muted">{two ? "Se a ordem das fotos estiver invertida." : `Formação ${PAIRING[mode]}${pairing === "manual" ? `, ${plural(ready.length, "grupo")}` : ""}. Abra se alguma foto ficou no grupo errado.`}</span></span>
            </button>
            {adjusting && (
              <div className="border-t border-line p-3.5">
                <PairEditor comparisonId={comparison.id} images={images} captionGroups={comparison.caption_groups} mode={mode} setMode={setMode} groups={groups} setGroups={setGroups} size={groupSize} setSize={setGroupSize} maxGroups={config.limits.max_pairs} maxSize={config.limits.max_group_images} />
                {!two && mode === "manual" && (
                  <ul className="mt-4 grid gap-2 border-t border-line pt-3 [grid-template-columns:repeat(auto-fill,minmax(104px,1fr))]" aria-label="Fotos">
                    {images.map((img, k) => {
                      const r = role(img.id);
                      return (
                        <li key={img.id}>
                          <button type="button" title={`${imageTitle(img)}: pôr no próximo espaço livre`} onClick={() => setGroups(placeImage(groups, img.id, config.limits.max_pairs))} className={`w-full overflow-hidden rounded-lg border bg-paper text-left text-[12px] hover:border-blueprint ${r ? "border-line" : "border-warn/60"}`}>
                            <span className="relative block h-16"><img src={fileUrl(comparison.id, "images", img.file)} alt={imageTitle(img)} loading="lazy" className="size-full object-cover" />
                              <span className="absolute left-1 top-1 rounded bg-ink/80 px-1 text-[11px] font-bold text-white">{k + 1}</span></span>
                            <span className={`block truncate px-1.5 py-0.5 ${r ? "text-blueprint" : "text-warn"}`}>{r ?? "fora dos grupos"}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </section>
        </div>
        <footer className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2 border-t border-line px-5 py-4 text-sm sm:px-6">
          <span className="mr-auto text-[13px] text-muted">{problem ? `${problem}.` : same && config.mode === "api" ? "Mesmo pedido e mesmos grupos: o modelo responde outra vez, com novo custo." : ""}</span>
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-2 font-medium text-muted hover:bg-paper hover:text-ink">Cancelar</button>
          <Tooltip content={problem}>
            <button type="button" onClick={submit} disabled={!!problem} className="flex items-center gap-2 rounded-lg bg-blueprint px-5 py-2 font-semibold text-white shadow-sm hover:bg-[#1d44a0] disabled:pointer-events-none disabled:opacity-50">
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />} Analisar
            </button>
          </Tooltip>
        </footer>
      </div>
    </div>
  );
}
