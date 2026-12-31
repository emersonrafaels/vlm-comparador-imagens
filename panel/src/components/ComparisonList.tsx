import { FileText, Images, Loader2, PanelLeftClose, PanelLeftOpen, Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { fileUrl, type ComparisonSummary } from "../api";
import { LEVEL, plural, when } from "../format";
import { LevelBadge } from "./ResultTab";
import { Tooltip } from "./ui/Tooltip";

type Filter = "all" | "changed" | "pending";
const FILTERS: { id: Filter; label: string; test: (c: ComparisonSummary) => boolean }[] = [
  { id: "all", label: "Todas", test: () => true },
  { id: "changed", label: "Com mudanças", test: (c) => !!c.last?.n_changes },
  { id: "pending", label: "Sem resultado", test: (c) => c.last?.change_level == null },
];
const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

interface Props {
  items: ComparisonSummary[];
  focus: string | null;
  open: (id: string) => void;
  create: () => void;
  creating: boolean;
  collapsed: boolean;
  setCollapsed: (v: boolean) => void;
}

/** Histórico de comparações: busca, filtro e recolhimento (tecla "["). */
export function ComparisonList(p: Props) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const list = useMemo(() => {
    const f = FILTERS.find((x) => x.id === filter)!;
    return p.items.filter((c) => f.test(c) && (!q || norm(`${c.title} ${c.last?.prompt ?? ""} ${c.last?.headline ?? ""}`).includes(norm(q))));
  }, [p.items, q, filter]);
  if (p.collapsed) return <Rail {...p} items={list} />;
  return (
    <aside data-tour="list" aria-label="Comparações" className="flex max-h-[42vh] min-h-0 flex-col border-b border-line bg-sheet md:max-h-none md:border-b-0 md:border-r">
      <div className="space-y-2.5 border-b border-line px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">Comparações <span className="font-normal tabular-nums text-muted">{p.items.length}</span></h2>
          <Tooltip side="bottom" content="Recolher a lista (atalho: [ )"><button type="button" onClick={() => p.setCollapsed(true)} aria-label="Recolher a lista" aria-expanded="true" className="rounded-lg p-1.5 text-muted hover:bg-paper hover:text-ink"><PanelLeftClose size={18} /></button></Tooltip>
        </div>
        <button type="button" data-tour="new" onClick={p.create} aria-current={p.creating ? "true" : undefined}
          className={`flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${p.creating ? "bg-blueprint-soft text-blueprint" : "bg-blueprint text-white hover:bg-[#1d44a0]"}`}><Plus size={16} /> Nova comparação</button>
        <label className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-sm focus-within:border-blueprint"><Search size={15} className="text-muted" /><span className="sr-only">Buscar</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Título, pedido ou resultado" className="min-w-0 flex-1 bg-transparent outline-none" /></label>
        <div className="flex rounded-lg bg-paper p-0.5 text-[13px]" role="group" aria-label="Filtro">
          {FILTERS.map((f) => <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)} className={`flex-1 whitespace-nowrap rounded-md px-2 py-1 ${filter === f.id ? "bg-sheet font-semibold text-blueprint shadow-sm" : "text-muted hover:text-ink"}`}>{f.label}</button>)}
        </div>
      </div>
      <ul className="min-h-0 flex-1 divide-y divide-line/70 overflow-y-auto">
        {!list.length && <li className="px-4 py-6 text-center text-sm text-muted">{p.items.length ? "Nada com esta busca." : "Suas comparações aparecem aqui."}</li>}
        {list.map((c) => {
          const on = p.focus === c.id;
          return (
            <li key={c.id}>
              <button type="button" onClick={() => p.open(c.id)} aria-current={on ? "true" : undefined} className={`flex w-full gap-3 border-l-4 px-3 py-3 text-left transition-colors ${on ? "border-blueprint bg-blueprint-soft/60" : "border-transparent hover:bg-paper/70"}`}>
                <span className="grid h-14 w-24 shrink-0 grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line">
                  {c.thumbs.map((t, i) => <img key={i} src={fileUrl(c.id, "images", t)} alt="" loading="lazy" className="size-full min-h-0 object-cover" />)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-sm font-semibold leading-snug">{c.title}</span>
                  <span className="mt-0.5 flex items-center gap-2 text-[12px] text-muted">{c.has_pdf ? <FileText size={12} /> : <Images size={12} />}{plural(c.n_images, "imagem", "imagens")} · {when(c.created_at)}</span>
                  <span className="mt-1 flex items-center gap-2 text-[12px] text-muted"><Status c={c} /></span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

function Status({ c }: { c: ComparisonSummary }) {
  const l = c.last;
  if (!l) return <>Ainda não analisada</>;
  if (l.status === "running") return <span className="flex items-center gap-1 font-medium text-blueprint"><Loader2 size={12} className="animate-spin" /> analisando</span>;
  if (l.change_level) return <><LevelBadge level={l.change_level} />{plural(l.n_changes, "mudança")}</>;
  return l.status === "canceled" ? <>Cancelada</> : <span className="font-medium text-bad">Erro na análise</span>;
}

/** Lista recolhida: só as miniaturas, com a cor do tamanho da mudança. */
function Rail({ items, focus, open, create, creating, setCollapsed }: Props) {
  return (
    <aside data-tour="list" aria-label="Comparações (recolhida)" className="flex min-h-0 items-center gap-2 border-b border-line bg-sheet px-3 py-2 md:flex-col md:border-b-0 md:border-r md:px-2">
      <Tooltip side="bottom" content="Mostrar a lista (atalho: [ )"><button type="button" onClick={() => setCollapsed(false)} aria-label="Mostrar a lista" aria-expanded="false" className="flex size-9 items-center justify-center rounded-lg border border-line text-muted hover:border-blueprint hover:text-blueprint"><PanelLeftOpen size={18} /></button></Tooltip>
      <Tooltip side="bottom" content="Nova comparação"><button type="button" data-tour="new" onClick={create} aria-label="Nova comparação" className={`flex size-9 items-center justify-center rounded-lg ${creating ? "bg-blueprint-soft text-blueprint" : "bg-blueprint text-white hover:bg-[#1d44a0]"}`}><Plus size={18} /></button></Tooltip>
      <ul className="flex min-h-0 flex-1 gap-1.5 overflow-auto p-1 md:flex-col">
        {items.map((c) => (
          <li key={c.id}>
            <Tooltip className="flex" content={<><b>{c.title}</b><br />{c.last?.change_level ? `${LEVEL[c.last.change_level].label} · ${plural(c.last.n_changes, "mudança")}` : "Sem resultado"}</>}>
              <button type="button" onClick={() => open(c.id)} aria-label={`Abrir ${c.title}`} aria-current={focus === c.id ? "true" : undefined}
                className={`relative h-11 w-14 overflow-hidden rounded-lg border-2 ${focus === c.id ? "border-blueprint" : "border-line hover:border-blueprint/50"}`}>
                <img src={fileUrl(c.id, "images", c.thumbs[1] ?? c.thumbs[0])} alt="" loading="lazy" className="size-full object-cover" />
                <span className="absolute inset-x-0 bottom-0 h-1.5" style={{ background: c.last?.change_level ? LEVEL[c.last.change_level].mark : "#fff" }} />
              </button>
            </Tooltip>
          </li>
        ))}
      </ul>
    </aside>
  );
}
