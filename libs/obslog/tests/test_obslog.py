"""obslog sozinho, sem nada do Atest.AI."""

import json
import logging
import threading

import obslog


class Lines(logging.Handler):
    def __init__(self, formatter: logging.Formatter):
        super().__init__(logging.DEBUG)
        self.setFormatter(formatter)
        self.out: list[str] = []

    def emit(self, record):
        self.out.append(self.format(record))


def test_context_travels_into_json_and_console(tmp_path):
    log = obslog.EventLogger("demo_app")
    path = obslog.configure(["demo_app"], json_path=tmp_path / "x.jsonl")
    console = Lines(obslog.ConsoleFormatter(subject="req", humanize=lambda n, f: f"{n} em {f.get('_step')}"))
    log.logger.addHandler(console)
    with obslog.bind(req="R1", ignored=None), log.timed("step", "load", durations := {}):
        log.event("hello", n=1)
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
    assert [r["event"] for r in rows] == ["step_start", "hello", "step_end"]
    assert rows[1]["req"] == "R1" and rows[1]["step"] == "load" and rows[1]["n"] == 1 and "ignored" not in rows[1]
    assert "load" in durations and console.out[1].endswith("[R1] hello em load")
    assert obslog.fields() == {}


def test_waiting_beats_until_the_block_ends():
    log = obslog.EventLogger("demo_wait")
    seen = Lines(logging.Formatter("%(message)s"))
    log.logger.addHandler(seen)
    log.logger.setLevel(logging.INFO)
    done = threading.Event()
    with log.waiting("job", 0.02, stalled_after=2):
        done.wait(0.12)
    n = len(seen.out)
    done.wait(0.06)
    assert seen.out[0] == "job_request" and seen.out.count("job_waiting") >= 2 and len(seen.out) == n
