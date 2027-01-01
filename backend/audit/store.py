"""A record of every decision: the question, the exact prices, the settings, the versions and the answer.

Records are chained. Each one holds a fingerprint of itself and of the record before it, so editing an old one
breaks every fingerprint after it. This shows tampering. It does not prevent it: someone who can write to the file
could rebuild the whole chain, so keep a copy of the latest fingerprint elsewhere if that matters.
"""

import hashlib
import io
import json
import sqlite3
import threading
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pandas as pd

SCHEMA = """
create table if not exists snapshots (hash text primary key, body blob not null);
create table if not exists decisions (
  id text primary key, made_at text not null, kind text not null, ask text not null, inputs text not null,
  settings text not null, versions text not null, result text not null, previous text not null
);
"""
FIELDS = ("made_at", "kind", "ask", "inputs", "settings", "versions", "result", "previous")


def canonical(value) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), default=str)


def pack(frame: pd.DataFrame) -> bytes:
    """Every bit of every price, so a replay starts from the same numbers and not from rounded ones."""
    body = io.BytesIO()
    days = frame.index.to_numpy("datetime64[D]").astype("int64")
    np.savez_compressed(
        body, days=days, names=np.array(list(frame.columns), str), values=frame.to_numpy("float64")
    )
    return body.getvalue()


def unpack(body: bytes) -> pd.DataFrame:
    with np.load(io.BytesIO(body), allow_pickle=False) as f:
        index = pd.DatetimeIndex(f["days"].astype("datetime64[D]"), name="Date")
        return pd.DataFrame(f["values"], index=index, columns=[str(n) for n in f["names"]])


def fingerprint(frame: pd.DataFrame) -> str:
    h = hashlib.sha256(canonical(list(frame.columns)).encode())
    h.update(frame.index.to_numpy("datetime64[D]").astype("int64").tobytes())
    h.update(frame.to_numpy("float64").tobytes())
    return h.hexdigest()


def differences(a, b, path: str = "") -> list[dict]:
    if isinstance(a, dict) and isinstance(b, dict):
        return [
            d for k in sorted({*a, *b}) for d in differences(a.get(k), b.get(k), f"{path}.{k}" if path else k)
        ]
    if isinstance(a, list) and isinstance(b, list) and len(a) == len(b):
        return [
            d for i, (x, y) in enumerate(zip(a, b, strict=True)) for d in differences(x, y, f"{path}.{i}")
        ]
    return [] if a == b else [{"field": path, "saved": a, "now": b}]


class Store:
    def __init__(self, path: str | Path):
        self.path = str(path)
        if self.path != ":memory:":
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        self.lock = threading.Lock()
        self.db = sqlite3.connect(self.path, check_same_thread=False, isolation_level=None, timeout=30)
        self.db.executescript(SCHEMA)

    def save(
        self, kind: str, ask: dict, prices: pd.DataFrame, extra: dict, settings, versions, result
    ) -> str:
        """Returns the id of the new record, which is also its fingerprint."""
        snapshot = fingerprint(prices)
        with self.lock:
            self.db.execute("begin immediate")  # one writer at a time, across processes too
            try:
                last = self.db.execute("select id from decisions order by rowid desc limit 1").fetchone()
                row = {
                    "made_at": datetime.now(UTC).isoformat(),
                    "kind": kind,
                    "ask": canonical(ask),
                    "inputs": canonical({"prices": snapshot, **extra}),
                    "settings": canonical(settings),
                    "versions": canonical(versions),
                    "result": canonical(result),
                    "previous": last[0] if last else "",
                }
                key = self.key(row)
                self.db.execute("insert or ignore into snapshots values (?, ?)", (snapshot, pack(prices)))
                self.db.execute(
                    f"insert into decisions (id, {', '.join(FIELDS)}) values ({', '.join('?' * (len(FIELDS) + 1))})",
                    (key, *(row[f] for f in FIELDS)),
                )
                self.db.execute("commit")
            except BaseException:
                self.db.execute("rollback")
                raise
        return key

    @staticmethod
    def key(row: dict) -> str:
        return hashlib.sha256(canonical([row[f] for f in FIELDS]).encode()).hexdigest()[:32]

    def _rows(self, query: str, args=()) -> list[tuple]:
        with self.lock:
            return self.db.execute(query, args).fetchall()

    def get(self, key: str) -> dict | None:
        rows = self._rows(f"select id, {', '.join(FIELDS)} from decisions where id = ?", (key,))
        if not rows:
            return None
        row = dict(zip(("id", *FIELDS), rows[0], strict=True))
        return {**row, **{f: json.loads(row[f]) for f in ("ask", "inputs", "settings", "versions", "result")}}

    def prices(self, snapshot: str) -> pd.DataFrame:
        frame = unpack(self._rows("select body from snapshots where hash = ?", (snapshot,))[0][0])
        if fingerprint(frame) != snapshot:
            raise ValueError("The saved prices do not match their fingerprint.")
        return frame

    def latest(self, limit: int = 50) -> list[dict]:
        rows = self._rows(
            "select id, made_at, kind, ask from decisions order by rowid desc limit ?", (limit,)
        )
        return [{"id": i, "made_at": t, "kind": k, "ask": json.loads(a)} for i, t, k, a in rows]

    def check(self) -> dict:
        """Recompute every fingerprint in order."""
        previous, count = "", 0
        for key, *values in self._rows(f"select id, {', '.join(FIELDS)} from decisions order by rowid"):
            row = dict(zip(FIELDS, values, strict=True))
            count += 1
            if row["previous"] != previous or self.key(row) != key:
                return {"ok": False, "records": count, "broken_at": key}
            previous = key
        return {"ok": True, "records": count, "broken_at": None}
