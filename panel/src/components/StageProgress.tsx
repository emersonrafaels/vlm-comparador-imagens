import { Check } from "lucide-react";
import type { Run } from "../api";
import { STAGES } from "../format";

/** Etapas da análise: grupos → alinhamento → comparação → síntese (só com mais de um grupo). */
export function StageProgress({ run }: { run: Run }) {
  const stages = STAGES.filter((s) => s.id !== "synthesis" || run.pairs.length !== 1);
  const at = stages.findIndex((s) => s.id === run.stage);
  const done = run.pairs.filter((p) => p.status === "done" || p.status === "error").length;
  return (
    <ol className="grid" aria-label="Etapas da análise" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(4.5rem, 1fr))` }}>
      {stages.map((s, i) => {
        const made = run.completed_stages.includes(s.id), current = i === at && !made;
        return (
          <li key={s.id} className="relative flex min-w-0 flex-col items-center text-center" aria-current={current ? "step" : undefined}>
            {i < stages.length - 1 && <span aria-hidden className={`absolute left-1/2 top-3 h-0.5 w-full -translate-y-1/2 ${made ? "bg-blueprint" : "bg-line"}`} />}
            <span className={`relative z-10 flex size-6 items-center justify-center rounded-full border text-[11px] font-bold tabular-nums ${made ? "border-blueprint bg-blueprint text-white" : current ? "border-2 border-blueprint bg-sheet text-blueprint pulso" : "border-line bg-sheet text-muted"}`}>
              {made ? <Check size={13} strokeWidth={3} /> : i + 1}
            </span>
            <span className={`mt-1.5 text-[12px] leading-tight ${current ? "font-semibold text-blueprint" : made ? "" : "text-muted"}`}>
              {s.label}{s.id === "comparison" && current && run.pairs.length > 1 ? ` ${done}/${run.pairs.length}` : ""}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
