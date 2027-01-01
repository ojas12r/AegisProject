import Link from 'next/link';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { CSSProperties, ReactNode } from 'react';
import { Copy } from '@/components/Copy';
import { Live } from '@/components/Live';
import { Words } from '@/components/Words';
import { MODELS, signed, type BookTest, type RiskCheck, type WalkForward } from '@/lib/api';
import { read, type Data } from '@/beads/days';
import { VOICES } from '@/beads/voices';
import './beads.css';

const CODE = 'https://github.com/ojas12r/AegisProject';
const load = async <T,>(name: string): Promise<T> =>
  JSON.parse(await readFile(path.join(process.cwd(), 'public/demo', name + '.json'), 'utf8'));
const count = (n: number) => n.toLocaleString('en-IN');
const WORDS = 'none one two three four five six seven eight nine ten eleven twelve'.split(' ');
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

const FIXED = [
  [
    'The headline return',
    'Shown as Aegis, +21.8%. It was XGBoost alone',
    'The whole vote is tested, and XGBoost has its own line',
  ],
  ['Trading', 'On every small change, 68 times the account a year', '11 times a year'],
  [
    'The dates in the backtest',
    'Signals were matched to prices from other days',
    'Each signal earns the next day’s move',
  ],
  ['Live signals', 'A week old', 'From the last close'],
  ['A model without data', 'Said “Buy, 60%”', 'Does not vote'],
];

/** Each still picture and its height */
const STILLS = { name: 560, one: 900, line: 840, pile: 800, abacus: 640 };

/** Words that belong to a stretch of the scroll. Times are in chapters, as in beads/Beads.ts. */
function Beat({ from, to, children }: { from: number; to: number; children: ReactNode }) {
  return (
    <div className="beat" data-from={from} data-to={to}>
      {children}
    </div>
  );
}

function Chapter({
  tall,
  still,
  id,
  children,
}: {
  tall: number;
  still: keyof typeof STILLS;
  id?: string;
  children: ReactNode;
}) {
  return (
    <section
      data-chapter
      id={id}
      className={`chapter ${still}`}
      style={{ '--tall': tall } as CSSProperties}
    >
      <div className="frame">
        {children}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={`/stills/${still}.webp`}
          alt=""
          loading="lazy"
          width="1600"
          height={STILLS[still]}
        />
      </div>
    </section>
  );
}

const utc = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options });
const LONG = utc({ day: 'numeric', month: 'long', year: 'numeric' });
const SHORT = utc({ day: 'numeric', month: 'short' });
const MONTH = utc({ month: 'short', year: 'numeric' });
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);

