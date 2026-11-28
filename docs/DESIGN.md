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
- **No status dots.** No colored dots next to model names, providers, workspaces or list items ("online" dots, color bullets). Status goes into words or icons ("Connected" + lucide `check`), and color goes into tiles, fills and illustrations (see the color system below).

## Foundation

- **shadcn/ui is mandatory.** Initialize with `npx shadcn@latest init` (style: new-york, base color: zinc, CSS variables: yes). Add components through the CLI. Build custom pieces from shadcn primitives with `cn()` and CVA variants. Never hand-roll a button, dialog, menu or input.
- **Icons:** lucide-react only, at 16 px in UI and 14 px in dense spots, with stroke width 2 (1.75 at larger sizes).
- **Font:** Geist Sans + Geist Mono (self-hosted via the `geist` npm package). Headings use `tracking-tight` and weight 600. Body is 14 px, dense lists 13 px, meta 12 px.
- **Theme:** shadcn zinc tokens. It follows the system light/dark preference, and Settings offers System / Light / Dark.
- **Chrome stays neutral, content is colorful.** Buttons, inputs, menus and panels keep the shadcn zinc look (`primary` zinc-900 / zinc-50). Learning content (workspaces, cards, mind maps, diagrams, charts, animations) is where color lives, and it should be clearly colorful, not a grey app with one accent.

## Color system

- **Palette:** one curated set of 12 named hues, each with tokens for `fill` (soft background), `fillStrong`, `border`, `text` and `ink` (lines/icons) in both light and dark mode, all contrast-checked (text ≥ 4.5:1 on its fill). The hues are `red, orange, amber, lime, green, teal, cyan, blue, indigo, violet, pink, slate`. They are defined once in `packages/core/palette.ts` and exposed as CSS variables (`--c-blue-fill`, …) and Tailwind utilities.
- **Workspace color:** the user picks it (palette swatches in the create dialog and in settings, changeable anytime). It appears as a colored icon tile (rounded square with the workspace's lucide icon, also user-pickable) in the sidebar, as a tinted header band on the workspace page, and as the default hue for that workspace's new objects. It never appears as a dot or a left border.
- **AI-chosen colors:** every object and sub-element schema has optional `color` (a palette name) and the agent may set it: e.g. one hue per mind-map branch, card decks colored by topic, diagram shapes by category, quiz feedback. The agent can only choose palette names, never hex, so everything stays harmonious and accessible. The skills give guidance: related things get the same hue, at most 5 hues per object, and slate for neutral/supporting elements. If no color is given, the renderer falls back to the workspace hue plus an automatic, deterministic per-branch rotation.
- **Users can override** any color from a swatch popover on the element.
- **Semantic colors** stay fixed and separate from the palette: success emerald, "Again" red, warning amber, and the streak flame orange.

## Visual styles for diagrams and maps

Mind maps, diagrams, causal chains, knowledge maps and animation scenes share one style vocabulary (in `packages/core/styles.ts`). The agent may set these per element, and the user can change them in a small style toolbar:

- **Edges / connectors:** `line: solid | dashed | dotted`, `weight: thin | regular | bold`, `ends: none | arrow | double-arrow | dot`, `shape: curved | straight | elbow`, `animated: true` (marching dashes for flows/processes).
- **Nodes / shapes:** `shape: pill | rounded | rectangle | circle | diamond | note`, `fill: soft | solid | outline`, `emphasis: normal | highlight` (ring + slight scale), optional lucide `icon`.
- **Map layout presets:** `radial | tree-right | tree-down | organic`.
- **Whole-object themes** that preset all of the above: `clean` (thin curved lines, soft fills), `bold` (thick lines, solid fills), `sketch` (slightly rough strokes via rough.js, handwritten-style labels as an optional font), and `blueprint` (dashed lines, outline shapes on a grid background).
- Semantics the skills teach the agent: arrows for cause → effect and sequences, dashed lines for weak or optional links, dotted lines for examples and analogies, bold for core relations.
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
- **Mind map:** a subtle grid or dot-grid canvas background (setting). Each main branch has its own palette hue: the node fill uses that hue's `fill`, and its edges use the hue's `ink`. The root is a `fillStrong` pill in the workspace hue. Edge and node styles follow "Visual styles" above (default theme `clean`). The selected node gets a ring in its hue, and a floating toolbar offers Expand node / Edit / Make cards / Style. New nodes grow in as described under Motion.
- **Cards:** each card carries a thin hue band at the top or a tinted type badge in its deck's (or its own) color, and the review card background uses a very soft tint of that hue.
- **Sheet:** a reading width of 720 px and print-ready, with callouts as bordered boxes with an icon. No colored left borders.
- **Quiz:** one question per screen with a result summary.
- **Animation:** a step player with a scrubber, play/pause and step dots. Transitions are 250–400 ms ease-out.

## Gamification (subtle)

Streak card (lucide `flame`), a 12-week review heatmap in 4 zinc shades, a small check animation when a session ends, and due counts. No XP, levels, badges or confetti.

## Motion (much more of it)

Mnemo should feel alive, especially while the AI works. Motion explains what is happening. It is never just decoration. Use Framer Motion with shared layout animations. Base durations are 150 ms for hover/press, 250 ms for panels, and 250–350 ms for the card fly-out. Every animation has a `prefers-reduced-motion` fallback (fade only).

**While the AI generates** (the most important part):
- **Thinking state:** a small animated mark (the stacked-cards logo gently shuffling) plus a live status line naming the step: "Reading pages 3–5", "Building branches", "Checking cards". No spinner, no sparkles.
- **Streaming build-up:** objects appear in the canvas *while* tool calls arrive, not at the end. Cards fly into the grid one by one (stagger 40 ms, slight rise + scale from 0.96). Mind-map nodes grow out of their parent along the edge, and the edge draws itself (stroke-dashoffset). Diagram shapes pop in, then labels type on. Quiz questions slide in as a stack.
- **Skeleton first:** as soon as a create tool starts, the object's frame appears with shimmer placeholders sized to the expected count, so the user sees where content will land.
- **Edits are visible:** changed items briefly glow in their hue and show a small "updated" label. Removed items collapse out, and new ones flash in their hue's fill for 1.5 s.
- **Lint fixes:** when the AI corrects its own cards after lint, the affected cards do a quick flip to show they changed.
- **Tool-call chips** in chat animate in, show a progress shimmer while running, and settle with a check.

**Elsewhere:**
- Review: card flip (3D, 300 ms), swipe with spring physics and a tilt that follows the finger, color wash (green/red) at the swipe threshold, and stacked cards moving up when the top card leaves.
- Session end: progress ring fills, then a check draws. Streak +1 ticks up like a counter.
- Mind map: expand/collapse with layout animation, and a smooth camera pan/zoom to the focused node.
- Stats: heatmap cells fade in by week, and numbers count up on first view.
- Navigation: tab and canvas switches use shared-element transitions (the chip in chat morphs into the opened object).
- Animation objects (step player) use the same motion vocabulary, so learning animations and UI feel like one system.

Performance rule: animate only transform/opacity, cap concurrent animated items (e.g. stagger at most 30 visible cards and add the rest instantly), and keep 60 fps on mid-range phones.

## Accessibility

Use real buttons and links with visible focus rings (shadcn default), `aria-label` on icon-only buttons, text contrast of at least 4.5:1, touch targets of at least 44 px, and all review actions reachable by keyboard.
