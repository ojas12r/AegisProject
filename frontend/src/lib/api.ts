export type Call = 'BUY' | 'SELL' | 'HOLD';
export type Voice = {
  name: string;
  weight: number;
  effective_weight: number;
  stance: number;
  pull: number;
  abstained: boolean;
  says: Call | 'ABSTAIN';
};
export type Side = 'long' | 'short' | 'none';
export type Limit = 'stop' | 'cap' | 'cvar';
/** One-day losses as a fraction of the position. */
export type RiskForecast = { days: number; var_99: number; es_975: number };
export type Decision = {
  ticker: string;
  as_of: string;
  price: number;
  change_pct: number;
  decision: {
    decision: Call;
    score: number;
    balance: number;
    agreement: number;
    conviction: number;
    voices: Voice[];
    dissent: string[];
    vetoed_by_volatility: boolean;
    regime: string;
  };
  predictions: {
    xgboost: {
      available: boolean;
      probability_up?: number;
      reason?: string;
      drivers?: { feature: string; value: number; push: number }[];
    };
    lstm: { available: boolean; change_5d_pct?: number; forecast_5d?: number[]; reason?: string };
  };
  analysis: Record<
    'technical' | 'sentiment' | 'volatility',
    {
      reasoning: string[];
      metrics?: { atr_pct?: number };
      headlines_analyzed?: {
        title: string;
        publisher: string;
        link: string | null;
        compound_score: number;
      }[];
    }
  >;
  /** What to hold after today's close, for someone with no position and for someone who is long. */
  action: { if_none: Side; if_long: Side; if_short: Side };
  risk:
    | { available: false; reason: string }
    | { available: true; long: RiskForecast; short: RiskForecast };
  risk_plan: {
    tradeable: boolean;
    reason: string | null;
    shares: number;
    position_value: number;
    position_pct_of_equity: number;
    entry_price: number | null;
    stop_loss_price: number | null;
    take_profit_price: number | null;
    risk_amount: number;
    cvar_amount: number;
    limited_by: Limit | null;
    risk_reward_ratio: number | null;
  };
};
export type Metrics = {
  total_return: number;
  buy_hold_return: number;
  sharpe_ratio: number;
  max_drawdown: number;
  buy_hold_max_drawdown: number;
  cagr: number;
  win_rate?: number;
  exposure_pct?: number;
  cost_drag_pct?: number;
};
export type Backtest = {
  metrics: Metrics;
  equity_curve: { date: string; strategy: number; benchmark: number }[];
  trades: { side: string; from: string; to: string; days: number; return_pct: number }[];
  total_trades: number;
};
/** A tested strategy, with how much it traded and how sure the result is. */
export type Tested = Metrics & {
  gross_return: number;
  turnover_per_year: number;
  sharpe_low: number;
  sharpe_high: number;
  timing_luck: number;
};
export type WalkForward = {
  note?: string;
  folds: {
    fold: number;
    start: string;
    end: string;
    accuracy: number;
    base_rate: number;
    vote_return: number;
    model_return: number;
    benchmark_return: number;
  }[];
  aggregate: null | {
    num_folds: number;
    folds_beating_buy_hold: number;
    mean_accuracy: number;
    mean_base_rate: number;
    vote: Tested;
    vote_daily: Tested;
    model: Tested;
    rule: Tested;
    plan: Metrics & { trades: number; exits: Record<string, number>; halted_on: string | null };
  };
  ablations: { without: string; total_return: number; sharpe_ratio: number }[];
  equity_curve: { date: string; vote: number; model: number; rule: number; benchmark: number }[];
};
export type RiskModel = {
  model: string;
  days: number;
  from: string;
  to: string;
  breaches: number;
  expected: number;
  worst_250_days: number;
  tests: { right_number: number; spread_out: number; cvar_large_enough: number };
  passed: boolean;
  by_year?: Record<string, number>;
};
export type RiskCheck = {
  models: RiskModel[];
  note?: string | null;
  worst: { days: number; from: string; to: string; return_pct: number }[];
  crises: { name: string; return_pct: number }[];
};
export type Check = { name: string; value_pct: number; limit_pct: number; ok: boolean };
export type Book = {
  id: string;
  as_of: string;
  equity: number;
  invested_pct: number;
  var_pct: number;
  cvar_pct: number;
  cvar_amount: number;
  holdings: {
    ticker: string;
    shares: number;
    price: number;
    weight_pct: number;
    cvar_share_pct: number;
  }[];
  orders: { ticker: string; side: 'buy' | 'sell'; shares: number }[];
  turnover_pct: number;
  cost: number;
  checks_before: Check[];
  checks_after: Check[];
  worst: RiskCheck['worst'];
  crises: RiskCheck['crises'];
};
type BookResult = {
  total_return: number;
  cagr: number;
  sharpe_ratio: number;
  sharpe_low: number;
  sharpe_high: number;
  max_drawdown: number;
  worst_days_pct: number;
  turnover_per_year: number;
  invested_pct: number;
};
export type BookTest = {
  from: string;
  to: string;
  metrics: { aegis: BookResult; equal: BookResult };
  curve: { date: string; aegis: number; equal: number }[];
};
/** How the trading rule was chosen: every variant scored on 2012 to 2020, then one look at later years. */
export type Trials = {
  chosen: Tested;
  buy_and_hold: number;
  before: Tested;
  unseen: { chosen: Tested; before: Tested; buy_and_hold: number };
  trials: unknown[];
};
export type Bar = {
  Date: string;
  Open: number;
  High: number;
  Low: number;
  Close: number;
  Volume: number;
  EMA_21: number;
  SMA_200: number;
  RSI: number;
};
export type Period = '6mo' | '1y' | '2y' | '5y';
export type ScanRow = {
  ticker: string;
  price?: number;
  score?: number;
  decision?: Call;
  agreement?: number;
  month_pct?: number;
  error?: string;
};

