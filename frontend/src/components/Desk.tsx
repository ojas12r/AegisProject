'use client';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Balance } from './Balance';
import { Lines, PriceChart } from './Charts';
import { RiskModels, Worst } from './Risk';
import { Timeline, usePlay } from './Timeline';
import {
  api,
  day,
  DEMO,
  money,
  NAMES,
  PERIOD_DAYS,
  signed,
  STRETCHES,
  VERDICT,
  type Backtest,
  type Bar,
  type Call,
  type Decision,
  type Period,
  type RiskCheck,
  type ScanRow,
  type Stretch,
  type Tested,
  type WalkForward,
} from '@/lib/api';
import { rule, size } from '@/lib/size';
import { decide, lean, record } from '@/lib/words';

type Load<T> = { data?: T; error?: string; busy?: boolean };

const TABS = [
  ['why', 'Why'],
  ['proof', 'Proof'],
  ['risk', 'Risk'],
  ['backtest', 'Backtest'],
  ['trade', 'Trade plan'],
] as const;

// The bundled sample data holds only this index.
const SAMPLE = DEMO || process.env.NEXT_PUBLIC_SAMPLE === '1';
const FIRST = SAMPLE ? '^NSEI' : 'RELIANCE.NS';
const WATCH = ['RELIANCE.NS', 'TCS.NS', 'HDFCBANK.NS', 'INFY.NS', 'AAPL', 'NVDA'];

function useLoad<T>(): [Load<T>, (job: () => Promise<T>) => void] {
  const [state, set] = useState<Load<T>>({});
  const turn = useRef(0);

  const run = useCallback((job: () => Promise<T>) => {
    const mine = ++turn.current; // a slow answer for the previous ticker must never overwrite the current one
    set({ busy: true });
    job().then(
      (data) => mine === turn.current && set({ data }),
      (e: Error) => mine === turn.current && set({ error: e.message }),
    );
  }, []);

  return [state, run];
}

/** The last `period` of prices before and including `end`. */
function upTo(bars: Bar[], end: string, period: Period) {
  const first = new Date(Date.parse(end) - PERIOD_DAYS[period] * 864e5).toISOString().slice(0, 10);
  return bars.filter((b) => b.Date >= first && b.Date <= end);
}

