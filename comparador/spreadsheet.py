"""Base de resultado do backtest em Excel: Resumo, Relatórios, Grupos e Mudanças, para quem não usa o painel."""

from __future__ import annotations

import io
from collections import Counter
from collections.abc import Sequence
from typing import Any

from .batch import SERVICE_PT, needs_retry
from .models import Batch, Comparison, Run
from .store import Store

LEVEL_PT = {"none": "Sem mudança", "minor": "Pequena", "moderate": "Média", "major": "Grande"}
KIND_PT = {
    "added": "Acrescentado", "removed": "Retirado", "modified": "Alterado", "moved": "Mudou de lugar",
    "repaired": "Reparado", "damaged": "Danificado",
}  # fmt: skip
GRADE_PT = {"high": "Alta", "medium": "Média", "low": "Baixa"}
STATUS_PT = {"queued": "Não analisado", "running": "Em análise", "done": "Analisado", "error": "Falhou"}
SERVICE_COLOR = {"executed": "DDF0E5", "partial": "FDF1DC", "not_executed": "F8E4E2", "undetermined": "E9ECF2"}
MAX_CELL = 32_000  # o Excel aceita 32.767 caracteres por célula


def bullets(items: Sequence[str]) -> str:
    """Um item por linha dentro da célula; sem marcador quando é um só."""
    return items[0] if len(items) == 1 else "\n".join(f"• {x}" for x in items)


