# Mnemo user guide

## 1. First start

Run the one-line installer or `npx mnemo-app --open`. Once you approve Mnemo's local certificate, open the setup wizard at <https://127.0.0.1:7443>. [Installation guide](INSTALL.md#one-line-install-recommended)

1. **Data folder**: where your learning data lives (default `~/Documents/Mnemo Data`; an existing `~/Mnemo` keeps working). Put it in a Syncthing or Nextcloud folder to use it on several computers. A new folder applies after a restart.
2. **AI agents**: status cards for Claude Code, Codex, Ollama and API keys. **Install** runs `npm install -g` for you; **Log in** opens a terminal where you sign in yourself (Mnemo never sees your login); **Test connection** checks that the agent can use Mnemo's tools.
3. **Default agent**, with a recommendation.
4. **Phone** (optional): set up a managed HTTPS homeserver or scan its HTTPS address.
5. **First workspace**, optionally with a sample deck, then a 30-second tour.

You can skip any step and open the wizard again from **Settings → Diagnostics**, which also checks Node.js, the port, the data folder, the agents and Mnemo's tools, with a **Fix** button where possible. In a terminal, `mnemo doctor` does the same.

Click **New workspace** and name it after a subject ("Biology – Cells"). A workspace holds that subject's sources, chats and learning tools.

## 2. Add material

Drop files on the chat, use the paperclip, or paste:

| What | How it's read |
|---|---|
| PDF | Text with headings and page numbers; scanned pages are transcribed |
| Photo of notes, board, book page (JPG, PNG, WebP, GIF, BMP) | Transcribed to Markdown by your agent (if it reads images) or built-in OCR |
| Link to a web page | Main article only (no menus or ads) |
| YouTube link | The transcript (with `yt-dlp` installed it's more reliable) |
| Word `.docx`, OneNote export (.docx / HTML), Markdown, text | As is |
| Long pasted text (over ~4,000 characters) | Becomes a source instead of a message |
| Anki `.apkg` / `.colpkg` | Becomes decks; your review schedule is kept |
| Notion export `.zip` | Pages become sources, databases (CSV) become decks |

Each file shows its progress ("Reading page 7 of 20"). When it says e.g. "PDF · 20 pages · 14 chunks", it's attached to your next message. Sources are split into chunks; the agent sees a short summary and pulls only the chunks it needs, which keeps token use low.

## 3. Make learning tools

Ask in your own words ("10 flashcards on chapter 2", "a mind map of the Krebs cycle", "a quiz with 5 questions", "explain mitosis step by step as an animation"), or use the **Flashcards** and **Mind map** chips. What the agent creates appears as a card in the chat; click it to open it as a tab.

| Tool | You can |
|---|---|
| **Deck** | Basic, reversed and cloze cards (`{{c1::answer}}`), Markdown and math (`$E=mc^2$`). Edit inline, add, delete (with undo). |
| **Vocabulary** | Term, translation, example, gender. Train typed (tolerates accents, articles, one typo) or multiple choice, both directions. |
| **Mind map** | Collapse, rename (F2), add children; **Expand node** asks the agent to grow a branch, **Make cards** turns a branch into flashcards. |
| **Study sheet** | Sections with Markdown, math, mermaid diagrams and callouts. |
| **Quiz** | Single/multiple choice, true/false, short answer, with explanations; retry the ones you missed. |
| **Animation** | Steps, timeline or process with a simple diagram that moves between steps. |

Ask for changes in the chat ("make card 3 shorter", "add the light reactions to the map"); the agent edits only what you asked for. The small number next to an object's title is a quality score from Mnemo's checks (duplicates, answers leaking into questions, …).

## 4. Review

- **Desktop:** open a deck and click **Study N due**, or **Review** in the sidebar for everything due. `Space` shows the answer, `1`–`4` grade it (Again, Hard, Good, Easy), `T` asks the tutor, `Esc` leaves.
- **Phone:** tap to reveal, **swipe right** for "Got it", **swipe left** for "Again", or use the buttons.
- **Tutor:** after "Again", the tutor explains the card in two or three sentences, using the source it came from, and asks a follow-up question. Nothing of this is stored.
- Scheduling is FSRS: cards you know come back later, cards you miss come back soon. New cards are limited per day.
- When you're done, **Practice weak spots** asks the agent for a short session on what you miss most.

## 5. Exams

- **Study plan:** on **Stats**, click **Plan for an exam**, set the date and pick the decks and vocabulary lists it covers. Mnemo spreads the new cards so they're all introduced a few days before the exam, then focuses on reviews and aims for higher recall as the date gets close. Stats shows the countdown, today's target and a warning when the plan is too much (for example, over 60 new cards a day).
- **Exam simulation:** **Stats → Simulate an exam**. Pick the workspace, the time and how many questions of each kind (flashcards, quiz, vocabulary, put in order, math), and the grading scale (German 1–6, A–F or percent). It's timed and has no hints. Afterwards you compare your free-text flashcard answers with the solutions yourself; the rest is graded automatically. You get a grade estimate, your weak topics and **Practice these**. Results show up on Stats.
- **Feynman mode:** click **Explain it** in the chat (or on a review card after revealing it) and explain the topic in your own words, typed or spoken (**Speak**, in browsers with speech recognition). Your agent compares it with your sources and lists what you covered, what's missing and what's not quite right. **Make cards for the gaps** asks the agent for flashcards on what you missed.
- **Often confused with:** when a wrong typed answer is another item's answer (say "meiosis" on the mitosis card), Mnemo notes the pair. After three mix-ups both items show "Often confused with …", and Mnemo suggests a comparison card.

## 6. Stats

**Stats** shows your streak, what's due, how many cards you reviewed today, retention over 30 days, a 12-week heatmap and the next 7 days. Click a workspace to review just that one.

## 7. Export

Open an object and click **Export**:

- **Decks and vocabulary:** Anki deck (`.apkg`, with your schedule, so you can continue in Anki) or printable cards (PDF, fronts and mirrored backs for double-sided printing; flip on the long edge).
- **Sheets, mind maps, quizzes:** PDF (quizzes get an answer key on the last page).

Re-importing an updated Anki export into Anki updates the notes instead of duplicating them.

## 8. Phone and other computers

Open the HTTPS homeserver address on your phone and choose **Add to Home Screen** in the browser. The computer running Mnemo must be on. [Remote access](remote-access.md)

## 9. Your data

Everything is in the data folder:

```
~/Documents/Mnemo Data/
  mnemo.db                       review history, schedules, stats, search index
  settings.json, remote.json     providers (API keys), remote access
  workspaces/<name>/
    plan.json                    study plan (exam date, covered decks)
    objects/<id>.json            one learning object per file
    sources/<id>/                original file, extracted.md, chunks.json
    chats/<id>.jsonl             chat transcripts
```

You can edit object files by hand; Mnemo notices and updates the open app. Back up the folder to back up everything. To sync between computers, see [remote-access.md](remote-access.md#syncing-your-data-folder-syncthing-nextcloud).
