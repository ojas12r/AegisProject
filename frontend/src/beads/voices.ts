/** The five votes, the heaviest first. Weights are Panel.WEIGHTS in the backend. */
export const VOICES = [
  ['technical', 'Technical', 0.3],
  ['xgboost', 'XGBoost', 0.25],
  ['lstm', 'LSTM', 0.15],
  ['sentiment', 'News', 0.15],
  ['volatility', 'Volatility', 0.15],
] as const;
