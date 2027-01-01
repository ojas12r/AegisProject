import Link from 'next/link';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Lines } from '@/components/Charts';
import { Copy } from '@/components/Copy';
import { RiskModels } from '@/components/Risk';
import { Cutoff, Drivers, Stops, type Stop } from '@/components/Figures';
import { Verdicts, type Example } from '@/components/Verdicts';
import {
  signed,
  VERDICT,
  type BookTest,
  type Decision,
  type ReplayDay,
  type RiskCheck,
  type Stretch,
  type Trials,
  type WalkForward,
} from '@/lib/api';
import './landing.css';

const CODE = 'https://github.com/ojas12r/AegisProject';
const LATER = 5; // sessions
const COUNT = 'no one two three four five six seven eight nine ten'.split(' ');

const load = async <T,>(name: string): Promise<T> =>
  JSON.parse(await readFile(path.join(process.cwd(), 'public/demo', name + '.json'), 'utf8'));

const VOTES = [
  ['Technical', 30, 'Momentum, trend and how stretched the price is'],
  ['XGBoost', 25, 'Sixteen inputs, with the push from each one shown'],
  ['LSTM', 15, 'The order of recent daily returns'],
  ['News', 15, 'Recent headlines. With none to read, it does not vote'],
  ['Volatility', 15, 'How rough the market is. It can stop a trade'],
] as const;

const FIXED = [
  [
    'The published return belonged to XGBoost, not to the vote',
    '“Aegis, +21.8%”',
    'The vote is tested, and both are shown',
  ],
  ['The vote traded on every small change', '68 times the account a year', '11 times'],
  ['Signals were matched to prices from the wrong dates', 'Reported −17.9%', 'Reported −2.9%'],
  [
    'The newest five trading days were dropped',
    'Signals a week old',
    'Signals from the last close',
  ],
  ['A model without data still voted', '“Buy, 60%”', 'It does not vote'],
  [
    'The LSTM could only say sell on a rising stock',
    'It learned prices',
    'It learns daily returns',
  ],
];

const STACK = [
  ['Models', 'XGBoost with SHAP values, an LSTM written in NumPy'],
  ['Risk', 'GARCH-filtered VaR and CVaR, and an exact portfolio optimiser'],
  ['Server', 'Python, FastAPI, pandas, SQLite'],
  ['Interface', 'Next.js, TypeScript'],
  ['Checks', '93 backend tests and a risk model check, run on every push'],
];

const QUESTIONS = [
  [
    'Is this investment advice?',
    'No. Aegis is a research project. It lost to buying and holding the index in its own test.',
  ],
  [
    'Which stocks can it weigh?',
    'On your computer, any symbol on Yahoo Finance, alone or in a portfolio of up to 30. The demo on this site replays recorded days of the Nifty 50.',
  ],
  [
    'Does it place trades?',
    'No. It gives a verdict, a position size, a stop and a target. You decide what to do with them.',
  ],
  [
    'How were the vote weights chosen?',
    'By hand. In the test, equal weights did about as well, so the exact numbers matter little.',
  ],
];

/** The index change, in percent, over the next five sessions. */
const next = (days: ReplayDay[], i: number) => (days[i + LATER].price / days[i].price - 1) * 100;

function example(days: ReplayDay[], date: string, label: string): Example {
  const i = days.findIndex((d) => d.date === date);
  return { label, day: days[i], later: next(days, i) };
}

