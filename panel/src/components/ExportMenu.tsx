import { ChevronDown, Download, FileCode2, FileJson, FileText, Loader2, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ComparisonDetail, Run } from "../api";
import { download, slug } from "../export/images";
import { downloadPdf } from "../export/pdf";
import { buildReport } from "../export/report";

type Format = "pdf" | "html" | "json";
const ITEMS: { id: Format; label: string; icon: LucideIcon; tone: string; hint: string }[] = [
  { id: "pdf", label: "PDF", icon: FileText, tone: "text-bad", hint: "Relatório com o pedido, a resposta e as fotos marcadas." },
  { id: "html", label: "HTML", icon: FileCode2, tone: "text-blueprint", hint: "O mesmo relatório numa página que abre em qualquer navegador." },
  { id: "json", label: "JSON", icon: FileJson, tone: "text-muted", hint: "O resultado completo, para integração." },
];

/** Exporta a análise aberta. */
export function ExportMenu({ comparison, run }: { comparison: ComparisonDetail; run: Run }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !root.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", close);
    return () => { window.removeEventListener("mousedown", close); window.removeEventListener("keydown", close); };
  }, [open]);

  const save = async (f: Format) => {
    setBusy(true); setError("");
    try {
      const name = slug(comparison.title);
      if (f === "pdf") await downloadPdf(comparison, run);
      else if (f === "html") download(await buildReport(comparison, run), `${name}.html`, "text/html;charset=utf-8");
      else download(JSON.stringify({ comparison: { ...comparison, runs: undefined }, run }, null, 2), `${name}.json`, "application/json");
      setOpen(false);
    } catch (e) { setError(`Não foi possível exportar: ${(e as Error).message}`); } finally { setBusy(false); }
  };
  return (
    <div ref={root} className="relative shrink-0" data-tour="export">
      <button type="button" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg border bg-sheet px-3 py-1.5 text-sm font-medium shadow-sm transition-colors ${open ? "border-blueprint text-blueprint" : "border-line hover:border-blueprint hover:text-blueprint"}`}>
        {busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} Exportar <ChevronDown size={13} className={`transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-30 mt-1 w-72 rounded-lg border border-line bg-sheet p-1.5 text-sm shadow-lg">
          {ITEMS.map(({ id, label, icon: Icon, tone, hint }) => (
            <button key={id} type="button" role="menuitem" disabled={busy} onClick={() => save(id)} className="flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-paper disabled:opacity-60">
              <Icon size={16} className={`mt-0.5 shrink-0 ${tone}`} /><span><b className="block font-medium">{label}</b><span className="text-[12px] text-muted">{hint}</span></span>
            </button>
          ))}
          {error && <p className="px-2.5 py-1.5 text-[12px] text-bad">{error}</p>}
        </div>
      )}
    </div>
  );
}
