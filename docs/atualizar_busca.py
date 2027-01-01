"""Atualiza o índice da busca da documentação (`assets/busca.js`) e confere os links entre as páginas.

Rode depois de mudar um texto: `python docs/atualizar_busca.py`.
A busca lê um arquivo pronto porque uma página aberta direto do disco não consegue ler as outras.
"""

import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote

DOCS = Path(__file__).resolve().parent
VOID = {"img", "input", "br", "meta", "link", "hr"}
SKIP = {"script", "style", "nav", "select", "form"}


class Page(HTMLParser):
    """Separa o texto de `<main>` por título e guarda os ids e os links."""

    def __init__(self, path: Path) -> None:
        super().__init__()
        self.path = path
        self.ids: set[str] = set()
        self.links: list[str] = []
        self.title = ""
        self.sections: list[dict[str, str]] = []
        self._stack: list[tuple[str, bool]] = []  # (tag, conteúdo fica fora da busca)
        self._heading = False
        self.feed(path.read_text(encoding="utf-8"))

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = dict(attrs)
        if a.get("id"):
            self.ids.add(a["id"] or "")
        self.links += [v for k in ("href", "src") if (v := a.get(k))]
        if tag in VOID:
            return
        self._stack.append((tag, tag in SKIP or "data-sem-busca" in a))
        if self._reading() and tag in {"h1", "h2", "h3"}:
            self._heading = True
            anchor = f"#{a['id']}" if a.get("id") else ""
            self.sections.append({"url": self.path.name + anchor, "titulo": "", "texto": ""})
        elif tag in {"p", "li", "td", "th", "pre", "figcaption", "span"}:
            self._add(" ")

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        """Forma do SVG (`<path ... />`): não abre nada, então não há o que fechar."""

    def handle_endtag(self, tag: str) -> None:
        while self._stack and self._stack.pop()[0] != tag:
            pass
        if tag in {"h1", "h2", "h3"}:
            self._heading = False

    def handle_data(self, data: str) -> None:
        if self._stack and self._stack[-1][0] == "title" and not self.title:
            self.title = data.split(" | ")[0]
        self._add(data)

    def _reading(self) -> bool:
        return any(t == "main" for t, _ in self._stack) and not any(skip for _, skip in self._stack)

    def _add(self, text: str) -> None:
        if self.sections and self._reading():
            self.sections[-1]["titulo" if self._heading else "texto"] += text


def main() -> int:
    pages = {p.name: Page(p) for p in sorted(DOCS.glob("*.html"))}
    index = [
        {k: re.sub(r"\s+", " ", v).strip() for k, v in {**s, "pagina": page.title}.items()}
        for page in pages.values()
        for s in page.sections
    ]
    rows = ",\n".join(json.dumps(s, ensure_ascii=False) for s in index)
    text = f"// Gerado por atualizar_busca.py. Não edite à mão.\nwindow.BUSCA = [\n{rows}\n];\n"
    (DOCS / "assets" / "busca.js").write_text(text, encoding="utf-8", newline="\n")
    print(f"{len(index)} trechos de {len(pages)} páginas no índice da busca.")

    broken = []
    for name, page in pages.items():
        for link in page.links:
            if re.match(r"[a-z]+:", link):
                continue
            file, _, anchor = unquote(link).partition("#")
            target = (DOCS / file).resolve() if file else page.path
            if not target.exists() or (anchor and target.name in pages and anchor not in pages[target.name].ids):
                broken.append(f"{name}: {link}")
    for b in broken:
        print("Link quebrado:", b)
    return 1 if broken else 0


if __name__ == "__main__":
    sys.exit(main())
