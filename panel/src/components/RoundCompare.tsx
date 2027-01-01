import { ArrowLeft, ArrowRight, ArrowUpRight, Loader2 } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type Batch, type BatchItem, type BatchSummary, type GroupResult } from "../api";
import { EFFORT, SERVICE, SERVICES, brl, duration, modelName, plural } from "../format";
import { LevelBadge, ServiceBadge, rated } from "./ResultTab";
import { InfoBox } from "./ui/InfoBox";

interface Pair {
  key: string;
  n: number;
  a?: BatchItem;
  b?: BatchItem;
  /** locais com as mesmas fotos nas duas rodadas e parecer diferente */
  groups: { name: string; a: GroupResult; b: GroupResult }[];
  /** as rodadas juntaram as fotos de jeitos diferentes */
  regrouped: boolean;
  kind: "verdict" | "group" | "same" | "alone";
}

const photosOf = (g: GroupResult) => g.thumbs.join("|");

/** Os mesmos relatórios nas duas rodadas, com o que ficou diferente em cada um. */
function match(a: Batch, b: Batch): Pair[] {
  const keys = [...new Set([...a.items, ...b.items].map((i) => i.id))];
  return keys.map((key, k) => {
    const x = a.items.find((i) => i.id === key), y = b.items.find((i) => i.id === key);
    const gx = x?.result?.groups ?? [], gy = y?.result?.groups ?? [], others = new Map(gy.map((g) => [photosOf(g), g]));
    const same = gx.flatMap((g) => { const o = others.get(photosOf(g)); return o ? [{ name: g.subject || o.subject || `Grupo ${g.n}`, a: g, b: o }] : []; });
    const groups = same.filter((g) => g.a.service !== g.b.service || !!g.a.error !== !!g.b.error);
    const both = !!x?.result && !!y?.result, regrouped = both && (same.length < gx.length || same.length < gy.length);
    const kind = !both ? "alone" : x!.result!.service !== y!.result!.service ? "verdict" : groups.length || regrouped ? "group" : "same";
    return { key, n: k + 1, a: x, b: y, groups, regrouped, kind };
  });
}

interface Props {
  rounds: BatchSummary[];
  back: () => void;
  openComparison: (id: string, run?: string) => void;
}

/** Duas rodadas do mesmo backtest lado a lado. */
export function RoundCompare({ rounds, back, openComparison }: Props) {
  const [ids, setIds] = useState<[string, string]>(() => [rounds[rounds.length - 2].id, rounds[rounds.length - 1].id]);
  const [pair, setPair] = useState<[Batch, Batch] | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Pair["kind"] | "all" | null>(null);
  useEffect(() => {
    let alive = true;
    setError("");
    Promise.all(ids.map((id) => api.batch(id))).then(([a, b]) => { if (alive) { setPair([a, b]); setFilter(null); } }).catch((e) => alive && setError((e as Error).message));
    return () => { alive = false; };
  }, [ids]);
  const list = useMemo(() => (pair ? match(...pair) : []), [pair]);
  const count = (k: Pair["kind"]) => list.filter((p) => p.kind === k).length;
  const shown = filter ?? (["verdict", "group"] as const).find((k) => count(k)) ?? "all";

  const select = (k: 0 | 1) => (
    <select aria-label={k ? "Segunda rodada" : "Primeira rodada"} value={ids[k]} onChange={(e) => setIds(k ? [ids[0], e.target.value] : [e.target.value, ids[1]])} className="min-w-0 flex-1 rounded-lg border border-line bg-sheet px-2.5 py-1.5 text-sm font-medium sm:max-w-72">
      {rounds.map((r) => <option key={r.id} value={r.id} disabled={r.id === ids[1 - k]}>Rodada {r.round}: {r.mode === "simulated" ? "modo simulado" : modelName(r.main_model)}</option>)}
    </select>
  );
  return (
    <div className="mx-auto max-w-[1180px] space-y-5 px-4 py-6 sm:px-6">
      <div>
        <button type="button" onClick={back} className="-ml-2 mb-1 flex items-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium text-blueprint hover:bg-blueprint-soft"><ArrowLeft size={16} />Voltar à rodada</button>
        <h2 className="largo text-[26px] font-bold leading-tight [overflow-wrap:anywhere]">Comparar rodadas de {rounds[0].title}</h2>
        <div className="mt-3 flex items-center gap-2">{select(0)}<ArrowRight size={16} className="shrink-0 text-muted" aria-label="com" />{select(1)}</div>
      </div>
      {error && <p role="alert" className="text-sm text-bad">{error}</p>}
      {!pair ? !error && <Loader2 className="animate-spin text-muted" /> : (
        <>
          <Agreement same={count("same") + count("group")} both={list.length - count("alone")} alone={count("alone")} />
          <Sides a={pair[0]} b={pair[1]} />
          <section className="overflow-hidden rounded-xl border border-line bg-sheet">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3">
              <h3 className="mr-auto font-semibold">Relatórios</h3>
              <div role="group" aria-label="Filtrar os relatórios" className="flex flex-wrap gap-1 rounded-lg bg-paper p-0.5 text-sm">
                {([["verdict", "Parecer mudou"], ["group", "Mudou em algum local"], ["same", "Iguais"], ["alone", "Só em uma"], ["all", "Todos"]] as const).map(([k, label]) => {
                  const n = k === "all" ? list.length : count(k);
                  return k !== "all" && !n ? null : <button key={k} type="button" aria-pressed={shown === k} onClick={() => setFilter(k)} className={`rounded-md px-2.5 py-1 ${shown === k ? "bg-sheet font-semibold text-blueprint shadow-sm" : "text-muted hover:text-ink"}`}>{label} <span className="tabular-nums">{n}</span></button>;
                })}
              </div>
            </div>
            <ul className="divide-y divide-line/70">{list.filter((p) => shown === "all" || p.kind === shown).map((p) => <Row key={p.key} p={p} names={[pair[0].round, pair[1].round]} open={openComparison} />)}</ul>
          </section>
        </>
      )}
    </div>
  );
}

