import { ACT, signed, type Call, type ReplayDay } from './api';

export function lean(balance: number, call: Call, vetoed: boolean) {
  if (vetoed) return 'The votes said trade. Extreme volatility stopped it.';
  if (Math.abs(balance) < 0.04) return 'The votes are evenly split.';
  const side = balance > 0 ? 'buy' : 'sell';
  return call === 'HOLD'
    ? `The votes lean toward ${side}, but not enough to act.`
    : `The votes lean toward ${side}.`;
}

/** Feature names start with a capital in the data. Keep it only for names such as RSI and MACD. */
const inline = (name: string) => name.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());

export function reason(voice: string, d: ReplayDay): string {
  switch (voice) {
    case 'technical':
      return d.technical.join(' ');
    case 'xgboost':
      return `XGBoost puts the chance of a rise tomorrow at ${d.odds}%. What moved it most: ${d.drivers.map(inline).join(', then ')}.`;
    case 'lstm':
      return `LSTM expects ${signed(d.forecast ?? 0, 2) || '0%'} over the next five sessions.`;
    default: {
      if (d.extreme) return d.volatility;
      const stance = d.voices.volatility[0];
      return `${d.volatility} ${
        stance > 0
          ? 'The last five sessions rose, so it votes buy.'
          : stance < 0
            ? 'The last five sessions fell, so it votes sell.'
            : 'It takes no side today.'
      }`;
    }
  }
}

/** The same rule the backend uses, so a moved vote gets the answer the panel would have given. */
export function decide(votes: { stance: number; weight: number }[], extreme: boolean) {
  const balance = votes.reduce((sum, v) => sum + v.stance * v.weight, 0);
  const wanted: Call = balance >= ACT ? 'BUY' : balance <= -ACT ? 'SELL' : 'HOLD';
  const vetoed = extreme && wanted !== 'HOLD';
  return { call: vetoed ? ('HOLD' as Call) : wanted, balance, vetoed };
}

/** How often the index was higher five sessions after each kind of call. */
export function record(days: { price: number; call: Call }[], later = 5) {
  const all = days
    .slice(0, -later)
    .map((d, i) => ({ call: d.call, rose: days[i + later].price > d.price }));
  const count = (call?: Call) => {
    const these = call ? all.filter((d) => d.call === call) : all;
    return [these.filter((d) => d.rose).length, these.length];
  };
  const [buys, buyDays] = count('BUY');
  const [sells, sellDays] = count('SELL');
  const [rose, total] = count();
  return `Five sessions later the Nifty was higher after ${buys} of ${buyDays} buys and ${sells} of ${sellDays} sells. Picking any day at random, it was higher ${Math.round((rose / total) * 100)}% of the time.`;
}
