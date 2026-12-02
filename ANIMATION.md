# Animation

Every effect on the site, and where it lives. Motion (`motion/react`) handles springs, scroll and presence.
Anything CSS can do alone is plain CSS.

## Rules the code follows

- **Motion setup.** One `LazyMotion` + `MotionConfig reducedMotion="user"` wrapper: `MotionRoot` in
  `src/lib/motionRoot.jsx`.
  - Components use `m.*`, never `motion.*`.
  - The animation features (`domAnimation`) download in their own chunk after first paint
    (`src/lib/motionFeatures.js`).
- **Entrances wait for Motion.** Every entrance goes through `useEnter()` / `useMotionReady()`.
  - Until the features arrive, elements simply show.
  - If the chunk never loads, nothing is left invisible.
  - Exits need no guard: without the features, AnimatePresence removes the element at once.
- **No styles before mount.** Nothing renders a starting style on the server.
  - The homepage is prerendered, and the CSP blocks inline style attributes.
  - Motion values are attached only after mount, and reveals start from `initial={false}`.
- **Hero heading.** The hero `h1` is never hidden. Its words rise in with a CSS transform only.
- **What animates.** Only `transform` and `opacity` animate. There are two exceptions:
  - FAQ answers animate their height;
  - status chips ease their colour (a small paint, no layout).
- **Reduced motion.** Motion turns movement into fades, and the global
  `@media (prefers-reduced-motion: reduce)` rule in `src/styles.css` stops CSS animation.
- **Touch devices.** No cursor tilt and no magnetic pull (`useFinePointer` in `src/pages/homeMotion.jsx`).
- **Bundle.** Owner, operator and homepage motion code sits in lazy chunks, and so does the cart sheet.
  The main bundle carries only `m`, `LazyMotion`, `MotionConfig`, `MotionButton` and `CupFill` (the order
  status page loads with it).
- **Never `mode="popLayout"`.** It injects a `<style>` tag, which the CSP blocks.
- **No endless loops on guest ordering or owner screens.** Pulses run a few times and stop. The only
  loops left there are loading indicators (the busy spinner, skeleton shimmer) and the order page's
  live dot.

## Homepage (`src/pages/Home.jsx`, `src/pages/homeMotion.jsx`, `src/pages/home.css`)

| Effect | Where |
| --- | --- |
| Scroll reveals: rise and fade once, 0.06 s stagger, spring | `Reveal` / `Item` in homeMotion.jsx; used across Home.jsx |
| Hero words rise in (transform only), copy fades up | `.cq-word`, `.cq-fu` in home.css |
| QR card floats; tilts toward the cursor (springs, fine pointer only) | `Hero` → `.cq-tilt` |
| Hero card scales down as you scroll | `Hero` (`useScroll` → scale 1 → 0.86) |
| Dots parallax, at most 40 px | `Hero` → `.cq-dots` |
| Magnetic pull on the two hero CTAs (8 px max, desktop only) | `useMagnetic` in homeMotion.jsx |
| Sticky "How it works" story with a progress line | `HowItWorks` (`.cq-story*`) |
| Price counts up | `CountUp` in homeMotion.jsx |
| FAQ answer opens and closes (AnimatePresence height) | `FaqItem` |
| Intro, once per browser session on `/`: QR squares fly in, a scan beam sweeps, "Order received" pops, the QR shrinks into the nav logo (about 2.3 s; any tap or key skips; off for reduced motion) | `src/pages/intro.js`, `Intro.jsx`, `intro.css` |
| Paper vs CornerQR: a crumpled paper ball opens to fill the screen on scroll, then the comparison is inked on it (reduced motion: the flat sheet, no pinning) | `src/pages/paperUnfold.js`, `PaperUnfold.jsx`, `paper-unfold.css` |
| Contact banner rises in | `Reveal` around the banner |
| Navbar: compact with blur and shadow after 80 px; hides on scroll down, shows on scroll up | `NavBar` (`.cq-navbar`, `.cq-navbg`) |
| Orange scroll-progress bar | `ScrollProgress` (`.cq-progress`) |
| Rotating word in the headline | `RotatingWord` |
| QR code builds itself, the beam scans once, "Order received" pops | `<QrBuild>` (below) |
| Hand-drawn underline under one word in five headings | `<DrawUnderline>` (below) |
| A kitchen ticket prints as "How it works" scrolls | `<PrintedTicket>` (below) |
| Demo: the order number flips in; a cup fills with the order; the Ready badge pulses twice | `<FlipNumber>`, `<CupFill>` (below), `.badge-pulse` |
| Cursor trail, live demo (kept) | `useCursorTrail`, home.css |

## Buttons (`src/components/MotionButton.jsx`, `src/styles.css` → "button press feel")

| Effect | Where |
| --- | --- |
| Hover lifts 2 px and scales to 1.03 on a spring; press goes to 0.96; focus ring unchanged | `MotionButton` / `MotionLink` (`PRESS`) |
| Primary buttons: shine sweep, sliding arrow, ripple from the pointer | `.mb-shine`, `ARROW`, `.mb-ripple` (CSS) |
| Busy spinner, then a check that draws in; double-submit blocked | `status="busy" / "done"`, `.mb-spinner`, `.tick-draw` |
| The same press feel on every other `.btn` | `.btn:not(.mb)` CSS spring (`linear()` easing) |

Busy and done states are used on these buttons:

- Send order (`src/components/CartSheet.jsx`).
- Pay and Pay at counter (`src/components/PaymentPanel.jsx`).
- Save café settings, Save changes and Add to menu (`src/pages/Admin.jsx`).
- Create café (`src/pages/Operator.jsx`).

## Guest screens

| Effect | Where |
| --- | --- |
| Add button pops on tap; "+1" floats up; cart count bumps | `src/pages/Menu.jsx` (`PRESS`, `PlusOne`, `.cart-count`) |
| Cart sheet slides up on a spring over a fading backdrop and slides down on close | `src/components/CartSheet.jsx` (loaded lazily with the first item) |
| Cart lines animate in and out; quantity bumps | `CartSheet.jsx` (`m.li`, `LINE_EXIT`, `.qty-num`) |
| Order status: a cup fills with the order and the Ready badge pulses twice | `<CupFill>` (below), `.cup-badge` in styles.css |
| Order status: the active step pulses three times, the line fills, a check draws in when ready | `src/pages/OrderStatus.jsx`, `.timeline-*`, `.tick-draw` in styles.css |
| 150 ms fade between routes | `RouteFade` in `src/main.jsx` |

## Owner and operator (no parallax, no magnetic buttons)

| Effect | Where |
| --- | --- |
| A new order slides in from above; a warm tint fades over 1.5 s | `.order-card.is-new` in styles.css |
| Payment chip and badge ease into their new colour | `.pay-chip`, `.badge` transition |
| Tab switches (staff sections, Paid / Unpaid) fade in | `.tab-fade` (`key` remount) in Admin.jsx |
| Sales numbers count up once, as they come into view | `CountUp` in Admin.jsx |
| A new order's number flips once (with the highlight) | `<FlipNumber whole>` (below) in Admin.jsx |

## Reusable components (`src/components/motion/`)

Each one shows its finished state on the server render, with reduced motion, and before Motion has
loaded. To switch one off, pass `off` (or remove the component: the markup around it does not depend on
it).

### `<QrBuild>`: the hero QR code builds itself

Used in `Hero` (src/pages/Home.jsx); styles in home.css (`.qb*`, `.cq-scanline`, `.cq-ok`).

| Prop | Default | |
| --- | --- | --- |
| `pill` | `"Order received"` | Text of the green pill that pops at the end |
| `label` | `"Illustration of a QR code"` | Accessible name of the code |
| `off` | `false` | No intro: the finished code and the pill |

How it runs:

- **The build.** About 105 squares (a 21 × 21 CSS grid of spans plus three finder patterns) start up to
  60 px off, turned and transparent. They fly in on a spring, 10 ms apart, from the centre out.
- **Then.** The beam scans once, then the pill pops.
- **Replay.** It replays only after the card has been fully out of view.
- **Before the script.** CSS hides the squares only until the script takes over, and shows them by
  itself at 3.5 s if it never does. Squares are HTML, not SVG, so their transforms run on the
  compositor (animating SVG children cost about 500 ms of Lighthouse TBT).

### `<DrawUnderline>`: a hand-drawn underline

Used on "orders", "watch", "busy", "CornerQR" and "free" in the homepage headings (one per heading).
Styles: `.du`, `.du-line` in home.css.

| Prop | Default | |
| --- | --- | --- |
| `children` | | The word to underline |
| `delay` | `0.35` | Seconds after the heading appears |
| `off` | `false` | The word with no line |

The wavy orange path (#c2410c) draws from `pathLength` 0 to 1 over 0.6 s, once. It follows the
`<Reveal>` / `<Item>` around it. On its own, or with reduced motion, the line is simply there.

### `<PrintedTicket>`: a ticket that prints as you scroll

Used in `HowItWorks`. On wide screens it sits beside the steps (`.tk-side`) and follows the story's
progress. On phones it sits after them (`.tk-inline`) and follows its own position. Styles: `.tk*` in
home.css.

| Prop | Default | |
| --- | --- | --- |
| `progress` | its own scroll | A 0–1 MotionValue to follow |
| `className` | `""` | Extra classes |
| `off` | `false` | The finished ticket, no movement |

The slip slides out of the slot by 35% of the progress. Then each line (three items, the order number,
"Preparing") fades and rises in, one every 13%.

### `<FlipNumber>`: a departure-board order number

Used in the homepage demo (character by character) and on owner board cards (`whole`, only for a newly
arrived order). Styles: `.flip-chars`, `.flip-ch` in styles.css.

| Prop | Default | |
| --- | --- | --- |
| `value` | | The number as shown |
| `flipKey` | none | Order id: a key that has flipped never flips again in this page |
| `whole` | `false` | One quick flip of the whole number |
| `stagger` | `0.04` | Seconds between characters |
| `off` | `false` | No flip |

It flips (rotateX with perspective) only on first mount, never on re-renders.

### `<CupFill>`: a cup that fills with the order

Used on the order status page (beside the status badge) and in the homepage demo. Styles: `.cup*` in
styles.css.

| Prop | Default | |
| --- | --- | --- |
| `status` | | `new` 25%, `preparing` 60%, `ready` 100%, `served` 100% plus a check; anything else renders nothing |
| `size` | `40` | Pixels |
| `off` | `false` | The level is set with no movement |

Details:

- **The fill.** An amber layer scaled on Y, clipped to the cup.
- **Served.** A check draws in with `pathLength`.
- **Ready.** The badge beside it pulses twice, then stops (`.cup-badge.ready`, `.badge-pulse`).