function Agreement({ same, both, alone }: { same: number; both: number; alone: number }) {
  return (
    <section className="flex flex-wrap items-center gap-x-8 gap-y-3 rounded-xl border border-line bg-sheet px-5 py-4">
      {both ? <p className="text-sm"><b className="largo block text-[28px] leading-none tabular-nums">{same} de {both}</b><span className="mt-1 block text-muted">{both === 1 ? "relatório" : "relatórios"} com o mesmo parecer nas duas rodadas{alone > 0 && `; ${alone} sem resultado em uma delas`}</span></p>
        : <p className="text-sm text-muted">Nenhum relatório tem resultado nas duas rodadas.</p>}
      <InfoBox className="min-w-0 flex-1 basis-80">Concordar não é acertar: as duas rodadas podem errar juntas. Comece a conferir, nas fotos, pelos relatórios em que elas divergem.</InfoBox>
    </section>
  );
}

/** Configuração e números das duas rodadas; o que difere na configuração fica destacado. */
function Sides({ a, b }: { a: Batch; b: Batch }) {
  const sides = [a, b];
  const has = (f: (x: Batch) => number) => sides.some((x) => f(x) > 0);
  const services = (s: string) => (x: Batch) => x.items.filter((i) => i.result?.service === s).length;
  const failures = (x: Batch) => x.items.filter((i) => i.status === "error").length;
  const waiting = (x: Batch) => x.items.filter((i) => i.status === "queued" || i.status === "running").length;
  const changes = (x: Batch) => x.items.reduce((n, i) => n + (i.result?.n_changes ?? 0), 0);
  const config: [string, (x: Batch) => string][] = [
    ["Modelo principal", (x) => (x.mode === "simulated" ? "modo simulado" : modelName(x.main_model))],
    ["Modelo rápido", (x) => (x.mode === "simulated" ? "modo simulado" : modelName(x.fast_model))],
    ["Esforço", (x) => EFFORT[x.effort] ?? x.effort],
    ["Respostas guardadas", (x) => (x.refresh ? "não usou" : "usou, quando havia")],
    ["Versão das instruções", (x) => x.prompts_version || "não registrada"],
    ["Pedido", (x) => x.prompt],
  ];
  const numbers: [ReactNode, (x: Batch) => ReactNode][] = [
    ...SERVICES.filter((s) => has(services(s))).map((s): [ReactNode, (x: Batch) => ReactNode] => [<span className="flex items-center gap-1.5"><i className="size-2.5 shrink-0 rounded-full" style={{ background: SERVICE[s].mark }} />{SERVICE[s].label}</span>, services(s)]),
    ["Para conferir", (x) => x.items.filter((i) => i.result?.review.length).length],
    ...(has(failures) ? [["Com falha", failures] as [ReactNode, (x: Batch) => ReactNode]] : []),
    ...(has(waiting) ? [["Não analisados", waiting] as [ReactNode, (x: Batch) => ReactNode]] : []),
    ["Mudanças encontradas", changes],
    ["Tempo", (x) => (x.elapsed_s ? duration(x.elapsed_s) : "não registrado")],
    ["Custo", (x) => (x.mode === "simulated" ? "modo simulado" : brl(x.items.reduce((s, i) => s + i.cost_brl, 0)))],
  ];
  const head = <tr className="text-left text-[13px] text-muted"><th className="w-[30%] px-4 py-2 font-medium"><span className="sr-only">Item</span></th>{sides.map((x) => <th key={x.id} className="w-[35%] px-4 py-2 font-medium">Rodada {x.round}</th>)}</tr>;
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="overflow-hidden rounded-xl border border-line bg-sheet">
        <h3 className="px-4 pt-3.5 font-semibold">Resultado</h3>
        <table className="w-full table-fixed text-sm"><thead>{head}</thead><tbody>{numbers.map(([label, f], i) => <tr key={i} className="border-t border-line/70"><th scope="row" className="px-4 py-2 text-left font-normal">{label}</th>{sides.map((x) => <td key={x.id} className="px-4 py-2 font-semibold tabular-nums">{f(x)}</td>)}</tr>)}</tbody></table>
      </section>
      <section className="self-start overflow-hidden rounded-xl border border-line bg-sheet">
        <h3 className="px-4 pt-3.5 font-semibold">Configuração</h3>
        <table className="w-full table-fixed text-sm"><thead>{head}</thead><tbody>{config.map(([label, f]) => {
          const differs = f(a) !== f(b);
          return <tr key={label} className={`border-t border-line/70 align-top ${differs ? "bg-[#fdf6e4]" : ""}`}><th scope="row" className="px-4 py-2 text-left font-normal">{label}{differs && <span className="block text-[12px] font-semibold text-warn">diferente</span>}</th>
            {differs ? sides.map((x) => <td key={x.id} className="px-4 py-2 [overflow-wrap:anywhere]"><span className="line-clamp-6" title={f(x)}>{f(x)}</span></td>) : <td colSpan={2} className="px-4 py-2 text-muted [overflow-wrap:anywhere]"><span className="line-clamp-3" title={f(a)}>{f(a)}</span>{sides.length > 1 && <span className="text-[12px]">igual nas duas</span>}</td>}</tr>;
        })}</tbody></table>
      </section>
    </div>
  );
}

