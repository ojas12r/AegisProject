import { day, money, signed, type Call, type Decision } from '@/lib/api';

/** Which inputs pushed XGBoost up or down on one day. */
export function Drivers({ d }: { d: Decision }) {
  const drivers = d.predictions.xgboost.drivers!.slice(0, 6);
  const max = Math.max(...drivers.map((x) => Math.abs(x.push)));
  return (
    <figure className="panel">
      <figcaption>
        <b>XGBoost, {day(d.as_of)}</b>
        <span>{d.predictions.xgboost.probability_up}% chance of a rise</span>
      </figcaption>
      <dl className="pushes">
        {drivers.map((x) => (
          <div key={x.feature}>
            <dt>{x.feature}</dt>
            <dd>
              <i
                className={x.push > 0 ? 'up' : 'down'}
                style={{ width: `${(Math.abs(x.push) / max) * 50}%` }}
              />
              <span className="sr">{x.push > 0 ? 'pushes up' : 'pushes down'}</span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="ends">
        <span>Pushes down</span>
        <span>Pushes up</span>
      </p>
    </figure>
  );
}

/** One year of prices with everything after the chosen day hidden from the models. */
export function Cutoff({
  points,
  at,
  call,
}: {
  points: { date: string; price: number }[];
  at: number;
  call: string;
}) {
  const prices = points.map((p) => p.price);
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const x = (i: number) => (i / (points.length - 1)) * 1000;
  const y = (v: number) => 20 + (1 - (v - low) / (high - low)) * 260;
  const path = (from: number, to: number) =>
    'M' +
    prices
      .slice(from, to + 1)
      .map((v, i) => `${x(from + i).toFixed(1)} ${y(v).toFixed(1)}`)
      .join('L');
  const split = x(at) / 10;

  return (
    <figure className="panel cutoff">
      <figcaption>
        <b>
          {call}, {day(points[at].date)}
        </b>
        <span>Nifty 50 at {money(points[at].price)}</span>
      </figcaption>
      <div
        className="plot"
        role="img"
        aria-label={`Prices up to ${day(points[at].date)} are used. Later prices are hidden from the models.`}
      >
        <svg viewBox="0 0 1000 300" preserveAspectRatio="none">
          <path d={path(0, at)} className="known" />
          <path d={path(at, points.length - 1)} className="hidden" />
        </svg>
        <div className="unseen" style={{ left: `${split}%` }}>
          Hidden from the models
        </div>
        <i style={{ left: `${split}%`, top: `${y(prices[at]) / 3}%` }} />
      </div>
      <p className="ends">
        <span>{day(points[0].date)}</span>
        <span>{day(points.at(-1)!.date)}</span>
      </p>
    </figure>
  );
}

export type Stop = { date: string; wanted: Call; later: number; right: boolean };

/** Every trade the volatility rule blocked, and what the index did next. */
export function Stops({ stops }: { stops: Stop[] }) {
  const max = Math.max(...stops.map((s) => Math.abs(s.later)));
  return (
    <figure className="panel stops">
      <figcaption>
        <b>Trades stopped in the 2020 crash</b>
      </figcaption>
      <table>
        <thead>
          <tr>
            <th>Day</th>
            <th>Votes said</th>
            <th>Nifty 50, five sessions later</th>
            <th>Result</th>
          </tr>
        </thead>
        <tbody>
          {stops.map((s) => (
            <tr key={s.date} className={s.right ? 'right' : ''}>
              <td>{day(s.date).replace(' 2020', '')}</td>
              <td>{s.wanted === 'BUY' ? 'Buy' : 'Sell'}</td>
              <td>
                <span className="track-bar">
                  <i
                    style={{
                      width: `${(Math.abs(s.later) / max) * 50}%`,
                      [s.later < 0 ? 'right' : 'left']: '50%',
                    }}
                  />
                </span>
                <span className="amount">{signed(s.later)}</span>
              </td>
              <td>{s.right ? 'Good stop' : 'Missed'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
