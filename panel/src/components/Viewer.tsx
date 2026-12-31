import { AlertTriangle, Blend, ChevronsLeftRight, Columns2, Flame, Maximize2, Minimize2, Pause, Play, RefreshCcw, SquareDashed, SquareSplitHorizontal, Timer, ZoomIn, ZoomOut, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { fileUrl, type Box, type Change, type ImageItem, type PairResult } from "../api";
import { KIND, METHOD, toBeforeFrame } from "../format";
import { InfoTip, Tooltip } from "./ui/Tooltip";

type Mode = "side" | "curtain" | "overlay" | "blink" | "heat";
const MODES: { id: Mode; label: string; icon: LucideIcon; hint: string }[] = [
  { id: "side", label: "Lado a lado", icon: Columns2, hint: "As duas imagens com zoom e movimento sincronizados" },
  { id: "curtain", label: "Cortina", icon: SquareSplitHorizontal, hint: "Arraste a divisória para revelar o antes ou o depois" },
  { id: "overlay", label: "Sobreposição", icon: Blend, hint: "O depois por cima do antes, com transparência ajustável" },
  { id: "blink", label: "Alternar", icon: Timer, hint: "Troca entre antes e depois no mesmo lugar: o que mudou salta aos olhos" },
  { id: "heat", label: "Mapa de diferenças", icon: Flame, hint: "Pinta os pontos em que os pixels mudaram" },
];
const MODE_KEY = "comparador.viewer.mode";
const loadMode = (): Mode => {
  try { const m = localStorage.getItem(MODE_KEY); return MODES.some((x) => x.id === m) ? (m as Mode) : "side"; } catch { return "side"; }
};

const MAX_ZOOM = 8;
const BLINK_MS = 900;

/** Ponto da imagem (em frações) no centro da área visível e ampliação; o mesmo para as duas imagens. */
interface View { z: number; cx: number; cy: number }
const HOME: View = { z: 1, cx: 0.5, cy: 0.5 };
const clampCenter = (c: number, z: number) => Math.min(1 - 0.5 / z, Math.max(0.5 / z, c));
const clampView = (v: View): View => {
  const z = Math.min(MAX_ZOOM, Math.max(1, v.z));
  return { z, cx: clampCenter(v.cx, z), cy: clampCenter(v.cy, z) };
};
const center = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** Marcação numerada sobre a imagem. */
interface Mark { n: number; box: Box; color: string; title: string; dashed?: boolean }

export interface ViewerProps {
  comparisonId: string;
  before: ImageItem;
  after: ImageItem;
  pair: PairResult | null;
  /** mudança destacada (número) */
  selected: number | null;
  onSelect: (n: number | null) => void;
  /** muda a cada pedido de "ver na imagem": aproxima a mudança destacada */
  zoomRequest: number;
}

/** Comparador visual de um par: cinco modos, zoom sincronizado, marcações das mudanças e tela cheia. */
export function Viewer({ comparisonId, before, after, pair, selected, onSelect, zoomRequest }: ViewerProps) {
  const [mode, setModeState] = useState<Mode>(loadMode);
  const [view, setView] = useState<View>(HOME);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [marksOn, setMarksOn] = useState(true);
  const [full, setFull] = useState(false);
  const [mix, setMix] = useState(0.5);
  const [heat, setHeat] = useState(0.9);
  const [heatBase, setHeatBase] = useState<"before" | "after">("after");
  const [playing, setPlaying] = useState(true);
  const [showAfter, setShowAfter] = useState(false);

  const diff = pair?.diff ?? null;
  const changes = useMemo(() => pair?.analysis?.changes ?? [], [pair]);
  const available = (m: Mode) => m === "side" || (!!diff && (m !== "heat" || !!diff.heatmap_file));
  const active: Mode = available(mode) ? mode : "side";
  const setMode = (m: Mode) => {
    setModeState(m);
    setOffset({ x: 0, y: 0 });
    try { localStorage.setItem(MODE_KEY, m); } catch { /* armazenamento indisponível */ }
  };

  // região de uma mudança no quadro do antes: a do antes ou, para o que só existe no depois, a do depois projetada
  const inFrame = useCallback((c: Change) => c.before_box ?? toBeforeFrame(c.after_box, diff?.after_to_before ?? null), [diff]);
  const mark = (c: Change, box: Box | null, dashed = false): Mark[] => (box ? [{ n: c.n, box, color: KIND[c.kind].color, title: c.title, dashed }] : []);
  const beforeMarks = changes.flatMap((c) => mark(c, c.before_box));
  const afterMarks = changes.flatMap((c) => mark(c, c.after_box));
  const frameMarks = changes.flatMap((c) => [
    ...mark(c, inFrame(c)),
    ...(c.kind === "moved" && c.before_box ? mark(c, toBeforeFrame(c.after_box, diff?.after_to_before ?? null), true) : []),
  ]);
  const hasMarks = beforeMarks.length + afterMarks.length > 0;

  const reset = useCallback(() => { setView(HOME); setOffset({ x: 0, y: 0 }); }, []);
  const zoomBy = useCallback((k: number) => setView((v) => clampView({ ...v, z: v.z * k })), []);

  // aproxima a mudança pedida na lista
  const handled = useRef(zoomRequest);
  useEffect(() => {
    if (handled.current === zoomRequest) return;
    handled.current = zoomRequest;
    const c = changes.find((x) => x.n === selected);
    if (!c) return;
    const main = active === "side" ? c.before_box ?? c.after_box : inFrame(c);
    if (!main) return;
    const other = active === "side" ? c.after_box ?? main : main;
    const z = Math.min(5, Math.max(1, 0.4 / Math.max(main.w, main.h, other.w, other.h)));
    const a = center(main), b = center(other);
    setMarksOn(true);
    setView(clampView({ z, cx: a.x, cy: a.y }));
    setOffset({ x: b.x - a.x, y: b.y - a.y });
  }, [zoomRequest, changes, selected, active, inFrame]);

  useEffect(() => {
    if (active !== "blink" || !playing) return;
    const t = window.setInterval(() => setShowAfter((v) => !v), BLINK_MS);
    return () => window.clearInterval(t);
  }, [active, playing]);

  useEffect(() => {
    if (!full) return;
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, [role=slider]") && e.key !== "Escape") return;
      if (e.key === "Escape") setFull(false);
      else if (e.key === "+" || e.key === "=") zoomBy(1.4);
      else if (e.key === "-") zoomBy(1 / 1.4);
      else if (e.key === "0") reset();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [full, zoomBy, reset]);

  const src = { before: fileUrl(comparisonId, "images", before.file), after: fileUrl(comparisonId, "images", after.file) };
  const frame = diff && { before: fileUrl(comparisonId, "pairs", diff.before_file), after: fileUrl(comparisonId, "pairs", diff.after_file), heat: diff.heatmap_file ? fileUrl(comparisonId, "pairs", diff.heatmap_file) : null };
  const pane = { view, setView, wheelZoom: full, selected, onSelect };
  const frameRatio = diff ? diff.width / diff.height : before.width / before.height;
  const marks = marksOn ? frameMarks : [];
  const current = changes.find((c) => c.n === selected);

  const tool = "flex items-center justify-center rounded-md border border-line bg-sheet p-1.5 text-muted transition-colors hover:border-blueprint/50 hover:text-blueprint disabled:pointer-events-none disabled:opacity-40";
  return (
    <section data-tour="viewer" aria-label="Comparador visual"
      className={full ? "fixed inset-0 z-50 flex flex-col bg-sheet" : "flex flex-col overflow-hidden rounded-xl border border-line bg-sheet"}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-3 py-2 text-sm">
        <div role="radiogroup" aria-label="Modo de comparação" className="flex flex-wrap rounded-lg bg-paper p-0.5">
          {MODES.map((m) => {
            const Icon = m.icon, off = !available(m.id);
            return (
              <Tooltip key={m.id} side="bottom" content={!off ? m.hint : diff ? "Sem alinhamento não há o que medir" : "Disponível depois do alinhamento das imagens"}>
                <button type="button" role="radio" aria-checked={active === m.id} disabled={off} onClick={() => setMode(m.id)}
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors ${active === m.id ? "bg-sheet font-semibold text-blueprint shadow-sm" : "text-muted hover:text-ink"} disabled:pointer-events-none disabled:opacity-40`}>
                  <Icon size={15} aria-hidden /><span className="hidden lg:inline">{m.label}</span><span className="sr-only lg:hidden">{m.label}</span>
                </button>
              </Tooltip>
            );
          })}
        </div>

        {active === "overlay" && <Slider label="Antes" end="Depois" value={mix} onChange={setMix} name="Transparência do depois" />}
        {active === "heat" && (
          <>
            <Slider label="Intensidade" value={heat} onChange={setHeat} name="Intensidade do mapa" />
            <button type="button" onClick={() => setHeatBase((b) => (b === "after" ? "before" : "after"))} className="rounded-md border border-line px-2 py-1 text-[13px] hover:border-blueprint/50">
              Fundo: <b>{heatBase === "after" ? "depois" : "antes"}</b>
            </button>
          </>
        )}
        {active === "blink" && (
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={() => setPlaying((v) => !v)} className="flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-[13px] hover:border-blueprint/50">
              {playing ? <Pause size={13} /> : <Play size={13} />}{playing ? "Pausar" : "Alternar sozinho"}
            </button>
            {!playing && <button type="button" onClick={() => setShowAfter((v) => !v)} className="rounded-md border border-line px-2 py-1 text-[13px] hover:border-blueprint/50">Mostrar o {showAfter ? "antes" : "depois"}</button>}
          </div>
        )}

        <div className="ml-auto flex items-center gap-1.5">
          <Tooltip content={!hasMarks ? "Este par não tem mudanças localizadas na imagem" : marksOn ? "Esconder as marcações" : "Mostrar as marcações"}>
            <button type="button" aria-label="Marcações das mudanças" aria-pressed={marksOn && hasMarks} disabled={!hasMarks} onClick={() => setMarksOn((v) => !v)}
              className={`${tool} ${marksOn && hasMarks ? "!border-blueprint/40 !bg-blueprint-soft !text-blueprint" : ""}`}><SquareDashed size={16} /></button>
          </Tooltip>
          <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />
          <button type="button" aria-label="Afastar" disabled={view.z <= 1} onClick={() => zoomBy(1 / 1.4)} className={tool}><ZoomOut size={16} /></button>
          <span className="w-11 text-center text-[12px] tabular-nums text-muted" aria-live="polite">{Math.round(view.z * 100)}%</span>
          <button type="button" aria-label="Aproximar" disabled={view.z >= MAX_ZOOM} onClick={() => zoomBy(1.4)} className={tool}><ZoomIn size={16} /></button>
          <Tooltip content="Voltar à imagem inteira"><button type="button" aria-label="Imagem inteira" onClick={reset} className={tool}><RefreshCcw size={16} /></button></Tooltip>
          <Tooltip content={full ? "Sair da tela cheia (Esc)" : "Tela cheia"}>
            <button type="button" aria-label={full ? "Sair da tela cheia" : "Tela cheia"} onClick={() => setFull((v) => !v)} className={tool}>{full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>
          </Tooltip>
        </div>
      </div>

      {active !== "side" && diff && !diff.aligned && (
        <p className="flex items-start gap-2 border-b border-[#e9cf8f] bg-[#fdf6e4] px-4 py-2 text-[13px]">
          <AlertTriangle size={15} className="mt-0.5 shrink-0 text-warn" />
          <span><b>Imagens não alinhadas.</b> {METHOD.none} Aqui elas aparecem só uma sobre a outra: um mesmo ponto da tela pode mostrar lugares diferentes. Prefira o modo Lado a lado.</span>
        </p>
      )}

      <div className={`flex min-h-0 ${full ? "flex-1" : ""}`}>
        <div className={`min-w-0 flex-1 ${full ? "h-full" : "h-[clamp(320px,56vh,620px)]"}`}>
          {active === "side" ? (
            <div className="grid h-full grid-cols-1 grid-rows-2 gap-px bg-line sm:grid-cols-2 sm:grid-rows-1">
              <Pane {...pane} ratio={before.width / before.height} label="Antes" marks={marksOn ? beforeMarks : []}><Img src={src.before} alt={`Antes: ${before.name}`} /></Pane>
              <Pane {...pane} ratio={after.width / after.height} label="Depois" marks={marksOn ? afterMarks : []} offset={offset}><Img src={src.after} alt={`Depois: ${after.name}`} /></Pane>
            </div>
          ) : active === "curtain" ? (
            <Pane {...pane} ratio={frameRatio} label="Antes" endLabel="Depois" marks={marks} curtain={(clip) => <><Img src={frame!.before} alt={`Antes: ${before.name}`} /><Img src={frame!.after} alt={`Depois: ${after.name}`} style={{ clipPath: `inset(0 0 0 ${clip * 100}%)` }} /></>} />
          ) : active === "overlay" ? (
            <Pane {...pane} ratio={frameRatio} label={mix < 0.05 ? "Antes" : mix > 0.95 ? "Depois" : "Antes + depois"} marks={marks}>
              <Img src={frame!.before} alt={`Antes: ${before.name}`} /><Img src={frame!.after} alt={`Depois: ${after.name}`} style={{ opacity: mix }} />
            </Pane>
          ) : active === "blink" ? (
            <Pane {...pane} ratio={frameRatio} label={showAfter ? "Depois" : "Antes"} marks={marks}>
              <Img src={frame!.before} alt={`Antes: ${before.name}`} /><Img src={frame!.after} alt={`Depois: ${after.name}`} style={{ opacity: showAfter ? 1 : 0 }} />
            </Pane>
          ) : (
            <Pane {...pane} ratio={frameRatio} label={heatBase === "after" ? "Depois" : "Antes"} marks={marks}>
              <Img src={heatBase === "after" ? frame!.after : frame!.before} alt={heatBase === "after" ? `Depois: ${after.name}` : `Antes: ${before.name}`} style={{ filter: "grayscale(.75) brightness(1.05)" }} />
              <Img src={frame!.heat!} alt="Mapa de diferenças" style={{ opacity: heat }} />
            </Pane>
          )}
        </div>
        {full && changes.length > 0 && (
          <aside className="hidden w-80 shrink-0 overflow-y-auto border-l border-line p-3 text-sm lg:block" aria-label="Mudanças">
            <h3 className="mb-2 font-semibold">Mudanças ({changes.length})</h3>
            <ul className="space-y-1">
              {changes.map((c) => (
                <li key={c.n}>
                  <button type="button" aria-pressed={selected === c.n} onClick={() => onSelect(selected === c.n ? null : c.n)}
                    className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left ${selected === c.n ? "bg-blueprint-soft" : "hover:bg-paper"}`}>
                    <Num n={c.n} color={KIND[c.kind].color} />
                    <span className="min-w-0"><b className="block font-medium leading-snug">{c.title}</b>
                      {selected === c.n && <span className="mt-0.5 block text-[13px] leading-snug text-ink/80">{c.description}</span>}</span>
                  </button>
                </li>
              ))}
            </ul>
          </aside>
        )}
      </div>

      <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-3 py-1.5 text-[12px] text-muted">
        {diff && (
          <span className="flex items-center gap-1">
            {diff.aligned ? <>Área com diferença: <b className="tabular-nums text-ink">{diff.changed_pct!.toLocaleString("pt-BR")}%</b> <InfoTip term="changed" size={12} /></> : <>Sem alinhamento <InfoTip term="alignment" size={12} text={METHOD.none} /></>}
          </span>
        )}
        {diff?.aligned && <span className="hidden md:inline">{METHOD[diff.method]}</span>}
        {current && <span className="flex items-center gap-1.5 text-ink"><Num n={current.n} color={KIND[current.kind].color} small />{current.title}</span>}
        <span className="ml-auto">{full ? "Rolagem amplia" : "Ctrl + rolagem amplia"} · arraste para mover</span>
      </footer>
    </section>
  );
}

