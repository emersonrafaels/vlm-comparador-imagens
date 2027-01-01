import { ArrowRight, ChevronDown, FileText, Play, ZoomIn } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";
import { fileUrl, type ComparisonDetail, type ImageItem, type Run } from "../api";
import { BASIS, MOMENT, PAIRING, imageTitle, modelName, plural, specImages, stageLabels, when } from "../format";
import type { LightboxItem } from "./ui/Lightbox";
import { Card } from "./ui/Panel";
import { InfoTip, Tooltip } from "./ui/Tooltip";

interface Props {
  comparison: ComparisonDetail;
  /** análise aberta */
  run: Run | null;
  /** pedido escrito no envio, ainda não analisado */
  waiting?: string;
  /** escolha de qual análise está aberta */
  picker: ReactNode;
  analyze: () => void;
  openPhoto: (items: LightboxItem[], index: number) => void;
}

/** O que foi pedido e como as fotos foram lidas. Só leitura: mudanças são feitas em "Analisar de novo". */
export function InputTab({ comparison, run, waiting, picker, analyze, openPhoto }: Props) {
  const { images } = comparison;
  const byId = new Map(images.map((i) => [i.id, i]));
  const place = (i: ImageItem) => [i.page && `página ${i.page}`, i.section].filter(Boolean).join(" · ");
  const items = images.map((i, k) => ({ url: fileUrl(comparison.id, "images", i.file), caption: [`${k + 1}. ${imageTitle(i)}`, place(i)].filter(Boolean).join(" · ") }));
  const zoom = (id: string) => openPhoto(items, images.findIndex((i) => i.id === id));
  const roles = (id: string) => (run?.pairs ?? []).flatMap(({ n, spec }) => { const ids = specImages(spec), k = ids.indexOf(id); return k < 0 ? [] : [`${run!.pairs.length > 1 ? `Grupo ${n} · ` : ""}${stageLabels(ids.length)[k].toLowerCase()}`]; });
  // fotos seguidas da mesma seção do PDF ficam juntas, com o título dela
  const blocks: { section: string; start: number; list: ImageItem[] }[] = [];
  images.forEach((img, k) => {
    const current = blocks[blocks.length - 1], section = img.section ?? "";
    if (current && current.section === section) current.list.push(img);
    else blocks.push({ section, start: k, list: [img] });
  });

  return (
    <div className="space-y-5">
      {!run && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-blueprint/30 bg-blueprint-soft/70 px-5 py-4">
          <p className="min-w-0 flex-1 basis-72"><b>Confira se as fotos foram lidas direito.</b> <span className="block text-sm text-ink/80">Depois é só analisar. Se quiser, ajuste o pedido e os grupos na próxima janela.</span></p>
          <button type="button" onClick={analyze} className="flex items-center gap-2 rounded-lg bg-blueprint px-5 py-2 font-semibold text-white shadow-sm hover:bg-[#1d44a0]"><Play size={16} /> Analisar</button>
        </div>
      )}
      {(run || waiting) && (
        <Card section="pedido" title="O que foi pedido" aside={picker}>
          <p className="whitespace-pre-line leading-relaxed">{run?.prompt ?? waiting}</p>
          {run && (
            <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-2 border-t border-line pt-3 text-sm">
              <Fact label="Analisado em">{when(run.created_at)}</Fact>
              <Fact label="Modelo">{run.mode === "simulated" ? "modo simulado" : run.main_model === run.fast_model ? modelName(run.main_model) : `${modelName(run.main_model)} e ${modelName(run.fast_model)}`}</Fact>
              {images.length > 2 && <Fact label={<>Formação dos grupos <InfoTip term="pairing" /></>}>{PAIRING[run.pairing]}</Fact>}
              <Fact label="Fotos">{images.length}{run.unpaired.length > 0 && `, ${run.unpaired.length} fora dos grupos`}</Fact>
            </dl>
          )}
        </Card>
      )}

      {run && run.pairs.length > 0 && (
        <Card section="grupos-usados" tour="groups" title={run.pairs.length > 1 ? `Grupos comparados (${run.pairs.length})` : "Fotos comparadas"} help={<InfoTip term="pair" />}>
          <ol className="-my-1 divide-y divide-line/70">
            {run.pairs.map((p) => {
              const ids = specImages(p.spec), labels = stageLabels(ids.length);
              return (
                <li key={p.n} className="grid gap-x-5 gap-y-2 py-3 md:grid-cols-[210px_minmax(0,1fr)]">
                  <div className="min-w-0 text-sm"><b className="block leading-snug">{run.pairs.length > 1 && `${p.n}. `}{p.spec.subject || plural(ids.length, "foto")}</b><span className="text-[13px] text-muted">{plural(ids.length, "foto")}, grupo formado {BASIS[p.spec.basis] ?? p.spec.basis}</span></div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {ids.map((id, i) => {
                      const img = byId.get(id);
                      return img && (
                        <Fragment key={i}>
                          {i > 0 && <ArrowRight size={15} className="shrink-0 text-muted" aria-hidden />}
                          <button type="button" onClick={() => zoom(id)} aria-label={`Ampliar: ${labels[i]}, foto ${images.indexOf(img) + 1}`} className="group w-28 text-left text-[12px]">
                            <span className="relative block h-20 overflow-hidden rounded-lg border border-line bg-paper group-hover:border-blueprint"><img src={fileUrl(comparison.id, "images", img.file)} alt="" loading="lazy" className="size-full object-cover" />
                              <span className="absolute left-1 top-1 rounded bg-ink/80 px-1 text-[11px] font-bold tabular-nums text-white">{images.indexOf(img) + 1}</span></span>
                            <span className="mt-0.5 block font-semibold">{labels[i]}</span>
                          </button>
                        </Fragment>
                      );
                    })}
                  </div>
                </li>
              );
            })}
          </ol>
        </Card>
      )}

      <Card section="fotos-lidas" tour="gallery" title={`Fotos lidas (${images.length})`} sub={comparison.pdfs.length ? "Na ordem em que aparecem no documento, com o texto que estava ao lado." : "Na ordem em que foram enviadas."}
        aside={comparison.pdfs.length > 0 && <span className="flex flex-wrap gap-x-4 gap-y-1 text-sm">{comparison.pdfs.map((p) => <a key={p} href={fileUrl(comparison.id, "original", p)} target="_blank" rel="noreferrer" className="flex items-center gap-1 font-medium text-blueprint hover:underline"><FileText size={14} />Abrir {p}</a>)}</span>}>
        <div className="space-y-5">
          {blocks.map((b) => (
            <Block key={b.start} title={b.section} n={b.list.length}>
              <ol className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(180px,1fr))]">
                {b.list.map((img, j) => {
                  const k = b.start + j, role = roles(img.id), out = run?.unpaired.find((u) => u.image === img.id);
                  return (
                    <li key={img.id} className={`group relative overflow-hidden rounded-xl border bg-sheet ${out ? "border-dashed border-muted/50" : "border-line"}`}>
                      <button type="button" onClick={() => openPhoto(items, k)} aria-label={`Ampliar a foto ${k + 1}`} className="relative block h-32 w-full bg-paper">
                        <img src={items[k].url} alt={imageTitle(img)} loading="lazy" className="size-full object-contain" />
                        <span className="absolute inset-0 hidden items-center justify-center bg-ink/30 text-white group-hover:flex"><ZoomIn size={22} /></span>
                      </button>
                      <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-ink/80 px-1.5 text-[12px] font-bold tabular-nums text-white">{k + 1}</span>
                      <div className="space-y-1 p-2.5 text-[13px]">
                        <p className="line-clamp-2 font-medium leading-snug" title={imageTitle(img)}>{imageTitle(img)}</p>
                        <p className="text-[12px] text-muted">{img.page ? `Página ${img.page}` : `${img.width} × ${img.height}`}{img.taken_at && ` · ${new Date(img.taken_at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}`}</p>
                        {role.map((r) => <span key={r} className="mr-1 inline-block rounded bg-blueprint-soft px-1.5 text-[11px] font-semibold text-blueprint">{r}</span>)}
                        {!role.length && (out ? <Tooltip content={out.reason}><span className="cursor-help rounded bg-paper px-1.5 text-[11px] font-semibold text-muted">Fora dos grupos</span></Tooltip>
                          : img.hint && <Tooltip content="Lido na seção, na legenda ou no nome do arquivo"><span className="cursor-help rounded bg-paper px-1.5 text-[11px] font-semibold text-muted">{MOMENT[img.hint]}</span></Tooltip>)}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </Block>
          ))}
        </div>
      </Card>
    </div>
  );
}

/** Fotos de uma seção do documento, que recolhe pelo título dela. */
function Block({ title, n, children }: { title: string; n: number; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <section>
      {title && <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold"><button type="button" aria-expanded={open} title={open ? "Recolher" : "Expandir"} onClick={() => setOpen(!open)} className="-ml-1 flex items-center gap-1.5 rounded-md pr-1 text-left hover:text-blueprint"><ChevronDown size={15} aria-hidden className={`shrink-0 text-muted transition-transform ${open ? "" : "-rotate-90"}`} />{title}{!open && <span className="font-normal text-muted">{plural(n, "foto")}</span>}</button><span className="h-px flex-1 bg-line" aria-hidden /></h4>}
      <div hidden={!open}>{children}</div>
    </section>
  );
}

function Fact({ label, children }: { label: ReactNode; children: ReactNode }) {
  return <div><dt className="flex items-center gap-1 text-[12px] text-muted">{label}</dt><dd className="font-medium">{children}</dd></div>;
}
