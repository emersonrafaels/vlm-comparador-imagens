import { useMemo } from "react";
import type { BatchItem, BatchProgress, CallTrace } from "../api";
import { duration, modelName } from "../format";
import { Tooltip } from "./ui/Tooltip";

type Look = "running" | "done" | "cache" | "error" | "canceled" | "queued";
const HATCH = "repeating-linear-gradient(135deg, #8593a6 0 3px, #c3ccd8 3px 6px)";
const LOOK: Record<Look, { label: string; fill: string; text: string }> = {
  queued: { label: "Na fila", fill: "#c3ccd8", text: "text-muted" },
  running: { label: "Em execução", fill: "#2450b8", text: "text-blueprint" },
  done: { label: "Concluída", fill: "#2f9a66", text: "text-ink" },
  cache: { label: "Resposta guardada", fill: HATCH, text: "text-muted" },
  error: { label: "Falhou", fill: "#d4483c", text: "text-bad" },
  canceled: { label: "Não foi feita", fill: "#e6ebf1", text: "text-muted" },
};
const lookOf = (c: CallTrace): Look => (c.status === "done" && c.from_cache ? "cache" : c.status);
const at = (s: string) => new Date(s).getTime() / 1000;
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600, 7200];
const tick = (s: number) => (s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)}${s % 60 ? `:${String(s % 60).padStart(2, "0")}` : ""} min` : `${(s / 3600).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h`);

/** Cada chamada ao modelo no tempo, por relatório: a espera na fila e a execução. O eixo conta do início da execução. */
export function CallTimeline({ progress, items, running }: { progress: BatchProgress; items: BatchItem[]; running: boolean }) {
  const { calls } = progress;
  const groups = useMemo(() => {
    const names = new Map(items.map((i, k) => [i.id, `${k + 1}. ${i.file}`])), out = new Map<string, CallTrace[]>();
    for (const c of calls) out.set(c.item_id, [...(out.get(c.item_id) ?? []), c]);
    return [...out].map(([id, list]) => ({ id, name: names.get(id) ?? "Relatório apagado", list }));
  }, [calls, items]);
  if (!calls.length) return <p className="text-sm text-muted">{running ? "As chamadas aparecem aqui quando os primeiros grupos ficam prontos." : "Nenhuma chamada registrada nesta execução."}</p>;

  const zero = progress.started_at ? at(progress.started_at) : at(calls[0].queued_at), now = at(progress.now);
  const first = Math.min(...calls.map((c) => at(c.queued_at)));
  const last = Math.max(first + 1, ...calls.map((c) => (c.ended_at ? at(c.ended_at) : running ? now : at(c.started_at ?? c.queued_at))));
  const span = last - first, x = (t: number) => (100 * (Math.min(Math.max(t, first), last) - first)) / span;
  const step = STEPS.find((s) => span / s <= 6) ?? 14400;
  const ticks: number[] = [];
  for (let t = Math.ceil((first - zero) / step) * step; t <= last - zero; t += step) ticks.push(t);
  const used = (Object.keys(LOOK) as Look[]).filter((k) => calls.some((c) => lookOf(c) === k) || (k === "queued" && calls.some((c) => c.started_at && at(c.started_at) - at(c.queued_at) > 0.5)));
  const cols = "grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)_4.5rem] items-center gap-x-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_6rem]";

  return (
    <div className="text-[13px]">
      <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted" aria-label="Legenda">
        {used.map((k) => <li key={k} className="flex items-center gap-1.5"><i className="h-2.5 w-4 rounded-sm" style={{ background: LOOK[k].fill }} />{LOOK[k].label}</li>)}
      </ul>
      <div className={`${cols} text-[11px] text-muted`} aria-hidden>
        <span /><span className="relative block h-4">{ticks.map((t) => x(t + zero) < 97 && <span key={t} className="absolute top-0 -translate-x-1/2 whitespace-nowrap tabular-nums first:translate-x-0" style={{ left: `${x(t + zero)}%` }}>{tick(t)}</span>)}</span><span className="text-right">Duração</span>
      </div>
      <div className="max-h-[26rem] overflow-y-auto border-t border-line/70">
        {groups.map((g) => (
          <section key={g.id} className="border-b border-line/70 py-1.5 last:border-b-0">
            <h5 className="truncate text-[13px] font-semibold" title={g.name}>{g.name}</h5>
            <ul>
              {g.list.map((c) => {
                const look = lookOf(c), from = c.started_at ? at(c.started_at) : null;
                const end = c.ended_at ? at(c.ended_at) : running ? now : from ?? at(c.queued_at);
                const took = from === null ? null : Math.max(0, end - from), wait = Math.max(0, (from ?? end) - at(c.queued_at));
                return (
                  <li key={c.id}>
                    <Tooltip className={`${cols} rounded hover:bg-paper`} content={<>
                      <b>{c.label}</b>: {LOOK[look].label.toLowerCase()}
                      {c.model && <><br />{modelName(c.model)}</>}
                      {took !== null && look !== "cache" && <><br />{duration(took)} de execução{wait > 0.5 && `, ${duration(wait)} na fila`}</>}
                      {c.output_tokens > 0 && <><br />{c.input_tokens.toLocaleString("pt-BR")} tokens de entrada, {c.output_tokens.toLocaleString("pt-BR")} de saída</>}
                      {c.error && <><br />{c.error}</>}
                    </>}>
                      <span className="truncate text-muted" title={c.label}>{c.label}</span>
                      <span className="relative block h-5">
                        {ticks.map((t) => <i key={t} aria-hidden className="absolute inset-y-0 w-px bg-line/60" style={{ left: `${x(t + zero)}%` }} />)}
                        {look !== "cache" && wait > 0 && <i className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full" style={{ left: `${x(at(c.queued_at))}%`, width: `${x(from ?? end) - x(at(c.queued_at))}%`, background: LOOK.queued.fill }} />}
                        {from !== null && <i className={`absolute top-1 h-3 rounded-[3px] ${look === "running" ? "pulso" : ""}`} style={{ left: `min(${x(from)}%, calc(100% - 4px))`, width: `max(4px, ${x(end) - x(from)}%)`, background: LOOK[look].fill }} />}
                      </span>
                      <span className={`truncate text-right tabular-nums ${LOOK[look].text}`}>{look === "done" || look === "running" ? duration(took ?? 0) : look === "cache" ? "guardada" : look === "error" ? "falhou" : look === "queued" ? "na fila" : "não feita"}</span>
                    </Tooltip>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
