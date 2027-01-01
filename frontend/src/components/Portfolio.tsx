'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Lines } from './Charts';
import { Worst } from './Risk';
import { api, day, DEMO, money, signed, type Book, type BookTest } from '@/lib/api';

const SAMPLE = DEMO || process.env.NEXT_PUBLIC_SAMPLE === '1';
const FIRST = SAMPLE
  ? 'AAPL AMD BAC BBY CVX GE HD JNJ JPM KO LLY MRK MSFT PEP PFE PG RRC UNH WMT XOM'
  : 'RELIANCE.NS TCS.NS HDFCBANK.NS INFY.NS ITC.NS LT.NS SBIN.NS SUNPHARMA.NS BHARTIARTL.NS MARUTI.NS';

/** One stock per line, with the shares already owned after the name. */
function parse(text: string) {
  const holdings: Record<string, number> = {};
  const tickers: string[] = [];
  for (const line of text.split(/[\n,]+/)) {
    const [name, shares] = line.trim().toUpperCase().split(/\s+/);
    if (!name) continue;
    tickers.push(name);
    if (Number(shares) > 0) holdings[name] = Number(shares);
  }
  return { tickers, holdings };
}

export function Portfolio() {
  const [book, setBook] = useState<Book>();
  const [test, setTest] = useState<BookTest>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  const build = (text: string, equity: number) => {
    setBusy(true);
    setError('');
    api
      .portfolio({ ...parse(text), equity })
      .then(setBook, (e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };
  useEffect(() => {
    build(FIRST.replaceAll(' ', '\n'), 1_000_000);
    api.portfolioTest().then(setTest, () => undefined);
  }, []);

  const top = Math.max(...(book?.holdings.flatMap((h) => [h.weight_pct, h.cvar_share_pct]) ?? [1]));

  return (
    <>
      <header className="wide masthead">
        <Link href="/" className="brand">
          Aegis
        </Link>
        <p>
          {DEMO
            ? 'A recorded portfolio of US stocks. Run Aegis on your computer to use your own.'
            : 'Many stocks, one limit on how much a bad day may cost.'}
        </p>
        <Link href="/desk">Single stock</Link>
      </header>

      <section className="stage hold book" aria-busy={busy}>
        <div className="wide">
          {error ? (
            <p role="alert">{error}</p>
          ) : !book ? (
            <p role="status">Measuring the risk of every mix. This takes a few seconds.</p>
          ) : (
            <>
              <h1>
                {book.invested_pct.toFixed(0)}% invested, {(100 - book.invested_pct).toFixed(0)}% in
                cash
              </h1>
              <p>
                On the worst one day in forty, this account would lose about{' '}
                <b>{book.cvar_pct.toFixed(1)}%</b>, or {money(Math.round(book.cvar_amount))}.
                {book.invested_pct < 99 &&
                  ' The cash is there because being fully invested would risk more than the limit.'}
              </p>
              <p className="soft">
                Prices of {day(book.as_of)}, account of {money(book.equity)}
              </p>
            </>
          )}
        </div>
      </section>

      <main className="wrap desk">
        {!DEMO && (
          <section>
            <h2>Your stocks</h2>
            <form
              className="stocks"
              onSubmit={(e) => {
                e.preventDefault();
                const form = new FormData(e.currentTarget);
                build(String(form.get('stocks')), Number(form.get('equity')));
              }}
            >
              <label>
                One per line. Add the shares you own after the name, such as TCS.NS 40
                <textarea
                  name="stocks"
                  rows={8}
                  spellCheck={false}
                  defaultValue={FIRST.replaceAll(' ', '\n')}
                />
              </label>
              <label>
                Account size, cash included
                <input name="equity" type="number" min="1" step="any" defaultValue={1000000} />
              </label>
              <button className="button" disabled={busy}>
                {busy ? 'Working…' : 'Build the portfolio'}
              </button>
            </form>
          </section>
        )}

        {book && (
          <>
            <section>
              <h2>Where the risk sits</h2>
              <div className="scroll">
                <table className="holdings">
                  <thead>
                    <tr>
                      <th>Stock</th>
                      <th>Shares</th>
                      <th>Share of the account</th>
                      <th>Share of the risk</th>
                    </tr>
                  </thead>
                  <tbody>
                    {book.holdings.map((h) => (
                      <tr key={h.ticker}>
                        <td>{h.ticker}</td>
                        <td>{money(h.shares)}</td>
                        {[h.weight_pct, h.cvar_share_pct].map((n, i) => (
                          <td key={i}>
                            <span className="share">
                              <i style={{ width: `${(Math.max(0, n) / top) * 100}%` }} />
                            </span>
                            <span className="pct">{n.toFixed(1)}%</span>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="why">
              <div>
                <h2>Limits</h2>
                <table>
                  <thead>
                    <tr>
                      <th>Limit</th>
                      <th>Now</th>
                      <th>Most allowed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {book.checks_after.map((c) => (
                      <tr key={c.name}>
                        <td>{c.name}</td>
                        <td className={c.ok ? '' : 'lose'}>{c.value_pct.toFixed(1)}%</td>
                        <td>{c.limit_pct.toFixed(0)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div>
                <h2>Orders</h2>
                {book.orders.length ? (
                  <>
                    <p>
                      {book.orders.length} orders move {book.turnover_pct.toFixed(0)}% of the
                      account and cost about {money(Math.round(book.cost))}.
                    </p>
                    <ul className="orders">
                      {book.orders.map((o) => (
                        <li key={o.ticker}>
                          {o.side === 'buy' ? 'Buy' : 'Sell'} {money(o.shares)} {o.ticker}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p>Nothing to trade. Every holding is close enough to its target.</p>
                )}
              </div>
            </section>

            <section>
              <h2>These holdings in past crashes</h2>
              <Worst worst={book.worst} crises={book.crises} />
            </section>
          </>
        )}

        {test && (
          <section>
            <h2>The same rules over 22 years</h2>
            <p className="lead">
              Equal amounts of the same 20 US stocks made more, {signed(test.metrics.equal.cagr)} a
              year against {signed(test.metrics.aegis.cagr)}. They also fell{' '}
              {Math.abs(test.metrics.equal.max_drawdown).toFixed(0)}% at worst, against{' '}
              {Math.abs(test.metrics.aegis.max_drawdown).toFixed(0)}% for Aegis.
            </p>
            <Lines
              dates={test.curve.map((p) => p.date)}
              unit="times"
              log
              height={340}
              series={[
                {
                  name: 'Equal amounts',
                  color: '#0b1230',
                  values: test.curve.map((p) => p.equal),
                  dash: true,
                },
                { name: 'Aegis', color: '#1d3fd8', values: test.curve.map((p) => p.aegis) },
              ]}
            />
            <p className="soft note">
              The limit was 2% on the worst one day in forty. Those days lost{' '}
              {test.metrics.aegis.worst_days_pct.toFixed(2)}% on average. After costs of 0.15% each
              way. All 20 companies were still large in 2022, which flatters both lines.
            </p>
          </section>
        )}
        <p className="soft fine">
          Research and education only. Aegis does not know your circumstances and this is not
          investment advice.
        </p>
      </main>
    </>
  );
}
