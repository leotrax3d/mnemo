/** English UI strings. Add a sibling file with the same keys to add a language. */
export const en = {
  "app.name": "mnemo",
  "app.stage": "Pre-alpha",
  "nav.chat": "Chat",
  "nav.library": "Library",
  "nav.review": "Review",
  "nav.stats": "Stats",
  "nav.primary": "Primary",
  "sidebar.newWorkspace": "New workspace",
  "sidebar.workspaces": "Workspaces",
  "sidebar.empty": "No workspaces yet. Create one to group sources, chats and learning tools.",
  "sidebar.collapse": "Collapse sidebar",
  "sidebar.expand": "Expand sidebar",
  "sidebar.open": "Open workspaces",
  "theme.label": "Theme",
  "theme.system": "System",
  "theme.light": "Light",
  "theme.dark": "Dark",
  "chat.title": "Chat",
  "chat.noAgent": "No agent connected",
  "chat.emptyTitle": "Start with a source or a question",
  "chat.emptyBody":
    "Drop a PDF, photo or link, or ask for flashcards, a mind map or a study sheet. Results open on the canvas.",
  "chat.placeholder": "Ask, or drop a PDF, photo or link...",
  "chat.attach": "Attach file",
  "chat.send": "Send",
  "chat.sendDisabled": "Connect an agent to start chatting",
  "chat.chipFlashcards": "Flashcards",
  "chat.chipMindmap": "Mind map",
  "canvas.label": "Canvas",
  "canvas.tabs": "Open objects",
  "canvas.emptyTitle": "Nothing open",
  "canvas.emptyBody": "Decks, mind maps, sheets and quizzes you create open here as tabs.",
  "library.title": "Library",
  "library.emptyTitle": "Your library is empty",
  "library.emptyBody": "Workspaces and the learning tools inside them show up here.",
  "review.title": "Review",
  "review.emptyTitle": "Nothing due",
  "review.emptyBody":
    "Cards you create are scheduled with spaced repetition and appear here when due.",
  "stats.title": "Today",
  "stats.emptyTitle": "No reviews yet",
  "stats.emptyBody":
    "Your streak, due counts and a 12-week heatmap appear after your first review.",
} as const;

export type MessageKey = keyof typeof en;
export type Messages = Record<MessageKey, string>;
