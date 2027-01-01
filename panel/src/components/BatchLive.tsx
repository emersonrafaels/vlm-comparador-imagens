import { ChevronDown, Loader2, StopCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Batch, type BatchItem, type BatchProgress } from "../api";
import { brl4, duration, plural } from "../format";
import { CallTimeline } from "./CallTimeline";
import { Kpi, Meter } from "./ui/Panel";
import { InfoTip, Tooltip } from "./ui/Tooltip";

const POLL_MS = 1500;
export const isRunning = (b?: Pick<Batch, "status"> | null) => b?.status === "running" || b?.status === "stopping";
export const isFinished = (i: BatchItem) => i.status === "done" || i.status === "error";

/** Acompanhamento de uma rodada, renovado enquanto ela roda e mais uma vez quando termina. */
export function useProgress(id: string, running: boolean) {
  const [progress, setProgress] = useState<BatchProgress | null>(null);
  const [all, setAll] = useState(false);
  const load = useCallback(() => api.batchProgress(id, all).then(setProgress).catch(() => undefined), [id, all]); // servidor antigo: sem acompanhamento
  useEffect(() => {
    load();
    if (!running) return;
    const t = window.setInterval(load, POLL_MS);
    return () => window.clearInterval(t);
  }, [load, running]);
  return { progress, all, setAll };
}

/** Barra presa ao topo enquanto a rodada roda: dá para acompanhar e interromper de qualquer ponto da página. */
export function LiveBar({ batch, progress, busy, stop }: { batch: Batch; progress: BatchProgress | null; busy: boolean; stop: () => void }) {
  const ended = batch.items.filter(isFinished).length, stopping = batch.status === "stopping";
  return (
    <div role="status" className="sticky top-2 z-20 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-blueprint/30 bg-sheet px-4 py-2.5 text-sm shadow-md">
      <span className="flex items-center gap-2 font-semibold"><Loader2 size={16} className="animate-spin text-blueprint" />{stopping ? "Interrompendo" : "Em execução"}</span>
      <span className="tabular-nums">{ended} de {plural(batch.items.length, "relatório")}</span>
      <span className="order-last min-w-full flex-1 sm:order-none sm:min-w-24"><Meter value={ended} max={Math.max(1, batch.items.length)} color="#2450b8" /></span>
      {progress && <span className="tabular-nums text-muted">{duration(progress.elapsed_s)}{progress.eta_s !== null && !stopping && `, faltam cerca de ${duration(progress.eta_s)}`}</span>}
      <Tooltip side="bottom" content="Os relatórios em análise terminam e os outros ficam na fila. O que ficou pronto está salvo.">
        <button type="button" disabled={busy || stopping} onClick={stop} className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-line px-3 py-1.5 font-medium hover:border-bad hover:text-bad disabled:opacity-50"><StopCircle size={15} />{stopping ? "Terminando os abertos" : "Interromper"}</button>
      </Tooltip>
    </div>
  );
}

const stageOf = (i: BatchItem) =>
  isFinished(i) ? "ready" : i.status === "queued" ? "queued" : i.stage === "reading" ? "reading" : i.stage === "comparison" || i.stage === "alignment" ? "comparison" : i.stage === "synthesis" ? "synthesis" : "pairing";
const STAGES = [
  { id: "queued", label: "Na fila", help: "Esperando a vez. Poucos relatórios são analisados ao mesmo tempo (parallel_pdfs, em config/settings.toml)." },
  { id: "reading", label: "Lendo as fotos", help: "Extrai as fotos do PDF, com as legendas. Roda no servidor, sem modelo. Numa nova rodada, as fotos já estão lidas." },
  { id: "pairing", label: "Formando grupos", help: "Junta as fotos do mesmo lugar, do antes ao depois. Só chama o modelo quando as legendas não bastam." },
  { id: "comparison", label: "Comparando", help: "Encaixa as fotos e pede ao modelo principal uma comparação por grupo." },
  { id: "synthesis", label: "Concluindo", help: "O modelo rápido escreve a conclusão do relatório, quando há mais de um grupo." },
  { id: "ready", label: "Terminados", help: "Com resultado ou com falha." },
] as const;

/** Onde está cada relatório, da fila ao fim. */
function Stages({ items, running }: { items: BatchItem[]; running: boolean }) {
  const count: Record<string, number> = {};
  items.forEach((i) => { const s = stageOf(i); count[s] = (count[s] ?? 0) + 1; });
  return (
    <ol className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-6" aria-label="Relatórios em cada etapa">
      {STAGES.map((s) => {
        const n = count[s.id] ?? 0, on = running && n > 0 && s.id !== "queued" && s.id !== "ready";
        return (
          <li key={s.id} className={on ? "bg-blueprint-soft" : "bg-sheet"}>
            <Tooltip className="block h-full cursor-help px-3 py-2" content={s.help}>
              <span className={`largo block text-xl font-bold leading-none tabular-nums ${on ? "text-blueprint" : n ? "" : "text-muted/60"}`}>{n}</span>
              <span className={`mt-1 block text-[12px] leading-tight ${on ? "font-semibold text-blueprint" : "text-muted"}`}>{s.label}</span>
            </Tooltip>
          </li>
        );
      })}
    </ol>
  );
}