def build(batch: Batch, store: Store) -> bytes:
    """O arquivo .xlsx da rodada, com o que já estiver pronto.

    Raises:
        ImportError: openpyxl não instalado.
    """
    from openpyxl import Workbook
    from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    wb = Workbook()
    white, blue = Font(bold=True, color="FFFFFF"), PatternFill("solid", fgColor="1D44A0")

    def put(ws, row: int, col: int, value: Any):
        if isinstance(value, str):
            value = ILLEGAL_CHARACTERS_RE.sub(" ", value)[:MAX_CELL]
        cell = ws.cell(row, col, value)
        if isinstance(value, str):
            cell.data_type = "s"  # texto do modelo ou do PDF que comece com "=" não vira fórmula
        cell.alignment = Alignment(vertical="top", wrap_text=True)
        return cell

    def sheet(title: str, columns: list[tuple[str, int]]):
        """Aba com cabeçalho fixo; devolve a função que acrescenta uma linha."""
        ws = wb.create_sheet(title)
        for i, (name, width) in enumerate(columns, 1):
            cell = put(ws, 1, i, name)
            cell.font, cell.fill = white, blue
            ws.column_dimensions[get_column_letter(i)].width = width
        ws.freeze_panes = "C2"
        ws.auto_filter.ref = f"A1:{get_column_letter(len(columns))}1"

        def add(values: Sequence[Any], service: str | None = None) -> None:
            row = ws.max_row + 1
            for i, v in enumerate(values, 1):
                cell = put(ws, row, i, v)
                if service in SERVICE_COLOR and v == SERVICE_PT[service]:
                    cell.fill, cell.font = PatternFill("solid", fgColor=SERVICE_COLOR[service]), Font(bold=True)
            ws.auto_filter.ref = f"A1:{get_column_letter(len(columns))}{row}"

        return add

    ws = wb.active
    ws.title = "Resumo"
    ws.column_dimensions["A"].width, ws.column_dimensions["B"].width = 34, 90
    results = [i.result for i in batch.items if i.result]
    services = Counter(r.service for r in results)
    waiting = sum(i.status in ("queued", "running") for i in batch.items)
    rows: list[tuple[str, Any]] = [
        ("Backtest", batch.title),
        ("Rodada", batch.round),
        ("Criado em", f"{batch.created_at:%d/%m/%Y %H:%M}"),
        ("Pedido", batch.prompt),
        ("Relatórios", len(batch.items)),
        ("Analisados", sum(i.status == "done" for i in batch.items)),
        ("Com falha", sum(i.status == "error" for i in batch.items)),
        ("Analisados em parte (grupo com falha)", sum(i.status == "done" and needs_retry(i) for i in batch.items)),
        *((f"Serviço: {SERVICE_PT[k].lower()}", services[k]) for k in SERVICE_PT if k != "not_applicable" or services[k]),
        ("Para conferir", sum(bool(r.review) for r in results)),
        ("Modelo", batch.main_model if batch.mode == "api" else "Simulado"),
        ("Versão das instruções", batch.prompts_version or "Não registrada"),
        ("Como ler", "Cada linha de Relatórios é um PDF ou as fotos de uma pasta. Grupos detalha cada local comparado e "
         "Mudanças, cada mudança vista. "
         "A coluna Nº do relatório liga as três abas."),
        ("Atenção", "Resultado gerado por modelo de IA, que pode errar. Confira as fotos antes de decidir, a começar pelas "
         "linhas marcadas em Conferir."),
    ]  # fmt: skip
    if waiting:
        rows.insert(0, ("BASE PARCIAL", f"{waiting} relatórios ainda não foram analisados."))
    if batch.mode == "simulated":
        rows.insert(0, ("MODO SIMULADO", "Nenhum modelo analisou as imagens: os textos e pareceres são de demonstração."))
    for n, (label, value) in enumerate(rows, 1):
        put(ws, n, 1, label).font = Font(bold=True)
        put(ws, n, 2, value).alignment = Alignment(horizontal="left", vertical="top", wrap_text=True)

    reports = sheet("Relatórios", [
        ("Nº do relatório", 10), ("Arquivo", 38), ("Pasta", 22), ("Situação", 14), ("Serviço executado?", 20),
        ("Motivo", 60), ("Pendências", 50), ("Conclusão", 60), ("Conferir?", 10), ("Por que conferir", 42),
        ("Pontos de atenção", 50), ("Grupos comparados", 11), ("Mudanças", 11), ("Tamanho da mudança", 13),
        ("Fotos lidas", 9), ("Fotos fora dos grupos", 11), ("Analisado em", 17), ("Erro", 50),
    ])  # fmt: skip
    groups = sheet("Grupos", [
        ("Nº do relatório", 10), ("Arquivo", 38), ("Grupo", 8), ("Local ou objeto", 34), ("Serviço executado?", 20),
        ("Motivo", 60), ("Pendências", 50), ("Resposta", 60), ("Detalhes", 70), ("Mudanças", 11),
        ("Tamanho da mudança", 13), ("Fotos comparadas", 40), ("O que não dá para afirmar", 50), ("Erro", 40),
    ])  # fmt: skip
    changes = sheet("Mudanças", [
        ("Nº do relatório", 10), ("Arquivo", 38), ("Grupo", 8), ("Local ou objeto", 34), ("Mudança", 34), ("Tipo", 15),
        ("Descrição", 60), ("Antes", 36), ("Depois", 36), ("Relevância", 12), ("Confiança", 12),
    ])  # fmt: skip
    for n, item in enumerate(batch.items, 1):
        r = item.result
        base = [n, item.file, item.folder, STATUS_PT[item.status]]
        if r is None:
            failed = item.status == "error"
            reports([*base, "", "", "", "", "Sim" if failed else "", "Relatório não analisado" if failed else "",
                     *[""] * 7, item.error or ""])  # fmt: skip
            continue
        reports([
            *base, SERVICE_PT[r.service], bullets(r.reasons) if r.reasons else "", bullets(r.pending) if r.pending else "",
            r.headline, "Sim" if r.review else "Não", bullets(r.review) if r.review else "",
            bullets(r.attention) if r.attention else "", len(r.groups), r.n_changes, LEVEL_PT.get(r.change_level or "", ""),
            item.n_images, item.n_unpaired, f"{item.finished_at:%d/%m/%Y %H:%M}" if item.finished_at else "", "",
        ], r.service)  # fmt: skip
        comparison, run = store.comparison(item.comparison_id or ""), store.run(item.run_id or "")
        if comparison and run:
            _details(n, item.file, comparison, run, groups, changes)
    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


def _details(n: int, file: str, comparison: Comparison, run: Run, groups, changes) -> None:
    names = {i.id: i.name for i in comparison.images}
    for p in run.pairs:
        a, subject = p.analysis, p.spec.subject
        photos = " → ".join(names.get(i, i) for i in p.spec.images)
        if a is None:
            groups([n, file, p.n, subject, *[""] * 7, photos, "", p.error or "Não analisado."])
            continue
        groups([
            n, file, p.n, subject, SERVICE_PT[a.service], a.service_reason, bullets(a.pending) if a.pending else "",
            a.prompt_answer, bullets(a.answer_points) if a.answer_points else a.summary, len(a.changes),
            LEVEL_PT[a.change_level], photos, bullets(a.limitations) if a.limitations else "", "",
        ], a.service)  # fmt: skip
        for c in a.changes:
            changes([
                n, file, p.n, subject, c.title, KIND_PT[c.kind], c.description, c.before_state, c.after_state,
                GRADE_PT[c.relevance], GRADE_PT[c.confidence],
            ])  # fmt: skip
