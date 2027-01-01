import { AlertTriangle, ChevronRight, Loader2, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, type ChangeLevel, type Metrics } from "../api";
import { brl, brl4, LEVEL, LEVELS, modelName, pct, plural, secs, TASK_LABELS, when } from "../format";
import { LevelBadge } from "./ResultTab";
import { InfoBox } from "./ui/InfoBox";
import { Card, Kpi, Meter, ago } from "./ui/Panel";
import { SectionToggle, ToggleAll, useSection } from "./ui/Section";
import { InfoTip, Tooltip } from "./ui/Tooltip";

const PAGE = 10;

/** Operação: volume, custo, tempo e o registro das análises gravadas nesta máquina. */
export function OperationsView({ openRun }: { openRun: (comparison: string, run: string) => void }) {
  const [m, setM] = useState<Metrics | null>(null);
  const [loading, setLoading] = useState(false);
  const [updated, setUpdated] = useState<Date | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setLoading(true);
    try { setM(await api.metrics()); setUpdated(new Date()); setError(""); } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const totals = useSection("op-totais");

  if (!m) return <div className="flex h-full items-center justify-center gap-3 text-muted">{error ? <><AlertTriangle className="text-bad" />{error}<button type="button" onClick={load} className="rounded-lg border border-line bg-sheet px-3 py-1.5 text-sm">Tentar de novo</button></> : <Loader2 className="animate-spin" />}</div>;
  const unpriced = m.tasks.some((t) => !t.priced);
  return (
    <div className="mx-auto max-w-[1180px] space-y-5 px-6 py-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h2 className="largo text-[28px] font-bold">Operação</h2><p className="text-sm text-muted">Tudo o que está gravado nesta instalação. O modo simulado entra no volume, mas não no custo nem no tempo.</p></div>
        <div className="flex flex-wrap items-center gap-3 text-sm"><ToggleAll />{updated && <span className="text-muted">Atualizado {ago(updated)}</span>}
          <button type="button" onClick={load} disabled={loading} className="flex items-center gap-1.5 rounded-lg border border-line bg-sheet px-3 py-1.5 font-medium hover:bg-paper disabled:opacity-60"><RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Atualizar</button></div>
      </div>
      {error && <p className="text-sm text-bad">{error}</p>}
      <section data-tour="ops-kpis">
        <h3 className="flex font-semibold"><SectionToggle section={totals}>Totais</SectionToggle></h3>
        <div {...totals.body} className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Análises" value={m.runs.toLocaleString("pt-BR")} sub={`${plural(m.comparisons, "comparação", "comparações")} · ${plural(m.pairs, "grupo")}`} />
        <Kpi label="Mudanças encontradas" value={m.changes.toLocaleString("pt-BR")} sub={m.pairs ? `${(m.changes / m.pairs).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} por grupo, em média` : undefined} />
        <Kpi label="Custo com a API" value={brl(m.cost_brl)} sub={unpriced ? "incompleto: há modelo sem preço cadastrado" : `US$ ${m.cost_usd.toFixed(4)}`} />
        <Kpi label="Tempo típico por análise" value={secs(m.median_run_s)} sub="mediana das concluídas" help={<InfoTip text="Metade das análises concluídas no modo API leva menos do que isso." />} />
        </div>
      </section>
      {m.failed_runs > 0 && <InfoBox tone="warn" title={plural(m.failed_runs, "análise terminou com erro", "análises terminaram com erro")}>Abra a análise na lista abaixo para ver o motivo.</InfoBox>}
      <section className="grid gap-5 lg:grid-cols-3">
        <Daily days={m.by_day} metric="n" />
        <Daily days={m.by_day} metric="cost_brl" />
        <Levels m={m} />
      </section>
      <Tasks m={m} />
      <Recent m={m} openRun={openRun} />
    </div>
  );
}

