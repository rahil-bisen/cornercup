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
  The main bundle carries only `m`, `LazyMotion`, `MotionConfig` and `MotionButton`.
- **Never `mode="popLayout"`.** It injects a `<style>` tag, which the CSP blocks.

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
| Paper vs CornerQR ticks draw in (pathLength) | `TICK` variants in Home.jsx |
| Contact banner rises in | `Reveal` around the banner |
| Navbar: compact with blur and shadow after 80 px; hides on scroll down, shows on scroll up | `NavBar` (`.cq-navbar`, `.cq-navbg`) |
| Orange scroll-progress bar | `ScrollProgress` (`.cq-progress`) |
| Rotating word in the headline | `RotatingWord` |
| Cursor trail, scan beam, live demo (kept) | `useCursorTrail`, home.css |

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
| Order status: the active step pulses, the line fills, a check draws in when ready | `src/pages/OrderStatus.jsx`, `.timeline-*`, `.tick-draw` in styles.css |
| 150 ms fade between routes | `RouteFade` in `src/main.jsx` |

## Owner and operator (no parallax, no magnetic buttons)

| Effect | Where |
| --- | --- |
| A new order slides in from above; a warm tint fades over 1.5 s | `.order-card.is-new` in styles.css |
| Payment chip and badge ease into their new colour | `.pay-chip`, `.badge` transition |
| Tab switches (staff sections, Paid / Unpaid) fade in | `.tab-fade` (`key` remount) in Admin.jsx |
| Sales numbers count up once, as they come into view | `CountUp` in Admin.jsx |
