"""Persistência: arquivos em data/comparisons/<id>/ e um SQLite com um documento JSON por comparação e por análise."""

from __future__ import annotations

import shutil
import sqlite3
import statistics
import threading
from collections import defaultdict
from contextlib import closing
from pathlib import Path
from typing import Any

from .ingest import caption_groups
from .models import Batch, CallTrace, Comparison, ComparisonDetail, ComparisonSummary, LogLine, Run, RunSummary

LEVELS = ["none", "minor", "moderate", "major"]

SCHEMA = """
CREATE TABLE IF NOT EXISTS comparisons (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, doc TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY, comparison_id TEXT NOT NULL, created_at TEXT NOT NULL, status TEXT NOT NULL, doc TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS runs_by_comparison ON runs (comparison_id, created_at DESC);
CREATE TABLE IF NOT EXISTS batches (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, doc TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS batch_calls (batch_id TEXT NOT NULL, id TEXT NOT NULL, doc TEXT NOT NULL, UNIQUE (batch_id, id));
CREATE TABLE IF NOT EXISTS batch_log (n INTEGER PRIMARY KEY, batch_id TEXT NOT NULL, doc TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS log_by_batch ON batch_log (batch_id, n);
"""


def summarize(run: Run) -> RunSummary:
    """O que a lista mostra de uma análise."""
    done = [p.analysis for p in run.pairs if p.analysis]
    level = max((a.change_level for a in done), key=LEVELS.index, default=None)
    headline = run.synthesis.headline if run.synthesis else done[0].summary if len(done) == 1 else ""
    return RunSummary(
        id=run.id, created_at=run.created_at, status=run.status, mode=run.mode, prompt=run.prompt, main_model=run.main_model,
        n_pairs=len(run.pairs), n_changes=sum(len(a.changes) for a in done), change_level=level, headline=headline,
        cost_brl=run.cost_brl, duration_s=run.duration_s,
    )  # fmt: skip


