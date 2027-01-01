import { AlertTriangle, Check } from "lucide-react";

export interface Step {
  label: string;
  /** situação em poucas palavras, sob o nome */
  hint: string;
  state: "ok" | "pending" | "neutral";
}

/** Passos de um envio. Dá para ir a qualquer um a qualquer hora; a marca diz se ainda falta algo nele. */
export function Steps({ steps, current, onSelect, disabled }: { steps: Step[]; current: number; onSelect: (n: number) => void; disabled?: boolean }) {
  return (
    <ol className="grid grid-cols-2 gap-2 lg:grid-cols-4" aria-label="Passos">
      {steps.map((s, i) => {
        const on = i === current;
        return (
          <li key={s.label} className="min-w-0">
            <button type="button" disabled={disabled} onClick={() => onSelect(i)} aria-current={on ? "step" : undefined}
              className={`flex h-full w-full items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors disabled:opacity-60 ${on ? "border-blueprint bg-sheet ring-2 ring-blueprint/25" : "border-line bg-sheet/70 hover:border-blueprint/50"}`}>
              <span className={`flex size-7 shrink-0 items-center justify-center rounded-full text-[13px] font-bold tabular-nums ${s.state === "pending" ? "bg-[#fdf1dc] text-warn" : s.state === "ok" && !on ? "bg-[#e3f2ea] text-ok" : on ? "bg-blueprint text-white" : "bg-paper text-muted"}`}>
                {s.state === "pending" && !on ? <AlertTriangle size={14} aria-label="falta algo" /> : s.state === "ok" && !on ? <Check size={15} strokeWidth={3} aria-hidden /> : i + 1}
              </span>
              <span className="min-w-0 leading-tight">
                <span className={`block text-sm font-semibold ${on ? "text-blueprint" : ""}`}>{s.label}</span>
                <span className={`mt-0.5 block truncate text-[12px] ${s.state === "pending" ? "font-medium text-warn" : "text-muted"}`} title={s.hint}>{s.hint}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
