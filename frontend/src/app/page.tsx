import Link from 'next/link';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { CSSProperties, ReactNode } from 'react';
import { Copy } from '@/components/Copy';
import { Live } from '@/components/Live';
import { Words } from '@/components/Words';
import { MODELS, signed, type BookTest, type RiskCheck, type WalkForward } from '@/lib/api';
import { VOICES } from '@/world/voices';
import type { Data } from '@/world/World';
import './field.css';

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

/** Words that belong to a stretch of the scroll. Times are in chapters, as in world/path.ts. */
function Beat({
  from,
  to,
  className = '',
  children,
}: {
  from: number;
  to: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`beat ${className}`} data-from={from} data-to={to}>
      {children}
    </div>
  );
}

function Chapter({ tall, still, children }: { tall: number; still: string; children: ReactNode }) {
  return (
    <section data-chapter className="chapter" style={{ '--tall': tall } as CSSProperties}>
      <div className="frame">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/stills/${still}.webp`} alt="" loading="lazy" width="1600" height="1000" />
        {children}
      </div>
    </section>
  );
}

export default async function Home() {
  const [world, risk, proof, book] = await Promise.all([
    load<Data>('world'),
    load<RiskCheck>('risk'),
    load<WalkForward>('walk-forward'),
    load<BookTest>('portfolio-test'),
  ]);
  const [used] = risk.models;
  const bell = risk.models.find((m) => m.model === 'normal')!;
  const { vote, model, num_folds } = proof.aggregate!;
  const { aegis, equal } = book.metrics;
  const crash = used.by_year!['2020'];
  const held = world.book.flatMap((b, i) => (b[1] ? [{ name: b[0], risk: b[2], at: i }] : []));

  const record = [
    [
      signed(vote.total_return, 0),
      `after costs, over ${num_folds} quarters it had not seen. Holding the Nifty 50 made ${signed(vote.buy_hold_return, 0)}.`,
    ],
    [
      `${Math.round(vote.timing_luck * 100)}%`,
      'of random timings do at least as well before costs, so an edge is not proven.',
    ],
    [
      signed(vote.max_drawdown, 0),
      `was its worst fall, against ${signed(vote.buy_hold_max_drawdown, 0)} for the index. It was out of the market half of the time.`,
    ],
  ];

  return (
    <div className="field" id="field">
      <Live root="field" />
      <canvas className="world" aria-hidden="true" />
      <div className="veil" aria-hidden="true">
        <span data-load>0</span>&nbsp;days
      </div>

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

      <div className="reading" aria-hidden="true">
        <b data-main />
        <span data-side />
      </div>
      <div className="labels" aria-hidden="true">
        {VOICES.map(([key, name]) => (
          <p key={key} data-ring={key} className="ring" hidden>
            <b>{name}</b> <span />
          </p>
        ))}
        {held.map((h) => (
          <p key={h.name} data-held data-at={h.at} className="held" hidden>
            <b>{h.name}</b> {h.risk.toFixed(0)}%
          </p>
        ))}
      </div>

      <main id="top">
        <Chapter tall={170} still="front">
          <h1 className="name">Aegis</h1>
          <Beat from={-1} to={0.62} className="open">
            <p>
              Five models vote on a stock. Aegis shows every vote, and what a bad day could cost.
            </p>
          </Beat>
          <Beat from={-1} to={0.3} className="cue">
            <p>Scroll to put the shield to the test</p>
          </Beat>
        </Chapter>

        <Chapter tall={380} still="votes">
          <Beat from={1.1} to={1.9} className="left">
            <Words as="h2" text="Five votes make one shield." />
            <p className="late">
              Each ring is as wide as its vote counts. It leans forward to buy and back to sell.
              These are real votes, from February to April 2023.
            </p>
            <ul className="weights">
              {VOICES.map(([key, name, weight]) => (
                <li key={key}>
                  {name} {weight * 100}%
                </li>
              ))}
            </ul>
          </Beat>
        </Chapter>

        <Chapter tall={470} still="arrows">
          <Beat from={2.14} to={2.48} className="high">
            <Words as="h2" text="Every arrow is one trading day." />
            <p className="late">
              {count(used.days)} days of the Nifty 50, since 2000. On days it rose, the arrow falls
              short. On days it fell, the arrow hits.
            </p>
          </Beat>
          <Beat from={2.53} to={2.9} className="high">
            <Words as="h2" text="Each evening, Aegis says how hard tomorrow could hit." />
            <p className="late">
              It forecasts the loss to expect on one day in a hundred. An arrow that beats the
              forecast comes out of the back.
            </p>
          </Beat>
        </Chapter>

        <Chapter tall={470} still="behind">
          <Beat from={3.1} to={3.35} className="behind">
            <Words as="h2" text={`${used.breaches} came through.`} />
            <p className="late">
              About {used.expected.toFixed(0)} should have. A gap that small is well within chance.
            </p>
          </Beat>
          <Beat from={3.39} to={3.63} className="behind">
            <Words as="h2" text={`${capital(WORDS[crash])} of them came in 2020.`} />
            <p className="late">
              Two or three a year is normal. None of the four models tested handled that crash, so
              trust the forecast least in a panic.
            </p>
          </Beat>
          <Beat from={3.67} to={3.96} className="behind">
            <Words as="h2" text={`A bell curve would have let ${bell.breaches} through.`} />
            <p className="late">
              That is the textbook way to measure risk. Aegis tests its own way on every change to
              the code, and the build stops if it fails.
            </p>
          </Beat>
        </Chapter>

        <Chapter tall={360} still="line">
          <Beat from={4.24} to={4.9} className="high broad">
            <Words as="h2" text="One limit for the whole line." />
            <p className="late">
              With 20 stocks, the worst one day in forty may cost 2% of the account. Over 22 years
              those days cost {aegis.worst_days_pct.toFixed(2)}%. Equal amounts of each stock cost{' '}
              {equal.worst_days_pct.toFixed(2)}%, and grew faster. The number over each shield is
              its share of the risk.
            </p>
          </Beat>
        </Chapter>

        <div data-chapter className="floor">
          <section id="results">
            <h2>It has not beaten the market.</h2>
            <dl className="record">
              {record.map(([n, text]) => (
                <div key={n}>
                  <dt>{n}</dt>
                  <dd>{text}</dd>
                </div>
              ))}
            </dl>
            <p className="note">
              Nifty 50, August 2020 to May 2023, with costs of 0.15% each way. XGBoost alone made{' '}
              {signed(model.total_return, 0)}.
            </p>
          </section>

          <section>
            <h2>Four risk models, one in use</h2>
            <table className="tests">
              <thead>
                <tr>
                  <th scope="col">Model</th>
                  <th scope="col">Came through</th>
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
                    <td data-label="Came through">{m.breaches}</td>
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
