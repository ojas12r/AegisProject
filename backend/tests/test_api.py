import main
import pytest
from fastapi.testclient import TestClient

client = TestClient(main.app, raise_server_exceptions=False)


def test_decision_shape_and_freshness():
    body = client.post("/decision", json={"ticker": "^NSEI"}).json()
    assert body["as_of"] == "2023-07-27"
    assert {v["name"] for v in body["decision"]["voices"]} == {
        "technical",
        "xgboost",
        "lstm",
        "sentiment",
        "volatility",
    }
    assert body["predictions"]["xgboost"]["drivers"]
    assert next(v for v in body["decision"]["voices"] if v["name"] == "sentiment")[
        "abstained"
    ]  # no news in recorded data


def test_a_past_day_is_weighed_without_seeing_what_came_next(monkeypatch):
    from data import data_fetcher

    ask = {"ticker": "^NSEI", "as_of": "2020-03-22"}  # a Sunday, so the last session is Friday
    body = client.post("/decision", json=ask).json()
    assert body["as_of"] == "2020-03-20"

    # Delete every later price from the file. If any of them had leaked in, the answer would change.
    history = data_fetcher.sample_prices().loc[:"2020-03-20"]
    monkeypatch.setattr(data_fetcher, "sample_prices", lambda: history)
    monkeypatch.setattr(main, "fetcher", data_fetcher.DataFetcher("sample"))
    monkeypatch.setattr(main, "engine", main.MLEngine())
    alone = client.post("/decision", json={"ticker": "^NSEI"}).json()
    assert alone == body


def test_a_day_that_has_not_happened_is_refused():
    r = client.post("/decision", json={"ticker": "^NSEI", "as_of": "2999-01-01"})
    assert r.status_code == 400 and "not happened" in r.json()["detail"]


@pytest.mark.parametrize("path,json", [("/decision", {"ticker": "A B"}), ("/backtest", {"ticker": "../x"})])
def test_bad_ticker_is_a_clear_400(path, json):
    r = client.post(path, json=json)
    assert r.status_code == 400 and "ticker" in r.json()["detail"]


def test_validation_and_endpoints():
    assert client.post("/backtest", json={"period": "99y"}).status_code == 422
    assert client.post("/backtest", json={"initial_capital": -5}).status_code == 422
    assert client.post("/backtest", json={"ticker": "^NSEI", "period": "1y"}).json()["total_trades"] > 0
    assert len(client.get("/market-data/^NSEI?period=6mo").json()["data"]) > 100
    assert client.get("/scan?tickers=^NSEI,AAPL").json()["rows"][1]["error"]


def test_errors_do_not_leak(monkeypatch):
    async def boom(*_):
        raise RuntimeError("password=hunter2")

    monkeypatch.setattr(main, "load", boom)
    r = client.post("/backtest", json={})
    assert r.status_code == 500 and "hunter2" not in r.text


def test_rate_limit(monkeypatch):
    monkeypatch.setattr(main, "LIMIT", 2)
    main.hits.clear()
    codes = [client.get("/market-data/^NSEI?period=6mo").status_code for _ in range(3)]
    main.hits.clear()
    assert codes == [200, 200, 429]