export default async function Home() {
  const [data, risk, proof, book] = await Promise.all([
    load<Data>('beads'),
    load<RiskCheck>('risk'),
    load<WalkForward>('walk-forward'),
    load<BookTest>('portfolio-test'),
  ]);
  const days = read(data);
  const [used] = risk.models;
  const { vote, model, num_folds } = proof.aggregate!;
  const { aegis, equal } = book.metrics;
  const { day, call, votes } = data.one;
  const verdict = { BUY: 'Buy', SELL: 'Sell', HOLD: 'Hold' }[call];

  const record = [
    [
      `${Math.round(vote.timing_luck * 100)}%`,
      'of random timings do at least as well before costs, so an edge is not proven.',
    ],
    [
      signed(vote.max_drawdown, 0),
      `was its worst fall, against ${signed(vote.buy_hold_max_drawdown, 0)} for the index. It was in cash half of the time.`,
    ],
  ];

  return (
    <div className="field" id="field">
      <Live root="field" />
      <canvas className="world" aria-hidden="true" />

      <header className="bar">
        <a href="#top" className="brand">
          Aegis
        </a>
        <nav aria-label="Site">
          <a href="#results">Results</a>
          <a href={CODE}>GitHub</a>
          <Link href="/desk" className="go">
            Open the demo
          </Link>
        </nav>
      </header>

      <div className="notes" aria-hidden="true">
        {Array.from({ length: 6 }, (_, i) => (
          <p key={i} data-year className="year" hidden />
        ))}
        <p data-wall className="wall" hidden />
        {days.crash.map((i) => (
          <p key={i} data-crash className="crash" hidden>
            <b>{signed(data.move[i] / 100, 1)}</b>
            <span>{SHORT.format(days.date[i])}</span>
          </p>
        ))}
        <p data-head className="quarter" hidden>
          <span>Quarter from</span>
          <b>Aegis</b>
          <i>Nifty 50</i>
        </p>
        {proof.folds.map((q) => (
          <p key={q.fold} data-row className="quarter" hidden>
            <span>{MONTH.format(Date.parse(q.start))}</span>
            <b>{signed(q.vote_return, 0)}</b>
            <i>{signed(q.benchmark_return, 0)}</i>
          </p>
        ))}
        <p data-followed className="note" hidden>
          <b /> <span />
        </p>
        <p data-pointed className="note" hidden>
          <b /> <span />
        </p>
      </div>

      <main id="top">
        <Chapter tall={170} still="name">
          <h1 className="title">Aegis</h1>
          <Beat from={-1} to={0.5}>
            <p className="lead">
              Five models vote on a stock. Aegis shows every vote, and what a bad day could cost.
            </p>
            <p className="cue">
              {count(used.days)} beads, one for every trading day since 2000. Scroll to sort them.
            </p>
          </Beat>
        </Chapter>

        <Chapter tall={280} still="one">
          <Beat from={1.02} to={1.84}>
            <Words as="h2" text="One bead is one day." />
            <p className="late">
              {LONG.format(days.date[day])}. The models did not agree, so the vote decided.
            </p>
            <ul className="votes late">
              {VOICES.map(([key, label, weight]) => {
                const lean = votes[key];
                const word =
                  lean === undefined
                    ? 'No news'
                    : lean > 0.2
                      ? 'Buy'
                      : lean < -0.2
                        ? 'Sell'
                        : 'Hold';
                return (
                  <li key={key}>
                    <span>
                      {label} <small>{weight * 100}%</small>
                    </span>
                    <span
                      className="scale"
                      style={{ '--at': ((lean ?? 0) + 1) / 2 } as CSSProperties}
                      data-none={lean === undefined || undefined}
                    />
                    <b>{word}</b>
                  </li>
                );
              })}
            </ul>
            <p className="verdict late">
              <span className="sr">The verdict: </span>
              {verdict}
            </p>
          </Beat>
        </Chapter>

        <Chapter tall={320} still="line">
          <Beat from={2.26} to={2.84}>
            <Words as="h2" text="Here is every day since 2000." />
            <p className="late">
              The Nifty 50, {count(used.days)} trading days.
              <span className="moving">
                {' '}
                Point at any bead, or pick a day you remember and follow it down the page.
              </span>
            </p>
            <label className="day late">
              <span>Your day</span>
              <input
                type="date"
                data-day
                defaultValue={iso(days.date[day])}
                min={iso(days.date[0])}
                max={iso(days.date[days.count - 1])}
              />
            </label>
          </Beat>
        </Chapter>

        <Chapter tall={700} still="pile">
          <Beat from={3.2} to={3.465}>
            <Words as="h2" text={`${days.past.length} days broke the forecast.`} />
            <p className="late">
              Each evening Aegis forecasts the loss to expect on one day in a hundred. About{' '}
              {used.expected.toFixed(0)} days should have been worse. {days.past.length} were, which
              is well within chance.
            </p>
          </Beat>
          <Beat from={3.5} to={3.66}>
            <Words as="h2" text={`${capital(WORDS[days.crash.length])} of them came in 2020.`} />
            <p className="late">
              Two or three a year is normal. None of the four models tested handled that crash, so
              trust the forecast least in a panic.
            </p>
          </Beat>
          <Beat from={3.755} to={3.985}>
            <Words as="h2" text={`A bell curve would miss ${days.pastBell.length}.`} />
            <p className="late">
              That is the textbook way to measure risk, and the same days break it almost twice as
              often. Aegis is checked on every change to the code, and the build stops if it fails.
            </p>
          </Beat>
        </Chapter>

        <Chapter tall={360} still="abacus" id="results">
          <Beat from={4.24} to={5.4}>
            <Words as="h2" text="It has not beaten the market." />
            <p className="late">
              {capital(WORDS[num_folds])} quarters it had not seen. A dark bead is a day it held the
              Nifty 50, a light one a day in cash. After costs it made{' '}
              {signed(vote.total_return, 0)}. Holding throughout made{' '}
              {signed(vote.buy_hold_return, 0)}.
            </p>
          </Beat>
        </Chapter>

        <div data-chapter className="floor">
          <section>
            <dl className="record">
              {record.map(([n, text]) => (
                <div key={n}>
                  <dt>{n}</dt>
                  <dd>{text}</dd>
                </div>
              ))}
            </dl>
            <p className="small">
              Nifty 50, August 2020 to May 2023, with costs of 0.15% each way. XGBoost alone made{' '}
              {signed(model.total_return, 0)}.
            </p>
          </section>

          <section>
            <h2>Twenty stocks, one limit</h2>
            <p className="intro">
              The worst one day in forty may cost 2% of the account. Aegis sizes every holding to
              stay near that, and gives up growth for it.
            </p>
            <table>
              <thead>
                <tr>
                  <th scope="col">22 years</th>
                  <th scope="col">Worst one day in forty</th>
                  <th scope="col">Worst fall</th>
                  <th scope="col">Growth a year</th>
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    ['Aegis', aegis],
                    ['Equal amounts of each', equal],
                  ] as const
                ).map(([label, m]) => (
                  <tr key={label}>
                    <th scope="row">{label}</th>
                    <td data-label="Worst one day in forty">−{m.worst_days_pct.toFixed(2)}%</td>
                    <td data-label="Worst fall">{signed(m.max_drawdown, 0)}</td>
                    <td data-label="Growth a year">{signed(m.cagr, 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section>
            <h2>Four risk models, one in use</h2>
            <table className="tests">
              <thead>
                <tr>
                  <th scope="col">Model</th>
                  <th scope="col">Days past it</th>
                  <th scope="col">Right number</th>
                  <th scope="col">Not in clusters</th>
                  <th scope="col">Bad days no worse than forecast</th>
                </tr>
              </thead>
              <tbody>
                {risk.models.map((m, i) => (
                  <tr key={m.model}>
                    <th scope="row">
                      {MODELS[m.model]}
                      {i === 0 && ', in use'}
                    </th>
                    <td data-label="Days past it">{m.breaches}</td>
                    {(
                      [
                        ['right_number', 'Right number'],
                        ['spread_out', 'Not in clusters'],
                        ['cvar_large_enough', 'Bad days no worse than forecast'],
                      ] as const
                    ).map(([key, label]) => (
                      <td
                        key={key}
                        data-label={label}
                        className={m.tests[key] < 0.05 ? 'fail' : ''}
                      >
                        {m.tests[key] < 0.05 ? 'Fail' : 'Pass'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section>
            <h2>What earlier versions got wrong</h2>
            <table className="fixed">
              <thead>
                <tr>
                  <th scope="col">What</th>
                  <th scope="col">Then</th>
                  <th scope="col">Now</th>
                </tr>
              </thead>
              <tbody>
                {FIXED.map(([what, then, now]) => (
                  <tr key={what}>
                    <th scope="row">{what}</th>
                    <td data-label="Then">{then}</td>
                    <td data-label="Now">{now}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="run">
            <div>
              <h2>Run it yourself</h2>
              <p>
                One command starts the Python server and the site. Then any stock on Yahoo Finance
                works, alone or in a <Link href="/portfolio">portfolio</Link>.
              </p>
            </div>
            <div className="command">
              <code>python start.py</code>
              <Copy text="python start.py" />
            </div>
          </section>

          <Link href="/desk" className="last">
            Open the demo
          </Link>

          <footer>
            <span>Built by Ojas Raghav</span>
            <a href={CODE}>GitHub</a>
            <span>For research, not investment advice</span>
          </footer>
        </div>
      </main>
    </div>
  );
}