export function Num({ n, color, small }: { n: number; color: string; small?: boolean }) {
  return <span className={`flex shrink-0 items-center justify-center rounded-full font-bold tabular-nums text-white ${small ? "size-4 text-[10px]" : "size-6 text-[12px]"}`} style={{ background: color }}>{n}</span>;
}

function Slider({ label, end, value, onChange, name }: { label: string; end?: string; value: number; onChange: (v: number) => void; name: string }) {
  return (
    <label className="flex items-center gap-2 text-[13px] text-muted">
      {label}
      <input type="range" min={0} max={1} step={0.01} value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label={name} className="w-32 accent-blueprint" />
      {end}
    </label>
  );
}

function Img({ src, alt, style }: { src: string; alt: string; style?: React.CSSProperties }) {
  return <img src={src} alt={alt} draggable={false} className="absolute inset-0 size-full select-none object-contain" style={style} />;
}

interface PaneProps {
  view: View;
  setView: (f: (v: View) => View) => void;
  ratio: number;
  label: string;
  endLabel?: string;
  marks: Mark[];
  offset?: { x: number; y: number };
  /** zoom com a rolagem sem Ctrl (tela cheia, onde não há página para rolar) */
  wheelZoom: boolean;
  selected: number | null;
  onSelect: (n: number | null) => void;
  /** modo cortina: recebe a fração da imagem em que o depois começa */
  curtain?: (clip: number) => ReactNode;
  children?: ReactNode;
}

