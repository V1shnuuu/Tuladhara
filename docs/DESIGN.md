# Design system

The interface is one React page (`apps/web`). Every value below lives in TypeScript; there are no static mockups.

| Concern                                                                | Source                                                                       |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Colour, type, space, radius, shadow, motion tokens (light and dark)    | `apps/web/src/design/tokens.ts`, emitted as CSS custom properties at render  |
| Contrast guarantees (WCAG AA for body, muted and danger text)          | `apps/web/src/design/tokens.test.ts`                                         |
| Components (button, pill, countdown, animated number, headline reveal) | `apps/web/src/components/ui.tsx`                                             |
| Spread meter                                                           | `apps/web/src/components/SpreadMeter.tsx`                                    |
| Scenes and transitions                                                 | `apps/web/src/components/Experience.tsx`, `apps/web/src/components/scenes/*` |

## Principles

- **Editorial ledger.** Warm paper, a serif display face (Fraunces), Inter for interface text, JetBrains Mono for figures that need to line up. One accent colour; caution and danger only where they carry meaning.
- **The spread meter is the product.** Market on the left, the offer as a marker, the sender's limit as a hard line with a hatched zone beyond it, the minimum as a diamond. Shape, not only colour, tells the markers apart, and the track carries a one-sentence text alternative.
- **The refusal is a designed moment.** When an offer is beyond the limit the backdrop shifts, the marker shakes once, and the screen offers at most two ways forward.
- **Motion explains state.** Scenes enter and leave with a short blur and slide; numbers roll to new values; timeline steps fill as records appear. `prefers-reduced-motion` turns all of it off.
- **Plain words.** Second person, numbers always with units, no blame in errors. Network vocabulary (contract, oracle, escrow) appears only under "Under the hood", except the "Escrow ready" step.