function Daily({ days, metric }: { days: Metrics["by_day"]; metric: "n" | "cost_brl" }) {
  const data = days.slice(-30);
  const max = Math.max(...data.map((d) => d[metric]), metric === "n" ? 1 : 0.0001);
  const total = data.reduce((s, d) => s + d[metric], 0);
  const day = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  return (
    <Card section={metric === "n" ? "op-dias" : "op-custos"} title={metric === "n" ? "Análises por dia" : "Custo por dia"} sub={data.length ? `${data.length > 1 ? `Últimos ${data.length} dias` : "1 dia"} com atividade · total ${metric === "n" ? total : brl4(total)}` : undefined}>
      {data.length ? (
        <div className="flex h-36 items-end gap-1 border-b border-line">
          {data.map((d) => (
            <Tooltip key={d.day} className="relative flex h-full min-w-0 max-w-14 flex-1 flex-col justify-end" content={`${day(d.day)}: ${plural(d.n, "análise")} · ${brl4(d.cost_brl)}`}>
              <div className="flex h-full flex-col justify-end">
                {data.length <= 7 && <span className="mb-0.5 text-center text-[11px] font-medium tabular-nums">{metric === "n" ? d.n : brl(d.cost_brl).replace("R$", "")}</span>}
                <div className="rounded-t bg-[#2a78d6]" style={{ height: `${d[metric] ? Math.max(2, ((100 * d[metric]) / max) * 0.8) : 0}%` }} />
                <span className="mt-1 truncate text-center text-[10px] tabular-nums text-muted">{day(d.day)}</span>
              </div>
            </Tooltip>
          ))}
        </div>
      ) : <p className="text-sm text-muted">Sem atividade ainda.</p>}
    </Card>
  );
}

function Levels({ m }: { m: Metrics }) {
  const total = LEVELS.reduce((s, l) => s + m.levels[l], 0);
  return (
    <Card section="op-niveis" title="Tamanho das mudanças" help={<InfoTip term="level" />} sub={total ? plural(total, "grupo analisado", "grupos analisados") : undefined}>
      {total ? <ul className="space-y-2.5 text-sm">{LEVELS.map((l: ChangeLevel) => <li key={l}><div className="mb-1 flex justify-between"><span>{LEVEL[l].label}</span><span className="tabular-nums"><b>{m.levels[l]}</b> <span className="text-muted">{pct(m.levels[l] / total)}</span></span></div><Meter value={m.levels[l]} max={total} color={LEVEL[l].mark} /></li>)}</ul> : <p className="text-sm text-muted">Nenhum grupo analisado ainda.</p>}
    </Card>
  );
}

function Tasks({ m }: { m: Metrics }) {
  const rows = [...m.tasks].sort((a, b) => b.cost_usd - a.cost_usd);
  const total = rows.reduce((s, t) => s + t.cost_usd, 0) || 1;
  const th = "px-3 py-2 text-right font-medium";
  return (
    <Card section="op-tarefas" tour="ops-tasks" title="Chamadas ao modelo por tarefa" sub="Só chamadas reais à API.">
      {rows.length ? (
        <div className="-mx-5 overflow-x-auto"><table className="w-full min-w-[780px] text-sm">
          <thead className="text-left text-[13px] text-muted"><tr><th className="px-5 py-2 font-medium">Tarefa</th><th className="px-3 py-2 font-medium">Modelo</th><th className={th}>Chamadas</th><th className={th}>Tempo típico</th><th className={th}>Maior tempo</th><th className={th}>Tokens (entrada / saída)</th><th className={th}>Custo</th><th className="w-32 px-5 py-2 font-medium">% do custo</th></tr></thead>
          <tbody className="tabular-nums">{rows.map((t) => (
            <tr key={t.task + t.model} className="border-t border-line/70">
              <td className="px-5 py-2">{TASK_LABELS[t.task] ?? t.task}</td><td className="px-3 py-2 text-[13px] text-muted">{t.model}</td>
              <td className="px-3 py-2 text-right">{t.calls}{t.from_cache > 0 && <span className="text-muted"> ({t.from_cache} do cache)</span>}</td>
              <td className="px-3 py-2 text-right">{secs(t.p50_s)}</td><td className="px-3 py-2 text-right">{secs(t.max_s)}</td>
              <td className="px-3 py-2 text-right">{t.input_tokens.toLocaleString("pt-BR")} / {t.output_tokens.toLocaleString("pt-BR")}</td>
              <td className="px-3 py-2 text-right">{t.priced ? `US$ ${t.cost_usd.toFixed(4)}` : "sem preço"}</td>
              <td className="px-5 py-2"><div className="flex items-center gap-2"><Meter value={t.cost_usd} max={total} height={6} /><span className="w-9 text-right text-[12px] text-muted">{pct(t.cost_usd / total)}</span></div></td>
            </tr>))}</tbody>
        </table></div>
      ) : <p className="text-sm text-muted">Ainda não houve chamadas reais à API.</p>}
    </Card>
  );
}

