"""Any past decision can be rebuilt from what was saved, and a changed record is found."""

import sqlite3

import main
import pytest
from audit.store import Store
from fastapi.testclient import TestClient


@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "store", Store(tmp_path / "aegis.db"))
    return TestClient(main.app)


@pytest.fixture
def saved(client):
    return client.post("/decision", json={"ticker": "^NSEI", "as_of": "2023-04-24"}).json()


def test_every_decision_is_saved_with_what_produced_it(client, saved):
    record = client.get(f"/decisions/{saved['id']}").json()
    assert record["result"]["decision"] == saved["decision"]
    assert record["ask"]["as_of"] == "2023-04-24"
    assert record["versions"]["xgboost"] and record["settings"]["policy"]["enter"]
    assert client.get("/decisions").json()["rows"][0]["id"] == saved["id"]


def test_a_decision_is_rebuilt_exactly_from_the_saved_prices(client, saved, monkeypatch):
    async def offline(*_):
        raise AssertionError("a replay must not ask the price source")

    monkeypatch.setattr(main.fetcher, "fetch", offline)
    replay = client.post(f"/decisions/{saved['id']}/replay").json()
    assert replay["same"] is True and replay["differences"] == []


def test_a_replay_reports_what_changed(client, saved, monkeypatch):
    monkeypatch.setitem(main.panel.WEIGHTS, "technical", 0.9)
    replay = client.post(f"/decisions/{saved['id']}/replay").json()
    assert replay["same"] is False
    assert any(d["field"].startswith("decision.") for d in replay["differences"])
    assert "settings" in replay["changed_since"]


def test_the_same_prices_are_stored_once(client, saved):
    client.post("/decision", json={"ticker": "^NSEI", "as_of": "2023-04-24", "equity": 5})
    with sqlite3.connect(main.store.path) as db:
        assert db.execute("select count(*) from decisions").fetchone()[0] == 2
        assert db.execute("select count(*) from snapshots").fetchone()[0] == 1


def test_an_edited_record_breaks_the_chain(client, saved):
    client.post("/decision", json={"ticker": "^NSEI", "as_of": "2023-04-25"})
    assert client.get("/decisions/check").json() == {"ok": True, "records": 2, "broken_at": None}
    with sqlite3.connect(main.store.path) as db:
        db.execute("update decisions set result = replace(result, 'BUY', 'SELL') where rowid = 1")
    out = client.get("/decisions/check").json()
    assert out["ok"] is False and out["broken_at"] == saved["id"]


def test_an_unknown_record_is_a_404(client):
    assert client.get("/decisions/nope").status_code == 404


def test_portfolio_decisions_are_saved_too(client):
    ask = {"tickers": ["AAPL", "JPM", "KO", "PG", "XOM", "WMT", "JNJ", "HD"], "equity": 1_000_000}
    book = client.post("/portfolio", json=ask).json()
    assert client.post(f"/decisions/{book['id']}/replay").json()["same"] is True
