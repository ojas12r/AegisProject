"""Votes from news headlines, volume and momentum."""

import numpy as np
import pandas as pd
from vaderSentiment.vaderSentiment import SentimentIntensityAnalyzer


class SentimentAgent:
    """Scores recent headlines with VADER, plus volume and momentum. With no headlines it abstains from the vote."""

    _vader = SentimentIntensityAnalyzer()

    def analyze(self, features_df: pd.DataFrame, news_headlines: list | None = None) -> dict:
        latest = features_df.iloc[-1]
        news_headlines = news_headlines or []

        # Volume-based sentiment
        vol_ratio = latest.get("Volume_Ratio", 1.0)
        momentum = latest.get("Momentum_10", 0)

        vol_sentiment = 0
        reasoning = []

        if vol_ratio > 1.5 and momentum > 0:
            vol_sentiment = 2
            reasoning.append(
                f"Volume {vol_ratio:.1f}x above average on positive price action, which usually means buyers are active."
            )
        elif vol_ratio > 1.5 and momentum < 0:
            vol_sentiment = -2
            reasoning.append(
                f"High volume ({vol_ratio:.1f}x avg) on declining price, which usually means sellers are active."
            )
        elif vol_ratio < 0.7:
            vol_sentiment = -0.5
            reasoning.append(
                f"Below-average volume ({vol_ratio:.2f}x), so the current move has little behind it."
            )
        else:
            reasoning.append(f"Volume ratio {vol_ratio:.2f}x, which is normal.")

        # Momentum sentiment
        mom_sentiment = 0
        if momentum > 0.05:
            mom_sentiment = 1.5
            reasoning.append(f"10-day momentum at +{momentum * 100:.1f}%, rising.")
        elif momentum < -0.05:
            mom_sentiment = -1.5
            reasoning.append(f"10-day momentum at {momentum * 100:.1f}%, falling.")
        else:
            reasoning.append(f"10-day momentum flat at {momentum * 100:.2f}%.")

        news_scores = []
        headline_details = []
        for h in news_headlines:
            title = h.get("title", "")
            if not title:
                continue
            compound = self._vader.polarity_scores(title)["compound"]
            news_scores.append(compound)
            headline_details.append(
                {
                    "title": title,
                    "publisher": h.get("publisher"),
                    "link": h.get("link"),
                    "compound_score": round(compound, 3),
                }
            )

        has_news = len(news_scores) > 0
        news_score = float(np.mean(news_scores)) if has_news else 0.0

        if has_news:
            sentiment_direction = (
                "bullish" if news_score > 0.1 else ("bearish" if news_score < -0.1 else "neutral")
            )
            top = max(headline_details, key=lambda h: abs(h["compound_score"]))
            reasoning.append(
                f"{len(news_scores)} recent headlines analyzed (VADER), "
                f"average compound score {news_score:.2f} ({sentiment_direction}). "
                f'Most impactful: "{top["title"]}" ({top["publisher"]}, score {top["compound_score"]:.2f}).'
            )
            avg_sentiment = np.mean([vol_sentiment, mom_sentiment, news_score * 2])
        else:
            sentiment_direction = "no_data"
            reasoning.append("No recent headlines, so only volume and momentum were used.")
            avg_sentiment = np.mean([vol_sentiment, mom_sentiment])

        if avg_sentiment >= 1.0:
            decision = "BUY"
        elif avg_sentiment <= -1.0:
            decision = "SELL"
        else:
            decision = "HOLD"

        sentiment_score = round(np.clip((avg_sentiment + 2) / 4 * 100, 5, 95), 1)
        confidence = round(min(90, abs(avg_sentiment) * 25 + 45), 1)
        if not has_news:
            confidence = round(confidence * 0.8, 1)  # less confident without news

        return {
            "agent": "Sentiment",
            "decision": decision,
            "confidence": confidence,
            "sentiment_score": sentiment_score,
            "volume_ratio": round(vol_ratio, 3),
            "momentum_10d": round(momentum * 100, 2),
            "news_sentiment": round(news_score, 3),
            "news_data_available": has_news,
            "headlines_analyzed": headline_details,
            "reasoning": reasoning,
        }