const thousand = (n: number) => (n < 1000 ? String(n) : n < 1e6 ? `${(n / 1000).toLocaleString("pt-BR", { maximumFractionDigits: n < 10_000 ? 1 : 0 })} mil` : `${(n / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi`);

/** A execução por dentro: etapas, números, cada chamada no tempo e o log. Aberta enquanto roda, recolhida depois. */
export function LivePanel({ batch, progress: p, all, setAll }: { batch: Batch; progress: BatchProgress; all: boolean; setAll: (v: boolean) => void }) {
  const running = isRunning(batch), t = p.totals, simulated = batch.mode === "simulated";
  const [chosen, setChosen] = useState<boolean | null>(null), open = chosen ?? running;
  const closed = t.done + t.errors;
  return (
    <section data-tour="batch-live" className={`rounded-xl border border-line bg-sheet px-5 ${open ? "py-4" : "py-3.5"}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="flex font-semibold"><button type="button" aria-expanded={open} onClick={() => setChosen(!open)} title={open ? "Recolher" : "Expandir"} className="group -ml-1 flex items-center gap-1.5 rounded-md pr-1 text-left hover:text-blueprint">
          <ChevronDown size={17} aria-hidden className={`shrink-0 text-muted transition-transform group-hover:text-blueprint ${open ? "" : "-rotate-90"}`} />Execução</button></h3>
        {!open && <span className="text-[13px] text-muted">{duration(p.elapsed_s)}, {plural(closed, "chamada")}{t.from_cache > 0 && ` (${plural(t.from_cache, "resposta guardada", "respostas guardadas")})`}{!simulated && `, ${brl4(t.cost_brl)}`}</span>}
        {open && p.attempt > 1 && <span className="text-[13px] text-muted">{p.attempt}ª execução desta rodada: as anteriores foram interrompidas ou tiveram falhas</span>}
      </div>
      {open && (
        <div className="mt-3 space-y-5">
          <Stages items={batch.items} running={running} />
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-5">
            <Kpi label="Tempo" value={duration(p.elapsed_s)} sub={running ? (p.eta_s === null ? "a previsão aparece após 2 relatórios" : `faltam cerca de ${duration(p.eta_s)}`) : "sem contar as pausas"} />
            <Kpi label="Chamadas ao modelo" value={`${closed} de ${t.expected}`} tone={t.errors ? "warn" : undefined}
              sub={[t.running && `${t.running} em execução`, t.queued && `${t.queued} na fila`, t.errors && plural(t.errors, "falhou", "falharam")].filter(Boolean).join(", ") || "todas concluídas"}
              help={<InfoTip text="Concluídas e previstas até agora. O total cresce quando os grupos de mais um relatório ficam prontos: cada grupo é uma chamada, e a conclusão é outra." />} />
            <Kpi label="Respostas guardadas" value={t.from_cache} sub="reaproveitadas, sem custo" help={<InfoTip term="cache" />} />
            <Kpi label="Tokens" value={thousand(t.input_tokens + t.output_tokens)} sub={`${thousand(t.input_tokens)} de entrada, ${thousand(t.output_tokens)} de saída`} help={<InfoTip term="tokens" />} />
            <Kpi label="Custo" value={simulated ? "—" : brl4(t.cost_brl)} sub={simulated ? "modo simulado" : "chamadas desta rodada"} />
          </div>
          <div>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <h4 className="text-sm font-semibold">Linha do tempo das chamadas</h4>
              {(p.n_calls > p.calls.length || all) && <button type="button" onClick={() => setAll(!all)} className="text-[13px] font-medium text-blueprint hover:underline">{all ? "Ver só as últimas" : `Ver todas (${p.n_calls})`}</button>}
            </div>
            <CallTimeline progress={p} items={batch.items} running={running} />
          </div>
          <Log lines={p.log} />
        </div>
      )}
    </section>
  );
}

function Log({ lines }: { lines: BatchProgress["log"] }) {
  const [alerts, setAlerts] = useState(false);
  const box = useRef<HTMLOListElement>(null), stick = useRef(true);
  const shown = alerts ? lines.filter((l) => l.level !== "info") : lines, last = lines[lines.length - 1]?.time;
  useEffect(() => { if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight; }, [last, alerts]);
  const hour = (s: string) => new Date(s).toLocaleTimeString("pt-BR");
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-sm font-semibold">Log</h4>
        <label className="flex cursor-pointer items-center gap-1.5 text-[13px] text-muted"><input type="checkbox" checked={alerts} onChange={(e) => setAlerts(e.target.checked)} className="accent-blueprint" />Só avisos e falhas</label>
      </div>
      <ol ref={box} tabIndex={0} aria-label="Log da execução" onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}
        className="h-52 overflow-y-auto rounded-lg border border-line bg-paper/50 px-3 py-2 text-[13px] leading-relaxed">
        {!shown.length && <li className="text-muted">{alerts ? "Nenhum aviso nem falha." : "Nada registrado ainda."}</li>}
        {shown.map((l, i) => (
          <li key={i} className={`flex gap-3 ${l.level === "error" ? "text-bad" : l.level === "warning" ? "text-warn" : ""}`}>
            <time className="shrink-0 tabular-nums text-muted">{hour(l.time)}</time><span className="min-w-0 [overflow-wrap:anywhere]">{l.text}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
