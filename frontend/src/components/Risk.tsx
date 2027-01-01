import { day, MODELS, signed, type RiskCheck, type RiskModel } from '@/lib/api';

const TESTS = [
  ['right_number', 'Right number of breaches', 'How many'],
  ['spread_out', 'Breaches not in clusters', 'Spread out'],
  ['cvar_large_enough', 'Bad days no worse than forecast', 'How bad'],
] as const;

/** Four ways to forecast a bad day, and the three tests that decide which one Aegis may use. */
export function RiskModels({ models }: { models: RiskModel[] }) {
  const { days, from, to, expected } = models[0];
  return (
    <>
      <div className="scroll">
        <table className="models">
          <thead>
            <tr>
              <th>Risk model</th>
              <th>Breaches</th>
              {TESTS.map(([key, name, short]) => (
                <th key={key}>
                  <span className="long">{name}</span>
                  <span className="short">{short}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {models.map((m, i) => (
              <tr key={m.model}>
                <td>
                  {MODELS[m.model]}
                  {i === 0 && <span className="soft">, in use</span>}
                </td>
                <td>{m.breaches}</td>
                {TESTS.map(([key]) => (
                  <td key={key} className={m.tests[key] < 0.05 ? 'lose' : ''}>
                    {m.tests[key] < 0.05 ? 'Fail' : 'Pass'}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="soft note">
        A breach is a day that lost more than the one-in-a-hundred forecast. Over{' '}
        {days.toLocaleString('en-IN')} days, {day(from)} to {day(to)}, {expected.toFixed(0)} are
        expected.
      </p>
    </>
  );
}

export function Worst({ worst, crises }: Pick<RiskCheck, 'worst' | 'crises'>) {
  const length = (n: number) => (n === 1 ? 'Worst day' : n === 5 ? 'Worst week' : 'Worst month');
  return (
    <dl className="stats">
      {worst.map((w) => (
        <div key={w.days}>
          <dt>
            {length(w.days)}, to {day(w.to)}
          </dt>
          <dd>{signed(w.return_pct)}</dd>
        </div>
      ))}
      {crises.slice(0, 1).map((c) => (
        <div key={c.name}>
          <dt>{c.name}</dt>
          <dd>{signed(c.return_pct)}</dd>
        </div>
      ))}
    </dl>
  );
}