class Store:
    """Comparações e análises gravadas."""

    def __init__(self, folder: Path):
        self.folder = folder / "comparisons"
        self.folder.mkdir(parents=True, exist_ok=True)
        self.batches_folder = folder / "batches"
        self._file = folder / "comparador.db"
        self._lock = threading.Lock()  # uma escrita por vez
        with closing(self._connect()) as db, db:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript(SCHEMA)
        # com uma conexão sempre aberta, fechar as outras não obriga o SQLite a refazer o arquivo a cada gravação
        self._open = self._connect()

    def _connect(self) -> sqlite3.Connection:
        db = sqlite3.connect(self._file, timeout=15)
        db.execute("PRAGMA synchronous=NORMAL")  # no modo WAL, não corrompe; só a última gravação se perde se faltar energia
        return db

    def _write(self, sql: str, *args: Any) -> None:
        with self._lock, closing(self._connect()) as db, db:
            db.execute(sql, args)

    def _docs(self, sql: str, *args: Any) -> list[str]:
        with closing(self._connect()) as db:
            return [r[0] for r in db.execute(sql, args)]

    # ------------------------------------------------------------------ comparações
    def path(self, comparison_id: str) -> Path:
        return self.folder / comparison_id

    def add(self, c: Comparison) -> None:
        self._write("INSERT INTO comparisons VALUES (?, ?, ?)", c.id, c.created_at.isoformat(), c.model_dump_json())

    def comparison(self, comparison_id: str) -> Comparison | None:
        docs = self._docs("SELECT doc FROM comparisons WHERE id = ?", comparison_id)
        return Comparison.model_validate_json(docs[0]) if docs else None

    def detail(self, comparison_id: str) -> ComparisonDetail | None:
        c = self.comparison(comparison_id)
        if c is None:
            return None
        groups = [[c.images[k].id for k in g] for g in caption_groups(c.images)[0]]
        return ComparisonDetail(**c.model_dump(), runs=[summarize(r) for r in self.runs(comparison_id)], caption_groups=groups)

    def summaries(self) -> list[ComparisonSummary]:
        """As comparações avulsas; as de um backtest aparecem nele."""
        by_comparison: dict[str, list[Run]] = defaultdict(list)
        for run in self.runs():
            by_comparison[run.comparison_id].append(run)
        out = []
        for doc in self._docs("SELECT doc FROM comparisons ORDER BY created_at DESC"):
            c = Comparison.model_validate_json(doc)
            if c.batch_id:
                continue
            runs = by_comparison[c.id]
            first = runs[0].pairs[0].spec if runs and runs[0].pairs else None
            files = {i.id: i.file for i in c.images}
            thumbs = [files[i] for i in first.images] if first else [i.file for i in c.images[:2]]
            out.append(
                ComparisonSummary(
                    id=c.id,
                    title=c.title,
                    created_at=c.created_at,
                    n_images=len(c.images),
                    has_pdf=bool(c.pdfs),
                    thumbs=thumbs,
                    n_runs=len(runs),
                    last=summarize(runs[0]) if runs else None,
                )  # fmt: skip
            )
        return out

    def delete(self, comparison_id: str) -> None:
        """Apaga a comparação, as análises e os arquivos dela."""
        self._write("DELETE FROM runs WHERE comparison_id = ?", comparison_id)
        self._write("DELETE FROM comparisons WHERE id = ?", comparison_id)
        shutil.rmtree(self.path(comparison_id), ignore_errors=True)

    # ------------------------------------------------------------------ backtests
    def save_batch(self, b: Batch) -> None:
        self._write(
            "INSERT INTO batches VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET doc = excluded.doc",
            b.id, b.created_at.isoformat(), b.model_dump_json(),
        )  # fmt: skip

    def batch(self, batch_id: str) -> Batch | None:
        docs = self._docs("SELECT doc FROM batches WHERE id = ?", batch_id)
        return Batch.model_validate_json(docs[0]) if docs else None

    def has_batch(self, batch_id: str) -> bool:
        """Como `batch`, sem ler o documento, que pode ser grande."""
        return bool(self._docs("SELECT 1 FROM batches WHERE id = ?", batch_id))

    def batches(self) -> list[Batch]:
        """Do mais novo para o mais antigo."""
        return [Batch.model_validate_json(d) for d in self._docs("SELECT doc FROM batches ORDER BY created_at DESC")]

    def delete_batch(self, batch_id: str) -> None:
        """Apaga só a rodada, o acompanhamento e os PDFs ainda não lidos; as comparações são apagadas por `delete`."""
        for table in ("batch_calls", "batch_log"):
            self._write(f"DELETE FROM {table} WHERE batch_id = ?", batch_id)
        self._write("DELETE FROM batches WHERE id = ?", batch_id)
        shutil.rmtree(self.batches_folder / batch_id, ignore_errors=True)

    def rounds(self, group: str) -> list[Batch]:
        """As rodadas de um backtest, da primeira à última."""
        return sorted((b for b in self.batches() if b.root == group), key=lambda b: b.round)

    def save_call(self, batch_id: str, call: CallTrace) -> None:
        self._write(
            "INSERT INTO batch_calls VALUES (?, ?, ?) ON CONFLICT (batch_id, id) DO UPDATE SET doc = excluded.doc",
            batch_id, call.id, call.model_dump_json(),
        )  # fmt: skip

    def calls(self, batch_id: str) -> list[CallTrace]:
        """As chamadas da rodada, na ordem em que entraram na fila."""
        docs = self._docs("SELECT doc FROM batch_calls WHERE batch_id = ? ORDER BY rowid", batch_id)
        return [CallTrace.model_validate_json(d) for d in docs]

    def add_log(self, batch_id: str, line: LogLine) -> None:
        self._write("INSERT INTO batch_log (batch_id, doc) VALUES (?, ?)", batch_id, line.model_dump_json())

    def log(self, batch_id: str, limit: int) -> list[LogLine]:
        """As últimas linhas do log, da mais antiga para a mais nova."""
        docs = self._docs("SELECT doc FROM batch_log WHERE batch_id = ? ORDER BY n DESC LIMIT ?", batch_id, limit)
        return [LogLine.model_validate_json(d) for d in reversed(docs)]

    # ------------------------------------------------------------------ análises
    def delete_run(self, run_id: str) -> None:
        self._write("DELETE FROM runs WHERE id = ?", run_id)

    def save_run(self, run: Run) -> None:
        self._write(
            "INSERT INTO runs VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET status = excluded.status, doc = excluded.doc",
            run.id, run.comparison_id, run.created_at.isoformat(), run.status, run.model_dump_json(),
        )  # fmt: skip

    def run(self, run_id: str) -> Run | None:
        docs = self._docs("SELECT doc FROM runs WHERE id = ?", run_id)
        return Run.model_validate_json(docs[0]) if docs else None

    def runs(self, comparison_id: str | None = None) -> list[Run]:
        """Da mais nova para a mais antiga."""
        where, args = ("WHERE comparison_id = ?", (comparison_id,)) if comparison_id else ("", ())
        return [Run.model_validate_json(d) for d in self._docs(f"SELECT doc FROM runs {where} ORDER BY created_at DESC", *args)]

    def close_interrupted(self) -> int:
        """Análises que ficaram "em andamento" porque o servidor parou viram erro; devolve quantas."""
        stale = [Run.model_validate_json(d) for d in self._docs("SELECT doc FROM runs WHERE status = 'running'")]
        for run in stale:
            run.status, run.error = "error", "O servidor parou durante esta análise. Analise de novo."
            self.save_run(run)
        return len(stale)

    def metrics(self) -> dict[str, Any]:
        """Volume, custo e tempo de tudo o que está gravado (o modo simulado não entra em custo nem em tempo)."""
        runs = self.runs()
        real = [r for r in runs if r.mode == "api"]
        days: dict[str, dict] = defaultdict(lambda: {"n": 0, "cost_brl": 0.0})
        for r in runs:
            d = days[r.created_at.date().isoformat()]
            d["n"] += 1
            d["cost_brl"] += r.cost_brl
        tasks: dict[tuple[str, str], list] = defaultdict(list)
        for r in real:
            for c in r.calls:
                tasks[(c.task, c.model)].append(c)
        rows = []
        for (task, model), calls in sorted(tasks.items()):
            paid = [c for c in calls if not c.from_cache]
            times = sorted(c.duration_s for c in paid)
            rows.append(
                {
                    "task": task,
                    "model": model,
                    "calls": len(calls),
                    "from_cache": len(calls) - len(paid),
                    "input_tokens": sum(c.input_tokens + c.cache_read_tokens + c.cache_write_tokens for c in paid),
                    "output_tokens": sum(c.output_tokens for c in paid),
                    "cost_usd": round(sum(c.cost_usd for c in paid), 5),
                    "priced": all(c.priced for c in calls),
                    "p50_s": round(statistics.median(times), 1) if times else None,
                    "max_s": times[-1] if times else None,
                }
            )
        analyses = [p.analysis for r in runs for p in r.pairs if p.analysis]
        finished = [r.duration_s for r in real if r.status == "done"]
        titles = {c.id: c.title for c in map(Comparison.model_validate_json, self._docs("SELECT doc FROM comparisons"))}
        return {
            "comparisons": len(titles),
            "runs": len(runs),
            "failed_runs": sum(r.status == "error" for r in runs),
            "pairs": len(analyses),
            "changes": sum(len(a.changes) for a in analyses),
            "levels": {k: sum(a.change_level == k for a in analyses) for k in LEVELS},
            "cost_usd": round(sum(r.cost_usd for r in real), 5),
            "cost_brl": round(sum(r.cost_brl for r in real), 4),
            "median_run_s": round(statistics.median(finished), 1) if finished else None,
            "by_day": [{"day": k, "n": v["n"], "cost_brl": round(v["cost_brl"], 4)} for k, v in sorted(days.items())],
            "tasks": rows,
            "recent": [
                {
                    **summarize(r).model_dump(mode="json"),
                    "comparison_id": r.comparison_id,
                    "title": titles.get(r.comparison_id, ""),
                }
                for r in runs[:50]
            ],
        }
