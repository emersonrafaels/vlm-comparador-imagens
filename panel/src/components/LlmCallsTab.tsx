import { ChevronRight } from "lucide-react";
import type { Run } from "../api";
import { brl4, STAGES, TASK_LABELS } from "../format";
import { SectionToggle, useSection } from "./ui/Section";
import { InfoTip } from "./ui/Tooltip";

const COLORS = ["#c4d1ee", "#7a97d8", "#2450b8", "#4f74c9"];

/** Cada chamada ao modelo desta análise: tarefa, modelo, tempo, tokens, custo e o JSON devolvido. */
export function LlmCallsTab({ run }: { run: Run }) {
  const paid = run.calls.filter((c) => !c.from_cache);
  const input = (c: Run["calls"][number]) => c.input_tokens + c.cache_read_tokens + c.cache_write_tokens;
  const total = Object.values(run.stage_durations_s).reduce((s, v) => s + v, 0) || 1;
  const api = run.mode === "api";
  const unpriced = run.calls.some((c) => !c.priced);
  const totals = useSection("chamadas-totais"), times = useSection("chamadas-tempo"), calls = useSection("chamadas-lista");
  return (
    <div className="space-y-5">
      <section>
        <h3 className="flex font-semibold"><SectionToggle section={totals}>Totais da análise</SectionToggle></h3>
        <div {...totals.body} className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card label="Chamadas ao modelo" value={String(run.calls.length)} sub={paid.length < run.calls.length ? `${run.calls.length - paid.length} vieram do cache, sem custo` : undefined} />
        <Card label="Tokens (entrada / saída)" value={`${paid.reduce((s, c) => s + input(c), 0).toLocaleString("pt-BR")} / ${paid.reduce((s, c) => s + c.output_tokens, 0).toLocaleString("pt-BR")}`} />
        <Card label="Custo da análise" value={api ? brl4(run.cost_brl) : "simulado"} sub={!api ? undefined : unpriced ? "incompleto: há modelo sem preço cadastrado" : `US$ ${run.cost_usd.toFixed(5)}`} />
        <Card label="Tempo total" value={`${run.duration_s.toLocaleString("pt-BR")} s`} sub="os grupos são comparados em paralelo" />
        </div>
      </section>
      <section>
        <h3 className="flex font-semibold"><SectionToggle section={times}>Tempo por etapa</SectionToggle></h3>
        <div {...times.body} className="mt-2 flex h-6 overflow-hidden rounded-md text-[11px]">
          {STAGES.map((e, i) => {
            const t = run.stage_durations_s[e.id];
            return t === undefined ? null : (
              <div key={e.id} title={`${e.label}: ${t.toFixed(2)} s`} className="flex items-center justify-center overflow-hidden whitespace-nowrap px-1"
                style={{ width: `${Math.max(4, (100 * t) / total)}%`, background: COLORS[i], color: i < 2 ? "#12233f" : "white" }}>
                {(100 * t) / total > 12 ? `${e.label} ${t.toFixed(1)}s` : ""}
              </div>
            );
          })}
        </div>
      </section>
      <section>
      <h3 className="flex font-semibold"><SectionToggle section={calls}>Cada chamada ({run.calls.length})</SectionToggle></h3>
      <div {...calls.body} className="mt-1 space-y-3">
      <p className="flex flex-wrap items-center gap-1 text-sm text-muted">
        Prompts versão {run.prompts_version}{run.effort && ` · esforço ${run.effort}`}
        {!api && <> · Respostas simuladas <InfoTip term="simulated" /></>}
      </p>
      <ol className="space-y-2">
        {run.calls.map((c, i) => (
          <li key={i}>
            <details className="group rounded-xl border border-line bg-sheet">
              <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3">
                <ChevronRight size={16} className="shrink-0 transition group-open:rotate-90" />
                <span className="w-6 text-sm tabular-nums text-muted">{i + 1}</span>
                <span className="flex-1 font-medium">{c.label || TASK_LABELS[c.task] || c.task}</span>
                <span className="hidden text-sm text-muted md:inline">{c.model}{api && c.resolved_model && !c.model.endsWith(c.resolved_model) && ` → ${c.resolved_model}`}</span>
                <span className="w-20 text-right text-sm tabular-nums text-muted">{c.from_cache ? "cache" : `${c.duration_s.toFixed(1)} s`}</span>
                <span className="w-24 text-right text-sm tabular-nums text-muted">{!api ? "—" : c.priced ? `US$ ${c.cost_usd.toFixed(5)}` : "sem preço"}</span>
                <span className="hidden w-32 text-right text-sm tabular-nums text-muted sm:inline">{input(c).toLocaleString("pt-BR")} → {c.output_tokens.toLocaleString("pt-BR")}</span>
              </summary>
              <pre className="json max-h-[420px] overflow-auto border-t border-line bg-paper/60 px-4 py-3" dangerouslySetInnerHTML={{ __html: highlight(c.response) }} />
            </details>
          </li>
        ))}
      </ol>
      {!run.calls.length && <p className="text-sm text-muted">Nenhuma chamada terminou ainda.</p>}
      </div>
      </section>
    </div>
  );
}

function Card({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-line bg-sheet p-3">
      <div className="text-[13px] text-muted">{label}</div>
      <div className="mt-0.5 text-lg font-semibold tabular-nums">{value}</div>
      {sub && <div className="text-[12px] text-muted">{sub}</div>}
    </div>
  );
}

function highlight(obj: unknown): string {
  const esc = JSON.stringify(obj, null, 2).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return esc.replace(/("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g, (m) => {
    const cls = /^"/.test(m) ? (/:$/.test(m) ? "k" : "s") : /true|false|null/.test(m) ? "b" : "n";
    return `<span class="${cls}">${m}</span>`;
  });
}
