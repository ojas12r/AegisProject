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
export type WalkForward = {
  note?: string;
  folds: {
    fold: number;
    start: string;
    end: string;
    accuracy: number;
    base_rate: number;
    model_return: number;
    benchmark_return: number;
  }[];
  aggregate: null | {
    num_folds: number;
    folds_beating_buy_hold: number;
    mean_accuracy: number;
    mean_base_rate: number;
    model: Metrics;
    rule: Metrics;
  };
  equity_curve: { date: string; model: number; rule: number; benchmark: number }[];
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