export function Desk() {
  const [ticker, setTicker] = useState(FIRST);
  const [asOf, setAsOf] = useState(''); // empty means today
  const [stretch, setStretch] = useState<Stretch>('recent');
  const [at, setAt] = useState(-1); // which recorded day the demo shows, -1 for the last

  const [period, setPeriod] = useState<Period>('1y');
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('why');
  const [voice, setVoice] = useState('technical');
  const [equity, setEquity] = useState(100000);
  const [moved, setMoved] = useState<Record<string, number>>({}); // votes the visitor dragged

  const [verdict, runVerdict] = useLoad<Decision>();
  const [days, runDays] = useLoad<Decision[]>();
  const [bars, runBars] = useLoad<Bar[]>();
  const [proof, runProof] = useLoad<WalkForward>();
  const [danger, runDanger] = useLoad<RiskCheck>();
  const [bt, runBt] = useLoad<Backtest>();
  const [scan, runScan] = useLoad<ScanRow[]>();

  const judge = useCallback(() => {
    if (DEMO) runDays(() => api.days(stretch));
    else runVerdict(() => api.decision(ticker, asOf));
  }, [ticker, asOf, stretch, runVerdict, runDays]);

  // The demo has all its prices in one file and cuts them to the day on screen.
  const loadPeriod = DEMO ? '5y' : period;
  useEffect(judge, [judge]);
  useEffect(
    () => runBars(() => api.bars(ticker, loadPeriod, asOf)),
    [ticker, loadPeriod, asOf, runBars],
  );
  useEffect(() => {
    if (tab === 'proof') runProof(() => api.walkForward(ticker));
  }, [tab, ticker, runProof]);
  useEffect(() => {
    if (tab === 'risk') runDanger(() => api.risk(ticker));
  }, [tab, ticker, runDanger]);
  useEffect(() => {
    if (tab === 'backtest') runBt(() => api.backtest(ticker, period));
  }, [tab, ticker, period, runBt]);

  const count = days.data?.length ?? 0;
  const index = at < 0 ? count - 1 : at;
  const seek = useCallback((i: number) => {
    setAt(i);
    setMoved({});
  }, []);
  const play = usePlay(count, index, seek);
  const points = useMemo(
    () =>
      days.data?.map((x) => ({ date: x.as_of, price: x.price, call: x.decision.decision })) ?? [],
    [days.data],
  );

  const d = DEMO ? days.data?.[index] : verdict.data;
  const { error, busy } = DEMO ? days : verdict;
  useEffect(() => setMoved({}), [verdict.data]);

  const votes = (d?.decision.voices ?? [])
    .filter((v) => !v.abstained)
    .map((v) => ({ name: v.name, stance: moved[v.name] ?? v.stance, weight: v.effective_weight }));
  const changed = Object.keys(moved);
  const trial = changed.length
    ? decide(votes, d?.decision.regime === 'EXTREME_VOLATILITY')
    : undefined;
  const call = trial?.call ?? d?.decision.decision ?? 'HOLD';
  const balance = trial?.balance ?? d?.decision.balance ?? 0;
  const score = trial
    ? Math.min(10, Math.max(1, 5.5 + 4.5 * balance)).toFixed(1)
    : d?.decision.score;

  /** The nearest recorded day with a trade to size, looking back first. */
  const toTrade = () => {
    const all = days.data ?? [];
    const trades = all.flatMap((x, i) => (x.risk_plan.tradeable ? [i] : []));
    const to = trades.filter((i) => i < index).pop() ?? trades[0];
    if (to === undefined) return;
    play.stop();
    seek(to);
  };
  const tally = useMemo(() => (points.length ? record(points) : ''), [points]);
  const end = DEMO ? d?.as_of : undefined;
  const shown = useMemo(
    () => (bars.data && end ? upTo(bars.data, end, period) : bars.data),
    [bars.data, end, period],
  );

  return (
    <>
      <header className="wide masthead">
        <Link href="/" className="brand">
          Aegis
        </Link>
        {DEMO ? (
          <p>
            Recorded days of the Nifty 50. Press play, drag the line to a day, or drag a vote to
            change it.
          </p>
        ) : (
          <form
            className="ask"
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              const next = String(form.get('ticker')).trim().toUpperCase();
              if (next) setTicker(next);
              setAsOf(String(form.get('day') ?? ''));
            }}
          >
            <label>
              Ticker
              <input
                key={ticker}
                name="ticker"
                defaultValue={ticker}
                maxLength={15}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <label>
              Day, empty for today
              <input
                name="day"
                type="date"
                defaultValue={asOf}
                max={new Date().toISOString().slice(0, 10)}
              />
            </label>
            <button className="button">Weigh it</button>
          </form>
        )}
        <Link href="/portfolio">Portfolio</Link>
      </header>

      <section className={`stage ${d && !error ? call.toLowerCase() : 'hold'}`} aria-busy={busy}>
        {error ? (
          <div className="wide">
            <Failed text={error} retry={judge} />
          </div>
        ) : !d ? (
          <div className="wide">
            <Waiting
              text={
                DEMO
                  ? 'Opening the recording.'
                  : `Five voices are looking at ${ticker}. The first run trains two models, so give it a few seconds.`
              }
            />
          </div>
        ) : (
          <>
            <div className="wide say">
              <h1 className="word">{VERDICT[call]}</h1>
              <div>
                <p className="date">
                  {d.ticker === '^NSEI' ? 'Nifty 50' : d.ticker}, {day(d.as_of)}
                </p>
                <p>
                  {money(d.price)}, {signed(d.change_pct, 2)} on the day. Score <b>{score}</b> out
                  of 10.
                </p>
                <p>
                  {trial ? (
                    <>
                      {lean(trial.balance, trial.call, trial.vetoed)} You moved{' '}
                      {changed.map((n) => NAMES[n]).join(' and ')}.{' '}
                      <button className="plain" onClick={() => setMoved({})}>
                        Put it back
                      </button>
                    </>
                  ) : (
                    summary(d)
                  )}
                </p>
              </div>
            </div>
            <Balance
              votes={votes}
              onMove={(name, stance) => {
                play.stop();
                setMoved((m) => ({ ...m, [name]: stance }));
              }}
              onPick={(name) => {
                setTab('why');
                setVoice(name);
                document.getElementById('detail')?.scrollIntoView({ behavior: 'smooth' });
              }}
            />
          </>
        )}
      </section>
      {DEMO && !!count && (
        <div className="dock">
          <div className="wide">
            <Timeline
              points={points}
              at={index}
              playing={play.playing}
              onToggle={play.toggle}
              onSeek={(i) => {
                play.stop();
                seek(i);
              }}
            />
            <div className="under">
              <div className="pick" role="group" aria-label="Which days to replay">
                {(Object.keys(STRETCHES) as Stretch[]).map((s) => (
                  <button
                    key={s}
                    aria-pressed={s === stretch}
                    onClick={() => {
                      play.stop();
                      setStretch(s);
                      seek(s === 'covid' ? 0 : -1);
                    }}
                  >
                    {STRETCHES[s]}
                  </button>
                ))}
              </div>
              <p>{tally}</p>
            </div>
          </div>
        </div>
      )}

      <main className="wrap desk">
        <section>
          <div className="head">
            <h2>Price{end && ` up to ${day(end)}`}</h2>
            <div className="seg" role="group" aria-label="Period">
              {(['6mo', '1y', '2y', '5y'] as Period[]).map((p) => (
                <button key={p} aria-pressed={p === period} onClick={() => setPeriod(p)}>
                  {p === '6mo' ? '6 months' : p === '1y' ? '1 year' : p[0] + ' years'}
                </button>
              ))}
            </div>
          </div>
          {bars.error ? (
            <Failed text={bars.error} />
          ) : shown ? (
            <PriceChart bars={shown} />
          ) : (
            <div className="price wait" />
          )}
          <p className="key">
            <i style={{ background: '#1a1c26' }} />
            21-day average
            <i style={{ background: '#c98a3a' }} />
            200-day average
          </p>
        </section>

        <section id="detail">
          <div className="tabs" role="tablist">
            {TABS.map(([id, name]) => (
              <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
                {name}
              </button>
            ))}
          </div>
          <div role="tabpanel">
            {tab === 'why' && d && <Why d={d} voice={voice} />}
            {tab === 'proof' && <Proof state={proof} />}
            {tab === 'risk' && d && <Danger d={d} state={danger} />}
            {tab === 'backtest' && <Test state={bt} />}
            {tab === 'trade' && d && (
              <Plan
                d={d}
                balance={balance}
                equity={equity}
                setEquity={setEquity}
                toTrade={DEMO ? toTrade : undefined}
              />
            )}
          </div>
        </section>

        {!DEMO && (
          <section>
            <div className="head">
              <h2>Watchlist</h2>
              <button
                className="button"
                onClick={() => runScan(() => api.scan(WATCH))}
                disabled={scan.busy}
              >
                {scan.busy ? 'Scoring…' : 'Score all six'}
              </button>
            </div>
            {scan.error && <Failed text={scan.error} />}
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Stock</th>
                    <th>Score</th>
                    <th>Verdict</th>
                    <th>Agreement</th>
                    <th>Month</th>
                  </tr>
                </thead>
                <tbody>
                  {(scan.data ?? WATCH.map((ticker) => ({ ticker }) as ScanRow)).map((r) => (
                    <tr key={r.ticker}>
                      <td>
                        <button
                          className="link"
                          onClick={() => {
                            setTicker(r.ticker);
                            scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                        >
                          {r.ticker}
                        </button>
                      </td>
                      {r.error ? (
                        <td colSpan={4} className="soft">
                          {r.error}
                        </td>
                      ) : (
                        <>
                          <td>
                            <b>{r.score ?? '–'}</b>
                          </td>
                          <td>{r.decision ? VERDICT[r.decision] : '–'}</td>
                          <td>{r.agreement != null ? r.agreement.toFixed(0) + '%' : '–'}</td>
                          <td>{r.month_pct != null ? signed(r.month_pct) : '–'}</td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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

function summary(d: Decision) {
  const v = d.decision;
  if (v.vetoed_by_volatility) return 'The votes said trade. Extreme volatility stopped it.';

  const lean =
    v.balance > 0.02
      ? 'a little toward buy'
      : v.balance < -0.02
        ? 'a little toward sell'
        : 'neither way';

  if (v.decision === 'HOLD') return `The votes lean ${lean}, which is not enough to act on.`;
  return `${v.agreement.toFixed(0)}% of the vote is on this side.${v.dissent.length ? ` ${v.dissent.map((n) => NAMES[n]).join(' and ')} disagreed.` : ' Nobody disagreed.'}`;
}

const Waiting = ({ text }: { text: string }) => (
  <p className="waiting" role="status">
    {text}
  </p>
);

const Failed = ({ text, retry }: { text: string; retry?: () => void }) => (
  <div className="failed" role="alert">
    <p>{text}</p>
    {retry && (
      <button className="button" onClick={retry}>
        Try again
      </button>
    )}
  </div>
);

function Why({ d, voice }: { d: Decision; voice: string }) {
  const drivers = d.predictions.xgboost.drivers ?? [];
  const max = Math.max(...drivers.map((x) => Math.abs(x.push)), 0.01);
  const news = d.analysis.sentiment.headlines_analyzed ?? [];

  return (
    <div className="why">
      <div>
        <h3>What moved XGBoost</h3>
        <p className="soft">
          {d.predictions.xgboost.available
            ? `It puts the chance of a rise tomorrow at ${d.predictions.xgboost.probability_up}%.`
            : d.predictions.xgboost.reason}
        </p>
        <div className="drivers">
          {drivers.map((x) => (
            <div key={x.feature}>
              <span>{x.feature}</span>
              <div>
                <i
                  className={x.push > 0 ? 'up' : 'down'}
                  style={{ width: `${(Math.abs(x.push) / max) * 50}%` }}
                />
              </div>
            </div>
          ))}
        </div>
        <p className="axis">
          <span>Pushes down</span>
          <span>Pushes up</span>
        </p>
      </div>
      <div>
        <h3>What the agents said</h3>
        {(['technical', 'volatility', 'sentiment'] as const).map((k) => (
          <details key={k} open={k === voice}>
            <summary>{NAMES[k]}</summary>
            <ul>
              {d.analysis[k].reasoning.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </details>
        ))}
        {d.predictions.lstm.available && (
          <details open={voice === 'lstm'}>
            <summary>LSTM</summary>
            <p>
              Expects {signed(d.predictions.lstm.change_5d_pct!, 2)} over the next five sessions.
            </p>
          </details>
        )}
        {!!news.length && (
          <details>
            <summary>Headlines</summary>
            <ul>
              {news.map((h) => (
                <li key={h.title}>
                  {h.link ? (
                    <a href={h.link} rel="noreferrer" target="_blank">
                      {h.title}
                    </a>
                  ) : (
                    h.title
                  )}
                  , {h.publisher}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}

function Proof({ state }: { state: Load<WalkForward> }) {
  if (state.error) return <Failed text={state.error} />;
  if (!state.data) return <Waiting text="Retraining on every window. This takes up to a minute." />;

  const w = state.data;
  const a = w.aggregate;

  if (!a) return <p>{w.note}</p>;

  const v = a.vote;
  const won = v.total_return > v.buy_hold_return;
  const rows: [string, Tested][] = [
    ['Aegis, the full vote', v],
    ['The same vote, acting on every change', a.vote_daily],
    ['XGBoost alone', a.model],
    ['Simple technical rule', a.rule],
  ];

  return (
    <>
      <p className="lead">
        {won
          ? 'On unseen data the vote beat buy and hold'
          : 'On unseen data buy and hold beat the vote'}
        , {signed(v.buy_hold_return)} for holding and {signed(v.total_return)} for Aegis after
        costs. With the same trades on random dates, {Math.round(v.timing_luck * 100)}% of tries do
        at least as well before costs, so{' '}
        {v.timing_luck < 0.05 ? 'its timing looks real' : 'its timing has not been shown to work'}.
      </p>
      <Lines
        dates={w.equity_curve.map((p) => p.date)}
        unit="growth"
        height={340}
        series={[
          {
            name: 'Buy and hold',
            color: '#1a1c26',
            values: w.equity_curve.map((p) => p.benchmark),
            dash: true,
          },
          { name: 'Aegis', color: '#ee3a10', values: w.equity_curve.map((p) => p.vote) },
          { name: 'XGBoost alone', color: '#a86a1c', values: w.equity_curve.map((p) => p.model) },
        ]}
      />
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Strategy</th>
              <th>After costs</th>
              <th>Before costs</th>
              <th>Traded a year</th>
              <th>Worst fall</th>
              <th>Sharpe ratio, 95% range</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([name, r]) => (
              <tr key={name}>
                <td>{name}</td>
                <td>{signed(r.total_return)}</td>
                <td>{signed(r.gross_return)}</td>
                <td>{r.turnover_per_year.toFixed(0)}× the account</td>
                <td>{signed(r.max_drawdown)}</td>
                <td>
                  {minus(r.sharpe_ratio)}, from {minus(r.sharpe_low)} to {minus(r.sharpe_high)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="soft note">
        A range that includes zero means the result could be luck. With the trade plan&apos;s size,
        stops and targets, {a.plan.trades} trades made {signed(a.plan.total_return)}.
      </p>
      <div className="why spaced">
        <div>
          <h3>What each voice adds</h3>
          <table>
            <thead>
              <tr>
                <th>Vote without</th>
                <th>Return</th>
                <th>Change</th>
              </tr>
            </thead>
            <tbody>
              {w.ablations.map((x) => (
                <tr key={x.without}>
                  <td>{NAMES[x.without]}</td>
                  <td>{signed(x.total_return)}</td>
                  <td>{signed(x.total_return - v.total_return)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <h3>Each unseen quarter</h3>
          <table>
            <thead>
              <tr>
                <th>From</th>
                <th>Aegis</th>
                <th>Holding</th>
              </tr>
            </thead>
            <tbody>
              {w.folds.map((f) => (
                <tr key={f.fold}>
                  <td>{day(f.start)}</td>
                  <td className={f.vote_return > f.benchmark_return ? 'win' : ''}>
                    {signed(f.vote_return)}
                  </td>
                  <td>{signed(f.benchmark_return)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

const minus = (n: number) => n.toFixed(2).replace('-', '−');

function Danger({ d, state }: { d: Decision; state: Load<RiskCheck> }) {
  const r = d.risk;
  return (
    <>
      {r.available ? (
        <p className="lead">
          For every 100 invested at this close, expect to lose more than{' '}
          <b>{(r.long.var_99 * 100).toFixed(2)}</b> on one day in a hundred. On the worst one day in
          forty, the average loss is <b>{(r.long.es_975 * 100).toFixed(2)}</b>.
        </p>
      ) : (
        <p className="lead">{r.reason}</p>
      )}
      {state.error ? (
        <Failed text={state.error} />
      ) : !state.data ? (
        <Waiting text="Testing four risk models day by day." />
      ) : (
        <>
          {state.data.models.length ? (
            <RiskModels models={state.data.models} />
          ) : (
            <p className="soft">{state.data.note}</p>
          )}
          <Worst worst={state.data.worst} crises={state.data.crises} />
        </>
      )}
    </>
  );
}

function Test({ state }: { state: Load<Backtest> }) {
  if (state.error) return <Failed text={state.error} />;
  if (!state.data) return <Waiting text="Replaying the rule day by day." />;
  const { metrics: m, equity_curve: c, trades, total_trades } = state.data;
  return (
    <>
      <p className="lead">
        The simple technical rule, after costs of 0.15% each way: {signed(m.total_return)} against{' '}
        {signed(m.buy_hold_return)} for holding. Costs alone took {m.cost_drag_pct?.toFixed(1)}{' '}
        points over {total_trades} trades.
      </p>
      <Lines
        dates={c.map((p) => p.date)}
        unit="money"
        series={[
          { name: 'Buy and hold', color: '#1a1c26', values: c.map((p) => p.benchmark), dash: true },
          { name: 'Rule', color: '#ee3a10', values: c.map((p) => p.strategy) },
        ]}
      />
      <dl className="stats">
        <div>
          <dt>Sharpe ratio</dt>
          <dd>{m.sharpe_ratio.toFixed(2)}</dd>
        </div>
        <div>
          <dt>Worst fall</dt>
          <dd>{signed(m.max_drawdown)}</dd>
        </div>
        <div>
          <dt>Winning trades</dt>
          <dd>{m.win_rate}%</dd>
        </div>
        <div>
          <dt>Time in market</dt>
          <dd>{m.exposure_pct}%</dd>
        </div>
      </dl>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Opened</th>
              <th>Side</th>
              <th>Days</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {trades
              .slice(-8)
              .reverse()
              .map((t) => (
                <tr key={t.from}>
                  <td>{day(t.from)}</td>
                  <td>{t.side === 'long' ? 'Long' : 'Short'}</td>
                  <td>{t.days}</td>
                  <td className={t.return_pct > 0 ? 'win' : ''}>{signed(t.return_pct)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const LIMIT = {
  stop: 'The distance to the stop sets this size.',
  cap: 'The 25% limit on one position sets this size.',
  cvar: 'The limit on a very bad day sets this size.',
};

function Plan({
  d,
  balance,
  equity,
  setEquity,
  toTrade,
}: {
  d: Decision;
  balance: number;
  equity: number;
  setEquity: (n: number) => void;
  toTrade?: () => void;
}) {
  const extreme = d.decision.regime === 'EXTREME_VOLATILITY';
  const { opens, keeps } = rule(balance, extreme);
  const p = opens ? size(d, equity, balance) : null;
  return (
    <div className="why">
      <div>
        <h3>Your account</h3>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const n = +new FormData(e.currentTarget).get('equity')!;
            if (n > 0) setEquity(n);
          }}
        >
          <label htmlFor="equity">Equity</label>
          <div className="row">
            <input
              id="equity"
              name="equity"
              type="number"
              min="1"
              max="1000000000000"
              step="any"
              required
              defaultValue={equity}
            />
            <button className="button">Resize</button>
          </div>
        </form>
      </div>
      <div aria-live="polite">
        {!p ? (
          <>
            <h3>No new trade</h3>
            <p>
              {extreme
                ? 'Volatility is extreme, so Aegis stays out of the market.'
                : opens
                  ? 'There is too little history to measure the risk, so there is no size.'
                  : 'A new position needs a stronger buy vote than this one. Acting on every small change cost more than it earned.'}
            </p>
            <p>
              {keeps
                ? 'If you already hold it, keep it. The vote has not turned against it.'
                : 'If you already hold it, sell it.'}
            </p>
            {toTrade && (
              <button className="plain" onClick={toTrade}>
                Go to a day with a trade
              </button>
            )}
          </>
        ) : (
          <>
            <h3>Buy {money(+p.shares.toFixed(2))} shares</h3>
            <dl className="stats">
              <div>
                <dt>Entry</dt>
                <dd>{money(p.entry)}</dd>
              </div>
              <div>
                <dt>Stop</dt>
                <dd>{money(p.stop)}</dd>
              </div>
              <div>
                <dt>Target</dt>
                <dd>{money(p.target)}</dd>
              </div>
              <div>
                <dt>Loss at stop</dt>
                <dd>{money(p.loss)}</dd>
              </div>
            </dl>
            <p className="soft">
              {p.share.toFixed(1)}% of an account of {money(equity)}. {LIMIT[p.limit]} On the worst
              one day in forty it would lose about {money(Math.round(p.badDay))}. A stop cannot help
              when the price opens below it.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