const Verdict = ({ r }: { r: { service: GroupResult["service"]; change_level: GroupResult["change_level"]; error?: string | null } }) =>
  r.error ? <span className="text-[13px] font-semibold text-bad">Falhou</span> : rated(r.service) ? <ServiceBadge service={r.service} /> : r.change_level ? <LevelBadge level={r.change_level} /> : <span className="text-[13px] text-muted">Não se aplica</span>;

function Row({ p, names, open }: { p: Pair; names: [number, number]; open: Props["openComparison"] }) {
  const sides = [p.a, p.b];
  return (
    <li className="px-4 py-3.5 text-sm">
      <p className="font-semibold [overflow-wrap:anywhere]">{p.n}. {(p.a ?? p.b)!.file}</p>
      <div className="mt-2 grid gap-3 md:grid-cols-2">
        {sides.map((i, k) => (
          <div key={k} className="rounded-lg bg-paper/60 px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px] text-muted">Rodada {names[k]}</span>
              {i?.result && <Verdict r={i.result} />}
              {i?.result && <button type="button" onClick={() => open(i.comparison_id!, i.run_id ?? undefined)} className="ml-auto flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[13px] font-medium text-blueprint hover:bg-blueprint-soft">Ver análise <ArrowUpRight size={14} /></button>}
            </div>
            <p className={`mt-1 leading-snug ${i?.status === "error" ? "text-bad" : ""}`}>{i?.result ? i.result.headline : !i ? "Este relatório não está nesta rodada." : i.status === "error" ? i.error : "Ainda não analisado."}</p>
            {i?.result && <p className="mt-1 text-[12px] text-muted">{plural(i.result.n_changes, "mudança")}{i.result.pending.length > 0 && `, ${plural(i.result.pending.length, "pendência")}`}</p>}
          </div>
        ))}
      </div>
      {p.groups.length > 0 && (
        <ul className="mt-2 space-y-1 text-[13px]" aria-label="Locais com parecer diferente">
          {p.groups.map((g, k) => <li key={k} className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="min-w-0 text-muted [overflow-wrap:anywhere]">{g.name}:</span><Verdict r={g.a} /><ArrowRight size={13} className="text-muted" aria-label="na outra rodada" /><Verdict r={g.b} /></li>)}
        </ul>
      )}
      {p.regrouped && <p className="mt-2 text-[13px] text-warn">As rodadas juntaram as fotos em grupos diferentes, e nem todos os locais podem ser comparados um a um.</p>}
    </li>
  );
}
