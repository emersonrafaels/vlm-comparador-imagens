import { ChevronDown, ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { useCallback, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Tooltip } from "./Tooltip";

/*
 * Seções que a pessoa recolhe e expande. Tudo começa expandido; o que ela recolhe fica lembrado neste navegador e
 * vale para todas as análises (quem não quer ver "Diferenças só de captura" recolhe uma vez só).
 */
const KEY = "comparador.sections.collapsed";
const load = (): Set<string> => {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return new Set(Array.isArray(v) ? v.filter((x) => typeof x === "string") : []); } catch { return new Set(); }
};

const closed = load();
const onScreen = new Map<string, { count: number; outer: boolean }>();
const listeners = new Set<() => void>();
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
const notify = () => listeners.forEach((f) => f());

/** Expande ou recolhe seções pelo id. */
export function setSections(ids: string[], open: boolean) {
  const changed = ids.filter((id) => closed.has(id) === open);
  if (!changed.length) return;
  changed.forEach((id) => (open ? closed.delete(id) : closed.add(id)));
  try { localStorage.setItem(KEY, JSON.stringify([...closed])); } catch { /* armazenamento indisponível */ }
  notify();
}

/** Expande, já na tela, as seções que escondem o elemento; com `inside`, também as que estão dentro dele. */
export function reveal(el: Element | null | undefined, inside = false) {
  if (!el) return;
  const ids: string[] = [];
  for (let e: Element | null = el; e; e = e.parentElement) if (e.hasAttribute("data-section")) ids.push(e.getAttribute("data-section")!);
  if (inside) el.querySelectorAll("[data-section]").forEach((e) => ids.push(e.getAttribute("data-section")!));
  flushSync(() => setSections(ids, true));
}

export interface SectionState {
  open: boolean;
  toggle: () => void;
  /** atributos do conteúdo: continua montado quando recolhido, para não perder zoom, filtros e busca */
  body: { id: string; hidden: boolean; "data-section": string };
}

/** Estado de uma seção. `outer`: contém outras seções, e por isso "Recolher tudo" a mantém aberta, com os títulos à vista. */
export function useSection(id: string, outer = false): SectionState {
  const open = useSyncExternalStore(subscribe, () => !closed.has(id));
  useEffect(() => {
    const s = onScreen.get(id);
    if (s) s.count += 1; else onScreen.set(id, { count: 1, outer });
    notify();
    return () => {
      const x = onScreen.get(id)!;
      x.count -= 1;
      if (!x.count) onScreen.delete(id);
      notify();
    };
  }, [id, outer]);
  const toggle = useCallback(() => setSections([id], closed.has(id)), [id]);
  return { open, toggle, body: { id: `secao-${id}`, hidden: !open, "data-section": id } };
}

/** Título clicável de uma seção, com a seta. Ajudas e botões ficam fora dele, ao lado. */
export function SectionToggle({ section, children, className = "" }: { section: SectionState; children: ReactNode; className?: string }) {
  return (
    <button type="button" onClick={section.toggle} aria-expanded={section.open} aria-controls={section.body.id} title={section.open ? "Recolher" : "Expandir"}
      className={`group -ml-1 flex min-w-0 items-center gap-1.5 rounded-md pr-1 text-left hover:text-blueprint ${className}`}>
      <ChevronDown size={17} aria-hidden className={`shrink-0 text-muted transition-transform group-hover:text-blueprint ${section.open ? "" : "-rotate-90"}`} />{children}
    </button>
  );
}

const overview = () => {
  const list = [...onScreen].filter(([, s]) => !s.outer);
  return list.length < 2 ? "none" : list.some(([id]) => !closed.has(id)) ? "open" : "closed";
};

/** Recolhe ou expande de uma vez as seções da tela. */
export function ToggleAll({ className = "" }: { className?: string }) {
  const state = useSyncExternalStore(subscribe, overview);
  if (state === "none") return null;
  const open = state === "open", Icon = open ? ChevronsDownUp : ChevronsUpDown;
  const run = () => setSections([...onScreen].filter(([, s]) => !open || !s.outer).map(([id]) => id), !open);
  return (
    <Tooltip side="bottom" content={open ? "Deixa só os títulos; clique num título para abrir a parte" : "Abre todas as partes desta tela"}>
      <button type="button" data-tour="sections" onClick={run} className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-sm font-medium text-muted hover:bg-sheet hover:text-blueprint ${className}`}><Icon size={15} aria-hidden />{open ? "Recolher tudo" : "Expandir tudo"}</button>
    </Tooltip>
  );
}
