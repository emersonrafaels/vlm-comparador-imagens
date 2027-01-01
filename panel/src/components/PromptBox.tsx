import { useId } from "react";
import type { Preset } from "../api";
import { Tooltip } from "./ui/Tooltip";

/** Campo do pedido, com os modelos prontos de config/prompts.toml. */
export function PromptBox({ value, onChange, presets, onSubmit, action = "analisa" }: { value: string; onChange: (v: string) => void; presets: Preset[]; onSubmit?: () => void; /** o que Ctrl + Enter faz, no texto de ajuda */ action?: string }) {
  const id = useId();
  return (
    <div data-tour="prompt">
      <label htmlFor={id} className="font-semibold">O que você quer saber?</label>
      <div className="mb-2 mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Pedidos prontos">
        {presets.map((p) => (
          <Tooltip key={p.id} content={p.prompt}>
            <button type="button" aria-pressed={value === p.prompt} onClick={() => onChange(p.prompt)}
              className={`rounded-full border px-2.5 py-1 text-[13px] transition-colors ${value === p.prompt ? "border-blueprint bg-blueprint-soft font-semibold text-blueprint" : "border-line bg-sheet text-muted hover:border-blueprint/50 hover:text-ink"}`}>{p.label}</button>
          </Tooltip>
        ))}
      </div>
      <textarea id={id} value={value} onChange={(e) => onChange(e.target.value)} rows={4} maxLength={8000}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onSubmit?.(); } }}
        placeholder="Ex.: o que mudou na fachada entre as fotos? A pintura foi concluída?"
        className="w-full resize-y rounded-lg border border-line bg-sheet px-3 py-2 leading-relaxed outline-none focus:border-blueprint" />
      <p className="mt-0.5 text-[12px] text-muted">Escolha um pedido pronto e edite, ou escreva o seu. Ctrl + Enter {action}.</p>
    </div>
  );
}
