// Comportamento da documentação. Sem dependências e sem rede: funciona ao abrir o arquivo com dois cliques.
(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

  function make(tag, props = {}, ...children) {
    const el = Object.assign(document.createElement(tag), props);
    el.append(...children);
    return el;
  }

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  // ------------------------------------------------------------ menu no celular
  const menu = $(".paginas");
  const menuButton = $(".abrir-menu");
  if (menu && menuButton) {
    const setMenu = (open) => {
      menu.classList.toggle("aberta", open);
      menuButton.setAttribute("aria-expanded", String(open));
      menuButton.setAttribute("aria-label", open ? "Fechar as páginas" : "Abrir as páginas");
    };
    const isOpen = () => menu.classList.contains("aberta");
    menuButton.addEventListener("click", () => setMenu(!isOpen()));
    document.addEventListener("click", (e) => {
      if (isOpen() && !e.target.closest(".paginas, .abrir-menu")) setMenu(false);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && isOpen()) {
        setMenu(false);
        menuButton.focus();
      }
    });
  }

  // ------------------------------------------------------------ "Nesta página", montado a partir dos títulos
  const toc = $(".nesta");
  const headings = $$(".texto h2[id], .texto h3[id]");
  const names = headings.map((h) => h.textContent);
  for (const [i, h] of headings.entries()) {
    const name = names[i];
    h.append(make("a", { className: "ancora", href: `#${h.id}`, textContent: "#", ariaLabel: `Link para ${name}` }));
  }
  if (toc && headings.length) {
    const links = headings.map((h, i) =>
      make("a", { href: `#${h.id}`, textContent: names[i].replace(/ \([a-z_]+\)$/, ""), className: h.tagName === "H3" ? "sub" : "" }),
    );
    const details = make("details", {}, make("summary", { textContent: "Nesta página" }));
    details.append(make("ul", {}, ...links.map((a) => make("li", {}, a))));
    toc.append(details);
    toc.hidden = false;

    const narrow = matchMedia("(max-width: 1180px)");
    const fit = () => (details.open = !narrow.matches);
    narrow.addEventListener("change", fit);
    fit();

    const mark = () => {
      const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
      let current = headings.findLastIndex((h) => h.getBoundingClientRect().top < 130);
      if (atEnd && scrollY > 0) current = headings.length - 1;
      links.forEach((a, i) => (i === current ? a.setAttribute("aria-current", "true") : a.removeAttribute("aria-current")));
    };
    addEventListener("scroll", () => requestAnimationFrame(mark), { passive: true });
    mark();
  }

  // ------------------------------------------------------------ copiar código
  for (const block of $$(".codigo")) {
    const button = make("button", { type: "button", textContent: "Copiar" });
    button.addEventListener("click", async () => {
      const text = $("code", block).textContent;
      let done = true;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // file:// pode recusar a área de transferência: seleciona o texto e tenta o modo antigo
        getSelection().selectAllChildren($("code", block));
        done = document.execCommand("copy");
      }
      button.textContent = done ? "Copiado" : "Selecionado: use Ctrl+C";
      setTimeout(() => (button.textContent = "Copiar"), 2000);
    });
    block.append(button);
  }

  // ------------------------------------------------------------ imagem ampliada
  if ($(".foto")) {
    const big = make("img", { alt: "" });
    const close = make("button", { type: "button", className: "botao", textContent: "Fechar" });
    const dialog = make("dialog", { className: "ampliada", ariaLabel: "Imagem ampliada" }, close, big);
    dialog.addEventListener("click", () => dialog.close());
    document.body.append(dialog);
    for (const button of $$(".foto")) {
      button.addEventListener("click", () => {
        const img = $("img", button);
        big.src = img.src;
        big.alt = img.alt;
        dialog.showModal();
      });
    }
  }

  // ------------------------------------------------------------ busca
  const opener = $(".abrir-busca");
  const sections = (window.BUSCA || []).map((s) => ({ ...s, t: fold(s.titulo), x: fold(s.texto) }));

  /** Sem acento e em minúsculas, com o mesmo número de letras do original, para marcar o trecho certo. */
  function fold(text) {
    return Array.from(text, (c) => c.normalize("NFD")[0].toLowerCase()[0]).join("");
  }

  function find(query) {
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return sections
      .map((s) => {
        let score = 0;
        for (const w of words) {
          const inTitle = s.t.includes(w);
          const inText = s.x.includes(w);
          if (!inTitle && !inText) return null;
          score += (inTitle ? 10 : 0) + Math.min(s.x.split(w).length - 1, 5);
        }
        return { s, score, words };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score)
      .slice(0, 12);
  }

  function excerpt({ s, words }) {
    const first = Math.min(...words.map((w) => s.x.indexOf(w)).filter((i) => i >= 0));
    const at = Number.isFinite(first) ? first : 0;
    const from = at < 50 ? 0 : s.texto.indexOf(" ", at - 45) + 1;
    const to = Math.min(s.texto.length, from + 150);
    const p = make("p");
    if (from) p.append("…");
    for (let i = from; i < to; ) {
      const word = words.find((w) => s.x.startsWith(w, i));
      if (word) p.append(make("mark", { textContent: s.texto.slice(i, i + word.length) }));
      else p.append(s.texto[i]);
      i += word ? word.length : 1;
    }
    p.normalize();
    if (to < s.texto.length) p.append("…");
    return p;
  }

  if (opener && sections.length) {
    const input = make("input", { type: "text", placeholder: "O que você procura?", ariaLabel: "Buscar na documentação", autocomplete: "off" });
    const close = make("button", { type: "button", className: "botao", textContent: "Fechar" });
    const list = make("ul", { className: "busca-lista" });
    const note = make("p", { className: "busca-aviso", role: "status" });
    const dialog = make("dialog", { className: "busca", ariaLabel: "Busca" }, make("div", { className: "busca-campo" }, input, close), note, list);
    document.body.append(dialog);
    let chosen = 0;

    const choose = (i) => {
      const links = $$("a", list);
      if (!links.length) return;
      chosen = (i + links.length) % links.length;
      links.forEach((a, k) => a.classList.toggle("atual", k === chosen));
      links[chosen].scrollIntoView({ block: "nearest" });
    };
    const show = () => {
      const found = find(input.value);
      const typed = input.value.trim();
      note.textContent = !typed
        ? "Digite uma palavra, como custo, legenda ou confiança."
        : found.length
          ? ""
          : `Nada encontrado para "${typed}". Tente uma palavra só ou um termo parecido.`;
      note.hidden = Boolean(found.length);
      list.replaceChildren(
        ...found.map((hit) => {
          const title = make("strong", { textContent: hit.s.titulo });
          const where = hit.s.pagina === hit.s.titulo ? "" : make("em", { textContent: ` em ${hit.s.pagina}` });
          return make("li", {}, make("a", { href: hit.s.url }, title, where, excerpt(hit)));
        }),
      );
      choose(0);
    };
    const open = () => {
      if (dialog.open) return;
      dialog.showModal();
      input.select();
      show();
    };
    input.addEventListener("input", show);
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        choose(chosen + (e.key === "ArrowDown" ? 1 : -1));
      } else if (e.key === "Enter") {
        $$("a", list)[chosen]?.click();
      }
    });
    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog || e.target.closest("a")) dialog.close();
    });
    opener.addEventListener("click", open);
    opener.hidden = false;
    document.addEventListener("keydown", (e) => {
      const typing = e.target.closest?.("input, select, textarea");
      if ((e.key === "/" && !typing) || (e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        open();
      }
    });
  }

  // ------------------------------------------------------------ cortina da página inicial
  const curtain = $(".cortina");
  if (curtain) {
    const range = $("input", curtain);
    const target = $(".alvo", curtain);
    const images = $$(".camada img", curtain);
    const buttons = $$(".mudancas button");
    let sweep = 0;

    const place = (x) => {
      range.value = x;
      curtain.style.setProperty("--x", `${x}%`);
      range.setAttribute("aria-valuetext", `${Math.round(x)}% da foto mostra o antes`);
    };
    const slide = (from, to, ms) => {
      cancelAnimationFrame(sweep);
      if (calm) return place(to);
      const start = performance.now();
      const step = (now) => {
        const t = Math.max(0, Math.min((now - start) / ms, 1));
        place(from + (to - from) * (1 - (1 - t) ** 3));
        if (t < 1) sweep = requestAnimationFrame(step);
      };
      sweep = requestAnimationFrame(step);
    };

    /** Aproxima a mudança e deixa a divisória no meio dela; sem `button`, volta à foto inteira. */
    const focusOn = (button) => {
      buttons.forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
      curtain.toggleAttribute("data-zoom", Boolean(button));
      let scale = 1;
      let dx = 0;
      let dy = 0;
      if (button) {
        const [x, y, w, h] = button.dataset.area.split(" ").map(Number);
        scale = Math.max(1, Math.min(0.62 / Math.max(w, h), 2.8));
        const clamp = (v) => Math.min(0, Math.max(1 - scale, v));
        dx = clamp(0.5 - (x + w / 2) * scale);
        dy = clamp(0.5 - (y + h / 2) * scale);
        const box = { left: x * scale + dx, top: y * scale + dy, width: w * scale, height: h * scale };
        for (const [side, value] of Object.entries(box)) target.style[side] = `${value * 100}%`;
        slide(Number(range.value), (box.left + box.width / 2) * 100, 480);
      }
      for (const img of images) img.style.transform = `translate(${dx * 100}%, ${dy * 100}%) scale(${scale})`;
    };

    range.addEventListener("input", () => {
      cancelAnimationFrame(sweep);
      place(Number(range.value));
    });
    for (const b of buttons) b.addEventListener("click", () => focusOn(b.getAttribute("aria-pressed") === "true" ? null : b));
    slide(96, 50, 1100);
  }

  // ------------------------------------------------------------ caminho da foto: quais etapas rodam
  const path = $("[data-ferramenta=caminho]");
  if (path) {
    const MAX_GROUPS = 20;
    let groups = 4;
    const count = (name, calls, text) => {
      const step = $(`[data-etapa=${name}]`, path);
      step.toggleAttribute("data-parado", calls === 0);
      $(".conta", step).replaceChildren(calls ? make("b", { textContent: text ?? plural(calls, "chamada", "chamadas") }) : text);
    };
    const update = () => {
      const sent = $("input:checked", path).value;
      const n = sent === "duas" ? 1 : groups;
      const pairing = sent === "sem" ? 1 : 0;
      const synthesis = n > 1 ? 1 : 0;
      $("output", path).textContent = n;
      $("[data-passo='-1']", path).disabled = sent === "duas" || n === 1;
      $("[data-passo='1']", path).disabled = sent === "duas" || n === MAX_GROUPS;
      count("agente-grupos", pairing, pairing ? undefined : "Não é chamado");
      count("comparacao", n);
      count("sintese", synthesis, synthesis ? undefined : "Não é chamada");
      const parts = [pairing && "1 para formar os grupos", `${n} de comparação`, synthesis && "1 de síntese"].filter(Boolean);
      const total = n + pairing + synthesis;
      $(".total", path).replaceChildren(
        make("b", { textContent: plural(total, "chamada ao modelo", "chamadas ao modelo") }),
        parts.length > 1 ? `: ${parts.slice(0, -1).join(", ")} e ${parts.at(-1)}.` : ", a da comparação.",
      );
    };
    path.addEventListener("change", update);
    for (const b of $$("[data-passo]", path)) {
      b.addEventListener("click", () => {
        groups = Math.max(1, Math.min(MAX_GROUPS, groups + Number(b.dataset.passo)));
        update();
      });
    }
    $(".controles", path).hidden = false;
    $(".total", path).hidden = false;
    update();
  }

  // ------------------------------------------------------------ calculadora do parecer do conjunto
  const VERDICTS = {
    executed: "Executado",
    partial: "Parcial",
    not_executed: "Não executado",
    undetermined: "Não dá para confirmar",
    not_applicable: "Não se aplica",
  };

  /** Mesma regra de `overall_service`, em comparador/models.py. Se mudar lá, mude aqui. */
  function overall(services) {
    const seen = new Set(services.filter((s) => s !== "not_applicable"));
    if (!seen.size) return "not_applicable";
    if (seen.has("partial") || (seen.has("executed") && seen.has("not_executed"))) return "partial";
    return seen.size === 1 ? [...seen][0] : "undetermined";
  }

  function explain(services, result) {
    const counted = services.filter((s) => s !== "not_applicable");
    if (result === "not_applicable") return "Nenhum grupo documenta um serviço, então a tela não mostra parecer.";
    if (result === "partial") {
      return counted.includes("partial")
        ? "Há pelo menos um grupo parcial."
        : "Há grupos executados e não executados no mesmo relatório.";
    }
    if (result === "undetermined") return "Há pelo menos um grupo sem confirmação, e nenhum caso de parcial.";
    return `Todos os grupos que contam estão como "${VERDICTS[result]}".`;
  }

  const calculator = $("[data-ferramenta=parecer]");
  if (calculator) {
    const MAX_ROWS = 8;
    const list = $(".grupos", calculator);
    const add = $("[data-acao=adicionar]", calculator);
    let values = ["executed", "executed", "executed", "failed"];
    const options = { ...VERDICTS, failed: "Falhou na análise" };

    const update = () => {
      const services = values.map((v) => (v === "failed" ? "undetermined" : v));
      const result = overall(services);
      const badge = $(".saida .parecer", calculator);
      badge.textContent = VERDICTS[result];
      badge.dataset.valor = result;
      $(".saida p + p", calculator).textContent = explain(services, result);
    };
    const draw = () => {
      list.replaceChildren(
        ...values.map((value, i) => {
          const select = make("select", { id: `grupo-${i + 1}` });
          for (const [v, label] of Object.entries(options)) select.append(make("option", { value: v, textContent: label }));
          select.value = value;
          select.addEventListener("change", () => {
            values[i] = select.value;
            update();
          });
          const remove = make("button", { type: "button", className: "botao", textContent: "Tirar", ariaLabel: `Tirar o grupo ${i + 1}` });
          remove.disabled = values.length === 1;
          remove.addEventListener("click", () => {
            values.splice(i, 1);
            draw();
            $("select", list.children[Math.min(i, values.length - 1)]).focus();
          });
          return make("li", {}, make("label", { htmlFor: select.id, textContent: `Grupo ${i + 1}` }), select, remove);
        }),
      );
      add.disabled = values.length === MAX_ROWS;
      update();
    };
    add.addEventListener("click", () => {
      values.push("executed");
      draw();
      $("select", list.lastElementChild).focus();
    });
    calculator.hidden = false;
    draw();
  }
})();
