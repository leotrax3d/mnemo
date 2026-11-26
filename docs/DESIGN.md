# Mnemo design guide

Reference mockups live in `docs/mockups/` (open them with the Read tool before building UI):

- `01-desktop-chat-deck.png`: sidebar, chat with tool-call chips, deck canvas
- `02-desktop-mindmap.png`: mind map with node toolbar
- `03-phone-swipe-review.png`: swipe review
- `04-phone-stats.png`: streak, tiles, heatmap

This file is the binding spec, and the mockups illustrate it. Where they differ, this file wins.

## Character

Calm, precise, tool-like, in the spirit of Linear, Vercel and the shadcn docs. It should feel like a good notebook, **not like an AI product.**

### Avoid the "AI look"

- No sparkles, magic wands, brain/neuron icons, glowing orbs or robot avatars.
- No purple-to-blue gradients, glassmorphism or glow shadows.
- Don't label things "AI ✨". Name the action instead: "Expand node", "Explain", "Make cards".
- No chat bubbles with avatars for the assistant. Assistant text is plain text on the page, and user messages sit in a muted box.
- No emoji in the UI.

## Foundation

- **shadcn/ui is mandatory.** Initialize with `npx shadcn@latest init` (style: new-york, base color: zinc, CSS variables: yes). Add components through the CLI. Build custom pieces from shadcn primitives with `cn()` and CVA variants. Never hand-roll a button, dialog, menu or input.
- **Icons:** lucide-react only, at 16 px in UI and 14 px in dense spots, with stroke width 2 (1.75 at larger sizes).
- **Font:** Geist Sans + Geist Mono (self-hosted via the `geist` npm package). Headings use `tracking-tight` and weight 600. Body is 14 px, dense lists 13 px, meta 12 px.
- **Theme:** shadcn zinc tokens. It follows the system light/dark preference, and Settings offers System / Light / Dark.
- **Accent:** neutral. `primary` is zinc-900 in light mode and zinc-50 in dark mode. Strong color appears only as workspace color dots, the streak flame (orange-600), success (emerald-600) and "Again" (red-600/red-200 border).
- **Shape:** radius `0.75rem` for cards and `0.5rem` for controls. 1 px borders. Shadows only on floating layers (popover, toolbar, the swipe card).
- **Spacing:** 4 px grid. Page padding is 24–32 px on desktop and 20 px on phone.

## Logo

Two overlapping rounded rectangles (stacked cards) as a 1.6 px outline in the foreground color, followed by the lowercase wordmark **mnemo** in Geist 600 with tracking -0.04em. There is no filled background tile. The favicon is the mark alone.

## Layout

- **Desktop (≥ 1024 px):** a collapsible workspace sidebar (240 px), then a resizable chat panel (default 420 px), then the canvas (rest), using shadcn `Resizable`. The canvas shows open objects as tabs.
- **Tablet:** the sidebar becomes a `Sheet`, and chat and canvas stay side by side.
- **Phone (< 768 px):** a bottom tab bar (Chat / Library / Review / Stats). Chat and canvas are separate screens, and opening an object from a chat chip pushes the canvas view.
- **Tool-call chips in chat:** a bordered row with the object type icon, title, a meta line ("Deck · 24 cards") and an "Open" link. Keep them small and quiet.

## Object renderers

- **Deck:** a 3-column card grid on desktop and a list on phone, where each card shows a type badge, due label, front and dashed divider, then back. It has inline edit plus a "Study N due" primary button.
- **Review (phone):** Swipe stack: the top card is 350×480 with 2 cards visible behind it, scaled to 0.97 and 0.94. Use Framer Motion `drag="x"` with rotation following the offset. Past ±120 px the card flies out (left = Again, right = Good). Below it sit buttons [Again] [Tutor (lucide `lightbulb`)] [Got it], and "Tap to reveal" flips to the answer. A thin progress bar runs at the top.
- **Review (desktop):** a centered card with Space to reveal and keys 1–4 to grade (Again/Hard/Good/Easy).
- **Tutor:** an inline muted box under the answer, headed "Tutor", with a 2–3 sentence explanation plus one follow-up question. It never appears unasked.
- **Mind map:** a dotted canvas background. The root is a filled foreground pill, and children are bordered white pills. Edges are smooth bezier curves in zinc-300. The selected node gets a 2 px border plus a ring, and a floating toolbar offers Expand node / Edit / Make cards. Newly added nodes flash emerald-50 for 2 s.
- **Sheet:** a reading width of 720 px and print-ready, with callouts as bordered boxes with an icon. No colored left borders.
- **Quiz:** one question per screen with a result summary.
- **Animation:** a step player with a scrubber, play/pause and step dots. Transitions are 250–400 ms ease-out.

## Gamification (subtle)

Streak card (lucide `flame`), a 12-week review heatmap in 4 zinc shades, a small check animation when a session ends, and due counts. No XP, levels, badges or confetti.

## Motion

Durations are 150 ms for hover/press, 250 ms for panels, and 250–350 ms for the card fly-out. Respect `prefers-reduced-motion`.

## Accessibility

Use real buttons and links with visible focus rings (shadcn default), `aria-label` on icon-only buttons, text contrast of at least 4.5:1, touch targets of at least 44 px, and all review actions reachable by keyboard.
