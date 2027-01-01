import { ArrowLeft, ArrowRight, Blend, Compass, FileSpreadsheet, FolderOpen, Crosshair, FileDown, FileText, Flame, Images, ListChecks, MessageSquareText, RotateCcw, ScanSearch, Sparkles, SquareSplitHorizontal, X, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { versionLabel } from "../version";

const DONE_KEY = "comparador.onboarding.done";
/** Já viu as boas-vindas? (na primeira visita, abrem sozinhas) */
export const onboardingDone = () => { try { return localStorage.getItem(DONE_KEY) === "1"; } catch { return true; } };
const markDone = () => { try { localStorage.setItem(DONE_KEY, "1"); } catch { /* armazenamento indisponível */ } };

interface Slide { icon: LucideIcon; tone: string; title: string; text: ReactNode; points: { icon: LucideIcon; text: ReactNode }[] }
export const SLIDES: Slide[] = [
  {
    icon: ScanSearch, tone: "#2450b8", title: "O que mudou entre as imagens",
    text: "Envie o antes, o depois e, se houver, as fotos do durante. Diga o que quer saber e um modelo de visão aponta as mudanças, uma a uma.",
    points: [
      { icon: Images, text: <>De duas a seis fotos soltas do mesmo lugar: <b>antes</b>, <b>durante</b> e <b>depois</b></> },
      { icon: FileText, text: <>Um <b>PDF</b>: as fotos são extraídas com a legenda e a página</> },
      { icon: Sparkles, text: <>Num relatório com vários locais, as fotos são agrupadas <b>sozinhas</b>, em sequência ou à mão</> },
    ],
  },
  {
    icon: SquareSplitHorizontal, tone: "#5b3a9e", title: "Compare com os próprios olhos",
    text: "O resultado abre num comparador visual. Quando as fotos têm ângulos parecidos, uma é ajustada ao enquadramento da outra.",
    points: [
      { icon: Blend, text: <>Lado a lado, <b>cortina</b>, sobreposição e alternância, com zoom</> },
      { icon: Flame, text: <><b>Mapa de diferenças</b>: pinta os pontos em que os pixels mudaram</> },
      { icon: Crosshair, text: <>Cada mudança tem uma <b>marcação numerada</b>: clique para localizar</> },
    ],
  },
  {
    icon: MessageSquareText, tone: "#23784f", title: "Leia, pergunte de novo, compartilhe",
    text: "Cada pedido vira uma análise no histórico da comparação. O modelo pode errar: confira as imagens antes de decidir.",
    points: [
      { icon: ListChecks, text: <>Mudanças separadas do que é só <b>ângulo ou luz</b>, com relevância e confiança</> },
      { icon: RotateCcw, text: <><b>Analisar de novo</b>: mude o pedido, os grupos ou o modelo sem reenviar os arquivos</> },
      { icon: FileDown, text: <>Exporte em <b>PDF, HTML ou JSON</b>, com as fotos marcadas</> },
    ],
  },
  {
    icon: FolderOpen, tone: "#0f6f7c", title: "Vários relatórios de uma vez",
    text: "Na seção Backtest, envie vários PDFs e fotos, ou uma pasta inteira. Você acompanha a execução ao vivo e pode repetir com outro modelo para comparar.",
    points: [
      { icon: ListChecks, text: <>Um parecer por relatório: <b>executado, parcial, não executado</b> ou não dá para confirmar</> },
      { icon: RotateCcw, text: <>Pare, continue e repita só o que falhou, sem perder o que está pronto</> },
      { icon: FileSpreadsheet, text: <>Baixe a <b>base em Excel</b> para enviar a quem não usa o painel</> },
    ],
  },
];

/** Boas-vindas: abre na primeira visita e pelo menu Ajuda; a última tela oferece o tour guiado. */
export function Onboarding({ onClose, onTour }: { onClose: () => void; onTour: () => void }) {
  const [i, setI] = useState(0);
  const primary = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => { markDone(); onClose(); }, [onClose]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight") setI((k) => Math.min(SLIDES.length - 1, k + 1));
      else if (e.key === "ArrowLeft") setI((k) => Math.max(0, k - 1));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [close]);
  useEffect(() => { primary.current?.focus(); }, [i]);
  const s = SLIDES[i], Icon = s.icon, last = i === SLIDES.length - 1;
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="onboarding-title" className="fixed inset-0 z-[60] flex items-center justify-center bg-ink/60 p-4" onClick={close}>
      <div className="surgir flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-sheet shadow-2xl md:flex-row" onClick={(e) => e.stopPropagation()}>
        <div className="flex shrink-0 flex-col justify-between p-6 text-white md:w-60" style={{ background: `linear-gradient(160deg, ${s.tone}, #12233f)` }}>
          <p className="font-semibold leading-tight">Comparador de Imagens<span className="block text-[12px] font-normal text-white/70">Painel {versionLabel}</span></p>
          <span className="mx-auto my-5 flex size-24 items-center justify-center rounded-3xl bg-white/15 ring-1 ring-white/25"><Icon size={46} strokeWidth={1.6} /></span>
          <p className="hidden text-[12px] text-white/70 md:block">{i + 1} de {SLIDES.length}</p>
        </div>
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-4 pt-5">
            <div className="flex items-start justify-between gap-3"><h2 id="onboarding-title" className="largo text-2xl font-bold leading-tight">{s.title}</h2>
              <button type="button" aria-label="Fechar" onClick={close} className="-mr-2 -mt-1 rounded-full p-1.5 text-muted hover:bg-paper hover:text-ink"><X size={18} /></button></div>
            <p className="mt-2 text-[15px] leading-relaxed text-ink/85">{s.text}</p>
            <ul className="mt-4 space-y-2.5">{s.points.map((p, k) => { const P = p.icon; return <li key={k} className="flex items-start gap-3 text-[14px] leading-snug"><span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-paper" style={{ color: s.tone }}><P size={15} /></span><span className="pt-1">{p.text}</span></li>; })}</ul>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-6 py-4">
            <div className="flex items-center gap-1.5">{SLIDES.map((sl, k) => <button key={k} type="button" aria-current={k === i} aria-label={`${k + 1}. ${sl.title}`} onClick={() => setI(k)} className={`h-2 rounded-full transition-all ${k === i ? "w-6 bg-blueprint" : "w-2 bg-line hover:bg-muted/50"}`} />)}</div>
            <div className="flex items-center gap-2 text-sm">
              {i > 0 && <button type="button" onClick={() => setI(i - 1)} className="flex items-center gap-1 rounded-lg px-3 py-2 text-muted hover:bg-paper hover:text-ink"><ArrowLeft size={15} /> Anterior</button>}
              {last && <button type="button" onClick={() => { close(); onTour(); }} className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-2 font-medium hover:border-blueprint hover:text-blueprint"><Compass size={15} /> Tour guiado</button>}
              <button ref={primary} type="button" onClick={() => (last ? close() : setI(i + 1))} className="flex items-center gap-1.5 rounded-lg bg-blueprint px-4 py-2 font-semibold text-white shadow-sm hover:bg-[#1c3f94]">{last ? "Começar" : <>Próximo <ArrowRight size={15} /></>}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
