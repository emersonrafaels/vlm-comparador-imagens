/** Fotos do relatório: reduzidas e com as marcações numeradas desenhadas, como no comparador. */
import { fileUrl, type Box, type ComparisonDetail, type Run } from "../api";
import { KIND, boxAt, specImages } from "../format";

/** Fotos por linha no relatório: até três; quatro ficam em duas linhas de duas. */
export const photoColumns = (n: number) => (n === 2 || n === 4 ? 2 : 3);
interface Drawn { n: number; box: Box; color: string }

async function draw(url: string, marks: Drawn[], max = 1000): Promise<string | null> {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const bmp = await createImageBitmap(await r.blob());
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    const w = (canvas.width = Math.round(bmp.width * k)), h = (canvas.height = Math.round(bmp.height * k));
    const g = canvas.getContext("2d")!;
    g.drawImage(bmp, 0, 0, w, h);
    const line = Math.max(2, Math.round(Math.max(w, h) / 320)), font = Math.max(13, Math.round(Math.max(w, h) / 48));
    g.font = `bold ${font}px sans-serif`;
    g.textBaseline = "middle";
    g.textAlign = "center";
    for (const m of marks) {
      const x = m.box.x * w, y = m.box.y * h, bw = m.box.w * w, bh = m.box.h * h;
      g.lineWidth = line + 2; g.strokeStyle = "rgba(255,255,255,.85)"; g.strokeRect(x, y, bw, bh);
      g.lineWidth = line; g.strokeStyle = m.color; g.strokeRect(x, y, bw, bh);
      const tag = font * 1.45, ty = y > tag ? y - tag : y, tx = Math.min(x, w - tag);
      g.fillStyle = m.color; g.fillRect(tx, ty, tag, tag);
      g.fillStyle = "#fff"; g.fillText(String(m.n), tx + tag / 2, ty + tag / 2);
    }
    return canvas.toDataURL("image/jpeg", 0.82);
  } catch {
    return null;
  }
}

/** Fotos de cada grupo, do antes ao depois, pelo número do grupo. */
export async function collectImages(c: ComparisonDetail, run: Run): Promise<Map<number, (string | null)[]>> {
  const files = new Map(c.images.map((i) => [i.id, i.file]));
  const out = new Map<number, (string | null)[]>();
  for (const p of run.pairs) {
    const ids = specImages(p.spec);
    const marks = (i: number) => (p.analysis?.changes ?? []).flatMap((x) => { const box = boxAt(x, i, ids.length); return box ? [{ n: x.n, box, color: KIND[x.kind].color }] : []; });
    out.set(p.n, await Promise.all(ids.map((id, i) => draw(fileUrl(c.id, "images", files.get(id) ?? ""), marks(i)))));
  }
  return out;
}

export function download(content: string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Nome de arquivo a partir do título: sem acento nem símbolo. */
export const slug = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/[^\w-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "comparacao";
