# The shield: design for the Aegis landing page

**Why.** Ojas asked for the same treatment as GoldSense and Pythia: one full-screen world made from the project's own data, at the level of igloo.inc and dragonfly.com. Readers are recruiters and engineers.

**Idea.** An aegis is a shield. This one is built from the five votes, and every trading day since 2000 is an arrow shot at it.

| What you see | What it is |
|---|---|
| Five rings and a boss | The five votes, each ring as wide as its weight |
| A ring tilting | That vote on a real day: forward to buy, back to sell |
| The dull ring | News. It has no past headlines, so it does not vote |
| One arrow | One trading day of the Nifty 50, 5 January 2000 to 27 July 2023 |
| An arrow in the ground | The index rose or stayed level |
| How deep an arrow goes | The loss as a share of that day's 99% VaR |
| A red tip behind the shield | A loss larger than the forecast: 65 days |
| The row of 20 shields | The 20 stocks of the recorded portfolio. Size is weight, and the ones lying down are not held |

| Chapter | Place | What it says |
|---|---|---|
| 0 | In front of the shield, blue haze | What Aegis does |
| 1 | Close, with the rings apart | How five votes become one verdict |
| 2 | Beside it, as the arrows come | How a risk forecast is tested |
| 3 | Behind it | What got through, and what a worse model lets through |
| 4 | Behind a line of 20 shields | One limit for a whole portfolio |
| 5 | Type only | It did not beat the market, what was fixed, how to run it |

**Approaches considered.** (a) Improve the product page that was there: clear, but it would not sit beside the other two. (b) A mountain or a sea made from prices: familiar from other finance sites. (c) The shield: picked, because the strongest result in the project is a test of what gets through.

**Look.** One blue, from the old page. Steel for the shield. Red only for a loss that got through. One typeface.

**Must hold.** Every arrow, ring and shield comes from `world.json`, and a test compares it with the risk report. The text is real HTML. The same scroll position always shows the same picture. Without WebGL or JavaScript, or with reduced motion, the words stay over still pictures. The page says as loudly that Aegis lost to the index as it says anything else.

**Not doing.** Copying either site's objects, wording or effects. Code-style labels, decorative numbers, sound.