const NO_OFFSET = { x: 0, y: 0 };

/** Área com a imagem encaixada, zoom no ponteiro, arraste, marcações e, na cortina, a divisória. */
function Pane({ view, setView, ratio, label, endLabel, marks, offset = NO_OFFSET, wheelZoom, selected, onSelect, curtain, children }: PaneProps) {
  const root = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [split, setSplit] = useState(0.5);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  useLayoutEffect(() => {
    const el = root.current!;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const w = Math.min(size.w, size.h * ratio) * view.z, h = w / ratio;
  const cx = clampCenter(view.cx + offset.x, view.z), cy = clampCenter(view.cy + offset.y, view.z);

  // escuta própria (não passiva): o React registra "wheel" como passivo e não deixaria segurar a rolagem da página
  const wheel = useRef<(e: WheelEvent) => void>(() => undefined);
  wheel.current = (e) => {
    if (!wheelZoom && !e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const r = root.current!.getBoundingClientRect();
    const px = e.clientX - r.left - size.w / 2, py = e.clientY - r.top - size.h / 2;
    setView((v) => {
      const z = Math.min(MAX_ZOOM, Math.max(1, v.z * Math.exp(-e.deltaY * 0.0016)));
      const k = z / v.z;
      // o ponto da imagem sob o ponteiro fica parado
      return clampView({ z, cx: cx + (px / w) * (1 - 1 / k) - offset.x, cy: cy + (py / h) * (1 - 1 / k) - offset.y });
    });
  };
  useEffect(() => {
    const el = root.current!;
    const on = (e: WheelEvent) => wheel.current(e);
    el.addEventListener("wheel", on, { passive: false });
    return () => el.removeEventListener("wheel", on);
  }, []);

  const down = (e: RPointerEvent) => {
    if (e.button === 0) drag.current = { x: e.clientX, y: e.clientY, moved: false };
  };
  const move = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d || !w) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < 4) return;
      e.currentTarget.setPointerCapture(e.pointerId); // só agora: capturar no toque roubaria o clique da marcação
    }
    drag.current = { x: e.clientX, y: e.clientY, moved: true };
    setView((v) => clampView({ ...v, cx: v.cx - dx / w, cy: v.cy - dy / h }));
  };
  const up = (e: RPointerEvent) => {
    if (drag.current && !drag.current.moved && !(e.target as HTMLElement).closest("button")) onSelect(null);
    drag.current = null;
  };

  // a menor por cima: uma região dentro de outra continua clicável
  const ordered = [...marks].sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h);

  // divisória em frações da área visível, presa às bordas da imagem
  const left = size.w ? Math.max(0, 0.5 - (cx * w) / size.w) : 0, right = size.w ? Math.min(1, 0.5 + ((1 - cx) * w) / size.w) : 1;
  const at = Math.min(right, Math.max(left, split));
  const clip = w ? Math.min(1, Math.max(0, cx + ((at - 0.5) * size.w) / w)) : 0.5;
  const moveSplit = (e: RPointerEvent) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const r = root.current!.getBoundingClientRect();
    setSplit(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)));
  };

  const chip = "pointer-events-none absolute top-2.5 z-20 rounded-md bg-ink/80 px-2 py-0.5 text-[12px] font-semibold uppercase tracking-wide text-white";
  return (
    <div ref={root} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; }} onDoubleClick={() => setView((v) => (v.z > 1 ? HOME : clampView({ ...v, z: 2.5 })))}
      className={`relative h-full min-h-0 touch-pan-y overflow-hidden bg-[#dfe6ee] ${view.z > 1 ? "cursor-grab active:cursor-grabbing" : ""}`}>
      <div className="absolute left-0 top-0" style={{ width: w, height: h, transform: `translate(${size.w / 2 - cx * w}px, ${size.h / 2 - cy * h}px)` }}>
        {curtain ? curtain(clip) : children}
        {ordered.map((m, i) => {
          const on = selected === m.n;
          return (
            <button key={`${m.n}-${i}`} type="button" aria-label={`Mudança ${m.n}: ${m.title}`} aria-pressed={on} title={m.title} onClick={() => onSelect(on ? null : m.n)}
              className={`absolute rounded-[3px] border-2 transition-opacity ${m.dashed ? "border-dashed" : ""} ${on ? "z-10" : selected !== null ? "opacity-35 hover:opacity-100" : ""}`}
              style={{
                left: `${m.box.x * 100}%`, top: `${m.box.y * 100}%`, width: `${m.box.w * 100}%`, height: `${m.box.h * 100}%`, borderColor: m.color,
                boxShadow: on ? `0 0 0 2px #fff, 0 0 0 4px ${m.color}` : "0 0 0 1px rgb(255 255 255 / .75)",
              }}>
              <span className={`absolute left-0 flex h-5 min-w-5 items-center justify-center rounded-[3px] px-1 text-[11px] font-bold tabular-nums text-white ${m.box.y * h > 22 ? "-top-[22px]" : "top-0"}`} style={{ background: m.color }}>{m.n}</span>
            </button>
          );
        })}
      </div>
      <span className={`${chip} left-2.5`}>{label}</span>
      {endLabel && <span className={`${chip} right-2.5`}>{endLabel}</span>}
      {curtain && (
        <div role="slider" tabIndex={0} aria-label="Divisória entre antes e depois" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(at * 100)}
          onPointerDown={(e) => { e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove={moveSplit}
          onKeyDown={(e) => {
            const step = e.key === "ArrowLeft" ? -0.02 : e.key === "ArrowRight" ? 0.02 : 0;
            if (step) { e.preventDefault(); setSplit(Math.min(right, Math.max(left, at + step))); }
          }}
          className="absolute inset-y-0 z-20 flex w-10 -translate-x-1/2 cursor-ew-resize touch-none items-center justify-center" style={{ left: `${at * 100}%` }}>
          <span className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgb(18_35_63/.35)]" />
          <span className="relative flex size-9 items-center justify-center rounded-full bg-white text-blueprint shadow-lg"><ChevronsLeftRight size={18} /></span>
        </div>
      )}
    </div>
  );
}