export type Stretch = 'recent' | 'covid';
/** One recorded day, cut down to what the home page shows. Made by scripts/record_replay.py. */
export type ReplayDay = {
  date: string;
  price: number;
  call: Call;
  balance: number;
  vetoed: boolean;
  extreme: boolean;
  voices: Record<string, [stance: number, weight: number]>;
  technical: string[];
  odds?: number;
  drivers: string[];
  forecast?: number;
  volatility: string;
};
export const STRETCHES: Record<Stretch, string> = {
  recent: 'Jul 2022 to Jul 2023',
  covid: 'Covid crash, 2020',
};
/** The weighted sum has to pass this before the panel acts. Same value as Panel.ACT in the backend. */
export const ACT = 0.25;
export const PERIOD_DAYS: Record<Period, number> = { '6mo': 183, '1y': 365, '2y': 730, '5y': 1826 };

const BASE = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '');
/** With no backend configured the app replays real responses recorded on bundled Nifty 50 data. */
export const DEMO = !BASE;

async function read<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(90_000) });
  } catch {
    throw new Error('The Aegis server did not answer. Check that it is running, then try again.');
  }
  const body = await res.json().catch(() => null);
  if (!res.ok)
    throw new Error(
      typeof body?.detail === 'string'
        ? body.detail
        : `The server returned an error (${res.status}).`,
    );
  return body as T;
}

const post = <T>(path: string, body: object) =>
  read<T>(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const demo = <T>(name: string) => read<T>(`/demo/${name}.json`);

export const api = {
  /** `asOf` weighs the stock as it stood at the close of that day. Empty means today. */
  decision: (ticker: string, asOf: string) =>
    post<Decision>('/decision', { ticker, as_of: asOf || null }),
  /** Every recorded day of one stretch, for the demo. */
  days: (stretch: Stretch) => demo<Decision[]>(`days-${stretch}`),
  bars: async (ticker: string, period: Period, asOf: string) =>
    (DEMO
      ? demo<{ data: Bar[] }>('market-5y')
      : read<{ data: Bar[] }>(
          `${BASE}/market-data/${encodeURIComponent(ticker)}?period=${period}${asOf && `&as_of=${asOf}`}`,
        )
    ).then((r) => r.data),
  backtest: (ticker: string, period: Period) =>
    DEMO ? demo<Backtest>(`backtest-${period}`) : post<Backtest>('/backtest', { ticker, period }),
  walkForward: (ticker: string) =>
    DEMO ? demo<WalkForward>('walk-forward') : post<WalkForward>('/walk-forward', { ticker }),
  risk: (ticker: string) => (DEMO ? demo<RiskCheck>('risk') : post<RiskCheck>('/risk', { ticker })),
  portfolio: (ask: { tickers: string[]; equity: number; holdings: Record<string, number> }) =>
    DEMO ? demo<Book>('portfolio') : post<Book>('/portfolio', ask),
  /** The portfolio rules on 22 years of 20 US stocks. The same recorded result with or without a server. */
  portfolioTest: () => demo<BookTest>('portfolio-test'),
  scan: (tickers: string[]) =>
    read<{ rows: ScanRow[] }>(`${BASE}/scan?tickers=${encodeURIComponent(tickers.join(','))}`).then(
      (r) => r.rows,
    ),
};

export const NAMES: Record<string, string> = {
  technical: 'Technical',
  xgboost: 'XGBoost',
  lstm: 'LSTM',
  sentiment: 'News',
  volatility: 'Volatility',
};
export const MODELS: Record<string, string> = {
  filtered: 'Filtered history',
  garch_t: 'GARCH, Student t',
  historical: 'Plain history',
  normal: 'Bell curve',
};
export const VERDICT: Record<Call, string> = { BUY: 'Buy', SELL: 'Sell', HOLD: 'Hold' };
export const signed = (n: number, digits = 1) => {
  const t = Math.abs(n).toFixed(digits);
  return `${+t === 0 ? '' : n > 0 ? '+' : '−'}${t}%`;
};
export const money = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
export const day = (iso: string) =>
  new Date(iso + 'T12:00:00').toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