function Recent({ m, openRun }: { m: Metrics; openRun: (comparison: string, run: string) => void }) {
  const [filter, setFilter] = useState<"all" | "api" | "simulated" | "error">("all");
  const [shown, setShown] = useState(PAGE);
  const list = m.recent.filter((r) => filter === "all" || (filter === "error" ? r.status === "error" : r.mode === filter));
  return (
    <Card section="op-recentes" tour="ops-runs" title="Análises recentes" sub="Clique para abrir o resultado."
      aside={<div className="flex rounded-lg bg-paper p-0.5 text-sm">{([["all", "Todas"], ["api", "API"], ["simulated", "Simuladas"], ["error", "Com erro"]] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={filter === k} onClick={() => { setFilter(k); setShown(PAGE); }} className={`rounded-md px-2.5 py-1 ${filter === k ? "bg-sheet font-semibold shadow-sm" : "text-muted hover:text-ink"}`}>{l}</button>)}</div>}>
      {!list.length ? <p className="text-sm text-muted">Nenhuma análise aqui.</p> : (
        <ul className="-mx-5 divide-y divide-line/70 border-t border-line/70">{list.slice(0, shown).map((r) => (
          <li key={r.id}><button type="button" onClick={() => openRun(r.comparison_id, r.id)} className="group grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 px-5 py-2.5 text-left text-sm hover:bg-paper/60">
            <span className="min-w-0"><b className="block truncate font-medium">{r.title}</b><span className="block truncate text-[12px] text-muted">{when(r.created_at)} · {r.mode === "api" ? modelName(r.main_model) : "simulada"} · {r.prompt}</span></span>
            <span className="flex items-center gap-3 text-[13px] tabular-nums">
              {r.status === "error" ? <span className="flex items-center gap-1 font-medium text-bad"><AlertTriangle size={13} /> erro</span> : r.status === "canceled" ? <span className="text-muted">cancelada</span> : r.status === "running" ? <span className="flex items-center gap-1 text-blueprint"><Loader2 size={13} className="animate-spin" /> em andamento</span> : r.change_level && <LevelBadge level={r.change_level} />}
              <span className="hidden w-14 text-right text-muted md:block">{secs(r.duration_s)}</span><span className="hidden w-20 text-right md:block">{r.mode === "api" ? brl4(r.cost_brl) : "—"}</span></span>
            <ChevronRight size={16} className="text-muted transition group-hover:translate-x-0.5 group-hover:text-ink" />
          </button></li>))}</ul>
      )}
      {list.length > shown && <button type="button" onClick={() => setShown(shown + PAGE)} className="mt-3 w-full rounded-lg border border-line py-1.5 text-sm font-medium text-muted hover:bg-paper hover:text-ink">Mostrar mais ({list.length - shown})</button>}
    </Card>
  );
}