export default async function Home() {
  const [replay, full, proof, risk, book, trials] = await Promise.all([
    load<Record<Stretch, ReplayDay[]>>('replay'),
    load<Decision[]>('days-recent'),
    load<WalkForward>('walk-forward'),
    load<RiskCheck>('risk'),
    load<BookTest>('portfolio-test'),
    load<Trials>('trials'),
  ]);
  const { recent, covid } = replay;
  const { vote, model, num_folds } = proof.aggregate!;
  const filtered = risk.models[0];
  const { aegis, equal } = book.metrics;

  const examples = [
    example(recent, '2023-04-24', 'Buy day'),
    example(recent, '2023-02-28', 'Sell day'),
    example(recent, '2023-07-03', 'Hold day'),
    example(covid, '2020-03-16', 'Stopped trade'),
  ];
  const stops: Stop[] = covid.flatMap((d, i) => {
    if (!d.vetoed) return [];
    const later = next(covid, i);
    const wanted = d.balance > 0 ? 'BUY' : 'SELL';
    return [{ date: d.date, wanted, later, right: wanted === 'BUY' ? later < 0 : later > 0 }];
  });
  const saved = stops.filter((s) => s.right).length;
  const cut = recent.findIndex((d) => d.date === '2023-02-23');

  return (
    <>
      <div className="hero">
        <header className="page nav">
          <span className="brand">Aegis</span>
          <nav>
            <a href="#how">How it works</a>
            <a href="#results">Results</a>
            <a href="#risk">Risk</a>
            <a href="#run">Run it</a>
            <a href={CODE}>GitHub</a>
          </nav>
          <Link href="/desk" className="button white">
            Open the demo
          </Link>
        </header>
        <div className="page pitch">
          <h1>
            <span>Five models vote on a stock.</span> <span>You see every vote.</span>
          </h1>
          <div>
            <p>
              Aegis weighs the votes into one verdict: buy, hold or sell. You can check the reason
              behind each vote, on any past day.
            </p>
            <div>
              <Link href="/desk" className="button white">
                Open the demo
              </Link>
              <a href={CODE} className="button line">
                View the code
              </a>
            </div>
          </div>
        </div>
      </div>
      <div className="page lift">
        <Verdicts examples={examples} />
      </div>

      <main className="landing">
        <section className="page" id="how">
          <h2>What goes into a verdict</h2>
          <ul className="weights">
            {VOTES.map(([name, share, text]) => (
              <li key={name} style={{ flexGrow: share }}>
                <b>{share}%</b>
                <span>{name}</span>
                <p>{text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="page pair">
          <div>
            <h2>Every vote gives its reason</h2>
            <p>
              On this day XGBoost voted buy. The bars show which inputs pushed it there, and which
              ones argued against it.
            </p>
          </div>
          <Drivers d={full.find((d) => d.as_of === '2023-04-24')!} />
        </section>

        <section className="tint">
          <div className="page">
            <div className="intro">
              <h2>Go back to any day</h2>
              <p>
                Aegis hides every later price, trains its models again and gives the verdict it
                would have given that evening. Each decision is saved with its prices and settings,
                so it can be made again later and compared field by field.
              </p>
            </div>
            <Cutoff points={recent} at={cut} call={VERDICT[recent[cut].call]} />
          </div>
        </section>

        <section className="page pair flip">
          <div>
            <h2>In a panic, it stops trading</h2>
            <p>
              When volatility turns extreme, Aegis ignores the vote and stays out. In the 2020 crash
              it overruled {COUNT[stops.length]} votes. That was right {COUNT[saved]} times. The
              other {COUNT[stops.length - saved]} times it missed a rise.
            </p>
          </div>
          <Stops stops={stops} />
        </section>

        <section className="page" id="results">
          <div className="intro">
            <h2>Smaller falls, smaller gains</h2>
            <p>
              The models learned from two years, voted through the next quarter without having seen
              it, then moved on. This is the whole vote over {num_folds} quarters of the Nifty 50,
              after costs.
            </p>
          </div>
          <Lines
            dates={proof.equity_curve.map((p) => p.date)}
            unit="growth"
            height={400}
            series={[
              {
                name: 'Buy and hold',
                color: '#6b7594',
                values: proof.equity_curve.map((p) => p.benchmark),
              },
              { name: 'Aegis', color: '#1d3fd8', values: proof.equity_curve.map((p) => p.vote) },
            ]}
          />
          <div className="ledger">
            <div>
              <h3>What it has achieved</h3>
              <ul>
                <li>
                  <b>{signed(vote.total_return, 0)}</b> after costs, on data it had never seen
                </li>
                <li>
                  <b>{signed(vote.max_drawdown, 0)}</b> at its worst, against{' '}
                  {signed(vote.buy_hold_max_drawdown, 0)} for the index
                </li>
                <li>
                  <b>{vote.turnover_per_year.toFixed(0)}×</b> the account traded a year. XGBoost
                  alone trades {model.turnover_per_year.toFixed(0)}×
                </li>
              </ul>
            </div>
            <div>
              <h3>What it has not achieved</h3>
              <ul>
                <li>
                  <b>{signed(vote.buy_hold_return, 0)}</b> is what buying and holding made. Aegis
                  did not match it
                </li>
                <li>
                  <b>{Math.round(vote.timing_luck * 100)}%</b> of random timings did at least as
                  well before costs. An edge is not proven
                </li>
                <li>
                  <b>{signed(trials.chosen.total_return, 0)}</b> from 2012 to 2020, when the index
                  made {signed(trials.buy_and_hold, 0)}
                </li>
              </ul>
            </div>
          </div>
        </section>

        <section className="tint" id="risk">
          <div className="page">
            <div className="intro">
              <h2>The risk forecast has to pass a test</h2>
              <p>
                Before sizing a trade, Aegis forecasts how much a very bad day could cost. Four ways
                of doing that were judged on every trading day since 2000. If the one in use fails,
                the build stops.
              </p>
            </div>
            <RiskModels models={risk.models} />
            <p className="soft note">
              None of them handled 2020. The best one had {filtered.by_year!['2020']} breaches that
              year, where two or three are normal.
            </p>
          </div>
        </section>

        <section className="page">
          <div className="intro">
            <h2>A whole portfolio, with one limit on a bad day</h2>
            <p>
              Aegis finds the mix of stocks with the smallest loss on bad days, then holds cash
              until the worst one day in forty stays under 2%. Over 22 years of 20 US stocks those
              days lost {aegis.worst_days_pct.toFixed(2)}% on average. Equal amounts of each lost{' '}
              {equal.worst_days_pct.toFixed(2)}%, and grew faster.
            </p>
          </div>
          <Lines
            dates={book.curve.map((p) => p.date)}
            unit="times"
            log
            height={380}
            series={[
              {
                name: 'Equal amounts',
                color: '#6b7594',
                values: book.curve.map((p) => p.equal),
              },
              { name: 'Aegis', color: '#1d3fd8', values: book.curve.map((p) => p.aegis) },
            ]}
          />
          <p className="soft note">
            Worst fall: {signed(aegis.max_drawdown, 0)} for Aegis, {signed(equal.max_drawdown, 0)}{' '}
            for equal amounts. All 20 companies were still large in 2022, which flatters both.{' '}
            <Link href="/portfolio">See the portfolio</Link>
          </p>
        </section>

        <section className="page">
          <div className="intro">
            <h2>Mistakes found and fixed</h2>
            <p>The first version looked finished and gave wrong answers. This is what changed.</p>
          </div>
          <table className="fixes">
            <thead>
              <tr>
                <th>Problem</th>
                <th>Before</th>
                <th>Now</th>
              </tr>
            </thead>
            <tbody>
              {FIXED.map(([problem, before, now]) => (
                <tr key={problem}>
                  <td>{problem}</td>
                  <td data-label="Before">{before}</td>
                  <td data-label="Now">{now}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="tint" id="run">
          <div className="page pair">
            <div>
              <h2>Run it on your computer</h2>
              <p>One command starts the server and the interface. The sample needs no account.</p>
              <div className="command">
                <code>python start.py --sample</code>
                <Copy text="python start.py --sample" />
              </div>
              <p className="small">Needs Python 3.12 and Node.js 20, or newer.</p>
            </div>
            <dl className="stack">
              {STACK.map(([part, text]) => (
                <div key={part}>
                  <dt>{part}</dt>
                  <dd>{text}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="page questions">
          <h2>Questions</h2>
          <div>
            {QUESTIONS.map(([question, answer]) => (
              <details key={question}>
                <summary>{question}</summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>
      </main>

      <footer className="close">
        <div className="page">
          <h2>Pick a day and check the verdict</h2>
          <Link href="/desk" className="button white">
            Open the demo
          </Link>
          <p>
            <span>Built by Ojas Raghav</span>
            <a href={CODE}>GitHub</a>
            <span>For research, not investment advice</span>
          </p>
        </div>
      </footer>
    </>
  );
}
