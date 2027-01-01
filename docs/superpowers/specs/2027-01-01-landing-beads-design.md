# The landing page: one bead for every trading day

**Why:** the first version, a shield in a landscape, used the same formula as Ojas's other project pages. He asked for a new way.

**Idea:** 5,860 beads, one for each trading day of the Nifty 50 since 2000. They are the same beads from the first screen to the last, and each chapter only sorts them again.

| Chapter | What the beads do | What it says |
|---|---|---|
| Name | Drop in and spell AEGIS | What the project is |
| One day | The view closes in on a single bead, 18 January 2023 | Five models vote, and they disagree |
| Price | Line up by date and price | Every day since 2000. Pick one and follow it |
| Forecast | Pile up by loss against the forecast | 65 broke it, 12 of them in 2020, and a bell curve would miss 116 |
| Abacus | The 693 tested days on 11 wires, dark when invested | It has not beaten the market |

**Look:** pale grey ground, near-black glossy beads, orange-red for days that broke the forecast, yellow for the day being followed. Archivo throughout. The demo and portfolio pages use the same colours and typeface.

**How:** `frontend/src/beads` works out every position in plain TypeScript, so tests can check them. Two small WebGL programs draw the beads and their shadows, without a 3D library. Nothing is drawn while nothing moves. With reduced motion, or without JavaScript or WebGL, the same words stand with still pictures.

**Not done:** sound, and a second market.
