# Tiramisu — brief for the Claude Code session

Read `CLAUDE.md` first (the vision and how Adil works). Then this. It says what Tiramisu has to do, how it is built underneath, how uploads become study material, and how to split `app.js` (4,956 lines, one function) without breaking anything.

This is not a feature roadmap. Which feature gets built when is decided with Adil, one at a time, after the split.

---

## 0. Rules for this session

1. **No build step.** Plain JS on GitHub Pages: native ES modules (`<script type="module">`), `import()` for anything lazy. Every external library (ts-fsrs, pdf.js, JSZip, pdf-lib, MiniSearch, anything later) is a browser-ready ESM or UMD bundle committed in `vendor/<name>/`, like `vendor/katex` and `vendor/supabase`, and imported by relative path (`import { fsrs } from '../../vendor/ts-fsrs/index.mjs'`). No bare specifiers (`from 'ts-fsrs'`), no import maps pointing at a CDN. Only Desmos stays remote, loaded on first use.
2. **The split changes no behaviour.** The site must load and work after every commit. If a commit breaks something, revert it; don't patch on top.
3. **One move per commit.**
4. **Map first.** Before moving code, write `MAP.md`: every function and every top-level `let`/`var` in `app.js` → its target module (section 6). Show it to Adil and wait for an OK.
5. **Delete before you move** (section 6, step 2).
6. **No new features inside a split commit.** Features get their own commits and their own module under `src/`.
7. **Tools never call each other.** They read and write the World and You (section 2). If two tools seem to need a direct call, the missing piece belongs in World, You or a shared mechanism.

---

## 1. What Tiramisu has to do

These ten situations are the acceptance test for every design choice below. If a choice breaks one of them, the choice is wrong.

1. **Upload.** Adil drops a TSA paper and its answer key (or a .docx test, or a .pptx deck). Every question comes out as text, figures as images, each linked to the place it came from; answers matched; CT/PS type set. He does nothing else.
2. **The next upload.** A week-2 History chapter mentions Abylai again. It doesn't create a second Abylai; it adds to what week 1 made, and the ЕНТ questions about him now lead to both passages. Two *different* people with the same name (Abulkhair 1428–1468 and Abulkhair khan 1718–1748) stay apart.
3. **A lazy note.** On Q14 he writes "radius, not diameter" and stars it. He never files it. It shows up on the next question that tests the same thing and on that formula card.
4. **A mistake.** He misses Q14 in a set. One key logs it, it comes back on schedule, and drills, Me and the picker all change — with no "set → drill" code anywhere.
5. **A tool added later** (say a History "Before or after?" drill). On day one it uses the events, dates and history that already exist.
6. **Mock.** 30-question NUET set, pencil-only. He crosses out B with the pen, time runs out on Q27, he finishes it as overtime. Blind Review writes in the second colour without touching first-pass ink; Reveal shows W→R and R→W. Panic fills in the last minute count for the mock score only.
7. **Theme drill.** √72: writing `2√18` with the pen gives "simplify further"; `6√2` moves on with no Enter. A miss comes back inside the round but does not go into FSRS.
8. **PDF on iPad.** A 20-page paper: he covers the answer key and writes in the margins. Zooming keeps the covers exactly over the answers; Safari doesn't run out of memory.
9. **Room.** A friend solves the same question blind; afterwards their sheet slides in next to his. His personal board is untouched; his undo never removes their strokes.
10. **History from zero.** He reads a period with no test, writes on it, hides it, writes down what he remembers, checks it in the second colour.

### Rulings already made

- **Tool vs mentor.** Material that sits on a question or topic and that he opens when he chooses is a tool: worked and faded examples in Study, solutions, why an option is wrong, the argument structure after Reveal. Anything that interrupts while he's solving, or works something out about him and pushes it at him, is a mentor and doesn't get built.
- **Hints while solving:** optional, only in Practice/Learn. Locked in Sets and Exam.
- **Dropped:** Name-the-Type rounds, Booklet Margin.
- **Delete:** `supabase/functions/ai-tutor` (unused, and it's a mentor).
- **Cosmetics:** existing warmth stays as it is (Fredoka, sticker look, Pusheen/Korilakkuma, crumble, sleepy cursors). New cosmetics (more cursors, flavour themes, confetti, high-five) are deferred.
- **Questions are stored as text.** Editing PDFs (covering answers, writing on pages) is a separate PDF Desk feature, not how questions are shown.

---

## 2. The shape: World, You, Desk, Tools

- **World** — everything uploaded and everything made from it, as typed objects with typed links: sources, pages, passages, questions, context blocks, figures, tables, people, events, places, terms, topics, skills, formula cards, notes, ink. Uploads add to the World; they never replace it.
- **You** — an append-only log of what Adil did (picks, changes, times, strokes, reviews, logs) and the models computed from it (memory per item, skill estimates, speed). Every number shown anywhere can be opened down to the log entries behind it.
- **Desk** — the board, ink and layouts. It shows whatever World object is open (a question, a PDF page, a topic, a study page). It knows nothing about sets, exams or rooms.
- **Tools** — sets, drills, review, study, Me, PDF Desk, ingest, rooms. Each reads World + You, draws on the Desk, and writes back events and objects. They never call each other.

### Five shared mechanisms

Most planned features are settings of these. Build each once, properly.

| | Mechanism | Used by |
|---|---|---|
| M1 | Work with the answer hidden → reveal → second pass | Blind Review, end-of-set reveal, mistake rewind, prompted blurting check, hide options, occlusion (hide all, guess one), blind rivalry, first try vs redo |
| M2 | One object shown in many places | lazy notes, "my mistakes on this card", topic scraps, sketch shelf, desk pins |
| M3 | A mask on a surface | PDF redact, mask pen, occlusion boxes, options flap, ghost-out |
| M4 | Items generated around a skill | theme drills, twins, genetics crosses, chronology drills, 1v1 sprints |
| M5 | Record what happened, show it on the thing | error log, W→R, tab-away, crossed-out right answer, overtime, replay, stuck pin, time per question |

Cold sets and pre-questions are **question-selection rules**, not M1.

---

## 3. Five decisions (researched; see the chat for sources)

### D1. What a "thing" is — fixed kinds + typed links; screens show things, they don't own them

Researched against Heptabase (whiteboards don't own cards), MarginNote (one excerpt = highlight + mind-map node + flashcard), Anki (notes vs cards), Notion (multi-parent references caused ambiguity → single parent), RemNote (one generic node type → complexity complaints), tldraw (validated records + schema migrations).

Every record:

```js
{
  id: "q:tsa-oxford-2016-s1-14",   // permanent, never reused; CI fails on duplicates
  kind: "question",                 // see list below
  v: 1,                             // bumped on edit; history keys on id
  origin: { source: "src:<sha256>", place: { page: 11, box: [x0, y0, x1, y1] } },  // ONE origin
  props: { ... },                   // kind-specific
  provenance: { by: "ingest" | "rule" | "ai" | "user", upload: "up:…", reason: "…" }
}
```

- **Kinds (start with these):** `source`, `page`, `passage`, `question`, `context` (shared stimulus for several questions), `figure`, `table`, `person`, `event`, `place`, `term`, `topic`, `skill`, `card` (formula card), `note`, `attempt`, `ink`, `mask`.
- **One origin, many places** (Notion's lesson + Heptabase's). Ink and notes have one origin but appear wherever their links point.
- **Content vs review items** (Anki's lesson): FSRS state lives on review items keyed by `itemId`, which point at content. A passage can produce several review items; siblings are buried together.
- **Links** are records too: `{ from, rel, to, provenance }`. Start with: `from_source`, `figure_of`, `in_context`, `tests_type`, `tests_skill`, `about` (question/passage → person/event/place), `explains` (note → option), `same_as` (merged duplicates), `on` (ink/note/mask → surface).
- **Location is kept for every object, in the source's own coordinates**: PDF = page + box as fractions of the page; .docx = paragraph index range; .pptx = slide + shape id. This is the source of truth for the check screen and PDF Desk.
- **Dates have a kind.** `{ text: "1771–1781", kind: "life" | "reign" | "event" | "active" | "unknown", from, to }`. The tests proved this matters: Abylai's portraits say 1711–1781 (life) and 1771–1781 (reign); Bukhgolts' 1715–1716 is an expedition. Treating them as plain numbers split one person into two.

**Question props:**

```js
{
  text: "…",                        // stem, text + LaTeX
  options: { A: "…", B: "…" },      // any count; or option_images: { A: {page, box}, … } for picture options
  answer: "C" | ["A","D"] | "1-B,2-C,3-A" | "0.5",
  type: "single" | "multi" | "matching" | "gridin" | "written",
  matching: { items: [{k:"1", text}], targets: [{k:"A", text}] },   // only for matching
  context: "ctx:…",                 // shared stimulus, or null
  tables: [[["cell", …], …]],       // real tables, placed in text as [[table:0]]
  lang: "en" | "ru" | "kk",
  flags: ["…"],                     // what the check screen must show a human
  text_from: "layer" | "vision" | "user",   // where `text` came from
  verified: false                   // true once a human accepted it on the check screen
}
```

**Display rule for transcribed questions.** A question whose `text_from` is `"vision"` is shown as **the original crop from `origin.place`** (and `option_images` crops if any) whenever `verified` is false or `flags.length > 0`. The transcribed text is still stored and used for search, links, drills and export, but the card shows the picture, so a vision typo never breaks a math problem. Once verified with no flags, the text is shown and the crop stays one click away. Questions from a text layer (`text_from: "layer"`) show text, and show the crop next to it while they have flags.

Notes found inside an uploaded test (explanations under options) are **not** question text. They become `note` objects linked `explains → option`, shown only after Reveal.

### D2. Where "what you did" lives — an append-only log + normal state records

Researched against xAPI learning records (actor–verb–object + result + context), event-sourcing failure reports (whole-system event sourcing is a known anti-pattern; old events break when schemas change), and Knewton (black-box analytics weren't trusted).

```js
{ id, t /* ms */, verb, object /* itemId or objectId */, set?, attempt?, result?, data }
```

Start with verbs: `set.start`, `set.end`, `q.open`, `q.pick`, `q.change`, `q.flag`, `q.fill` (panic fill), `q.crossout`, `tab.away`, `tab.back`, `stroke.start`, `stroke.end`, `review.grade`, `log.add`, `drill.answer`.

- The log is for analytics and history. Current state (boards, objects, FSRS state) is stored as normal records, not rebuilt from the log.
- Every log entry has a schema version.
- Written by `src/you/record.js`, one record per device per day (`log:<device>:<day>`) in the synced store, so two devices never overwrite each other. `q.pick` = a checked answer (`data.ms`, `data.n` = which go on that visit, `attempt` = which visit), `q.open` = time on a question left unanswered.
- Every number on Me is computed from log entries the user can open.
- Panic fills: a pick that is both fast and in the last 1–2 minutes of a section, or made with a "fill the rest" button, is `q.fill`. It counts for the mock score and nothing else.

### D3. Who makes links — actions + rules propose, AI decides, the user sees what changed

Researched against Math Academy (a hand-built knowledge graph cost about a month of 8-hour days for one link type), Obsidian (untyped links become useless as notes grow), Karpathy's LLM-wiki pattern (sources never change; the AI builds and maintains linked pages and is checked one upload at a time).

1. **Actions make links for free.** A note written on Q14 is linked to Q14 and to Q14's skills.
2. **Rules propose candidates.** Name normalisation (Kazakh ↔ Russian letters), dates, positions. Embeddings help find candidates across languages and spellings (Абылай / Абылай-хан / Ablai).
3. **AI decides**, with a reason, and may answer "not a person". Every AI link records `provenance: { by: "ai", reason, upload }`.
4. **Each upload is one undoable unit**, and after it the user sees what was added, linked and merged.
5. **Hand-linking only as correction.**

Why rules can't decide alone (measured on the RU/KZ files): 77 links right (2 by luck), 16 wrong, 18 undecided, 9 missed. Rules got the hard traps right (two Abulkhairs, two Zhangirs, Чокай/Шоқай) and failed on ordinary words ("стал" → Stalin, "петроглифтер" → Peter I), patronymics, and dates that belonged to other events.

**Gate:** the AI model used at upload must pass `tools/bench/people-linking-ru-kz.json` (43 cases) before it is trusted. The JSON contains text from Adil's own files: it is **local only** (in `.gitignore`), never committed, because the repo is served publicly by GitHub Pages. `score.mjs` is committed. Run `node tools/bench/score.mjs tools/bench/people-linking-ru-kz.json answers.json`. The benchmark's expected answers were written by Claude and should be spot-checked by Adil.

### D4. How it syncs — local store + change queue + server order, last write per property wins

Researched against Linear (local object graph in IndexedDB, transaction queue, server assigns increasing sync ids), Notion (operations batched into transactions, applied locally first), Figma (server keeps the latest value per property per object), Logseq (two sources of truth — Markdown files and a database — led to years of pain).

- **One canonical store.** Today the code has several truths patched together at boot: `data/q_*.js`, the NUET bank in IndexedDB, plus `CARD_MAP_OLD`, `FORMULA_OVERRIDES`, `CARD_LINK_FIX`. These become one World store; the old ids map through `same_as` links or migrations.
- Changes go to a local queue first, then to Supabase, which orders them.
- Yjs only if shared room ink proves it's needed.

### D5. Scale — small catalog in memory, bodies on demand, binaries in OPFS

Target: 250+ PDFs, about 10,000 objects.

- **Always in memory:** a catalog of ids, kinds, tags and the reverse link index ("what links to X").
- **Loaded when opened:** question text, page text, ink — from IndexedDB.
- **Big files:** PDFs, figures and portraits in OPFS, named by sha256.
- **Facts:** Safari has OPFS since 16.4; the fast `createSyncAccessHandle` only works inside a Worker. IndexedDB in Safari has some instability when a tab wakes from background (laptop sleep). Safari deletes all site storage after 7 days of inactivity → `navigator.storage.persist()` and a real backup.

### The ink model

Every stroke has four separate properties (one "role" field can't express a Blind Review pass on a redo inside a room):

- **surface** — what it's on and in which coordinates: `card` (question card), `page_norm` (PDF page, fractions of the page), `study` (a study page), `world` (open canvas)
- **attempt** — first try, redo #1, redo #2 (separate records, so "first try vs redo" is a comparison of two attempts)
- **pass** — first pass, Blind Review, check after recall
- **owner/visibility** — mine, the room's, a friend's sheet

Stroke: `{ id, tool, color, w, surface, attempt, pass, owner, pts: [[x, y, pressure, t]] }`. Per-point `t` is required (replay, time per question).

Masks (PDF covers, occlusion boxes, options flap) are not ink: `mask` objects on a surface. Generated drill items are thrown away after the round; only the skill and the log entries are kept.

---

## 4. Ingest spec

### Stages

1. **Receive** — hash the file (sha256), skip exact duplicates, store the original in OPFS.
2. **Extract** — per format, below. Always keep each object's location in the source.
3. **Structure** — questions, context blocks, notes, tables, figures, people/events from captions and material.
4. **Link** — D3: rules propose, AI decides.
5. **Check screen** — the original crop next to what was stored, with every flag. Nothing is fixed silently.
6. **Commit** — the whole upload as one undoable unit.

### .pdf with a text layer (pdf.js `getTextContent` + operator list)

Measured on TSA Oxford 2016 Section 1 (41 pages) with plain code, no AI: **50/50 questions, 50/50 answers from the key page, 33 clean, 25 CT types set from the question wording.** Required behaviour:

- **Layout is relative, not fixed.** Inside one paper, Q14's number was glued to its first line and Q26 used a different indent. Find question numbers as bold integers at the left margin in sequence; split a number glued to text.
- **Options:** bold single letters A–E anywhere in the question area (they can sit in a grid). Option text = text on the letter's row and below it, in the letter's column.
- **Tables** (found by ruling lines) become real tables and leave the question text; put `[[table:k]]` where they were. Graphics inside a table are not figures.
- **Figures:** graphics and non-body text, grouped by vertical gaps, so a figure above the question text and picture options below it become separate crops.
- **Picture options** (cube nets, tiles, containers): one crop per letter cell, letter included → `option_images`.
- **Answer key:** a page with "Answer key" / "Correct Answer" and number–letter pairs.
- **Superscripts:** from font flags (m³ was lost without this).
- **A question spans pages** only if the next page actually has content for it.
- **Known small losses to flag:** table footnotes merged into one line, two-row table headers.
- **Type tags:** CT types from the question wording (main conclusion, drawing a conclusion, assumption, strengthen/weaken, flaw, matching arguments, principle). PS subtypes need AI.

### .pdf without text (scans, OneNote exports, screenshots)

Measured on Adil's SAT circles export: every question is a screenshot; his own red ink is stored separately as vector strokes.

- Question crops come from the page **images only**, so his ink is left out. (His ink is data too: it shows what he circled.)
- **Plain OCR is not used for math.** Tesseract kept the English and broke almost every fraction, power and π (`cos 565π/6` → `cos 8"`, `199/2` → `499`, `9π` → `97`).
- A **vision model** transcribes each crop to text + LaTeX. On 8 questions this matched all 47 math pieces of the existing bank (caveat: that bank was typed by Claude too).
- Every transcribed question gets `text_from: "vision"`, `verified: false`, and its crop box in `origin.place`. It is shown as the crop until verified (D1 display rule).
- If there is no answer key, flag it.

### .docx (unzip with JSZip; read `word/document.xml`, `numbering.xml`, `word/media`, rels)

Measured on a Kazakh ҰБТ History test: **20/20 questions, 20/20 answers, 2 matching questions, 2 context blocks.**

- **Numbering:** question numbers may be typed text (this file) or Word auto-numbering (`w:numPr` → `numbering.xml`), in which case "1." is not in the text. Handle both.
- **Options:** `A)`…`D)` and Cyrillic `А)`…`Д)`. **Normalise Cyrillic А/В/С/Д to Latin A/B/C/D everywhere**, including the answer key, which mixes both.
- **Answer key line:** a paragraph with 10+ `number.letter` pairs.
- **Notes glued to options** become `note` objects (D1): split at the first dash that isn't between two digits (keep `1905-1914`) and isn't a matching pair (keep `1-B`). Also split `“Name”text` after the closing quote. Flag an option 3× longer than its siblings — it probably carries a note.
- **Notes glued into the question** ("Туған жері: …", "(…) — …") can give the answer away: flag them. Splitting them off needs AI or a human.
- **Context blocks:** `Контекст N:` starts a shared stimulus; the following questions belong to it until the next block.
- **Matching questions:** left items `1.`, `2.`, `3.`; right items `А.`/`A.`, `В.`, `С.`; options are mappings like `1-B,2-C,3-A`. Repair missing commas (`2-C3-B`) and flag the repair.
- **Answer markers** in other files may be bold, highlight or colour on the right option: read run formatting.
- Embedded images → figures; `w:tbl` → tables.

### .pptx (unzip; read `ppt/slides/slideN.xml`, rels, `ppt/media`, `ppt/notesSlides`)

Measured on a portrait deck: **219 captioned photos → 200 people after merging duplicates.**

- **Pair each caption with the picture whose rectangle contains the caption's centre** (`a:off` / `a:ext`).
- **Parse "Name (dates)" at the LAST " ("** — names can contain brackets ("Иван IV (Грозный) (1547-1584)").
- **Flag broken captions** ("Тауке хан (1680-1715 (18)"): a bracket or digit inside the name.
- **Merge duplicates** only for the same person with compatible dates (Abylai 1711–1781 + 1771–1781, Kenesary 1802–1847 + 1841–1847). Same name with incompatible dates = different people (Жангир хан 1823–1845 vs Салқам Жангир хан 1628–1652).
- Slide text without a picture → passages. Speaker notes → passages. `a:tbl` → tables.

### Images (.png, .jpg, pasted screenshots)

The no-text PDF path: vision model per crop, flags, check screen.

### Where AI is called at upload

PS subtypes and topics; transcribing image-only questions; splitting notes out of question text; deciding links (D3). All of it goes through a Supabase Edge Function (no key in the client), is cached by file sha256, and is gated by the benchmark.

---

## 5. Contracts to write before moving code

Write these as real JS objects with JSDoc, plus a `validate()` that CI runs:

- `world/schema.js` — record, link, question props, dates with kind (section 3, D1)
- `you/log.js` — log entry and verbs (D2)
- `desk/board.js` — board API and stroke format (ink model)
- `core/profiles.js` — exam profiles. NUET: 2 sections × 30, 120 min, 2:00 per question, 5 options, paper, no calculator, `negativeMarking: false` (no penalty for wrong answers: confirmed in the NUET research in Adil's chat, and the TSA paper the CT/PS section follows says the same). The break between sections stays `null` until checked against the official spec. Every limit is read from the profile; no `if (exam === "nuet")` anywhere else.

---

## 6. Splitting `app.js`

### What's there now

One IIFE with sections: settings (35), helpers (94), IndexedDB (122), state (152), Supabase + multiplayer (199–886), question loading (886), camera/pan (1064), diagram scale + linked ink (1239), drawing engine (1270), smart snap (1425), math in text (1832), coordinate grid (1960), geometry marks (2021), lasso (2055), shortcut sheet (2171), first-use tips (2249), touch/iPad (2520), feelings/reactions/replay (2652), text tool + quick calc (2864), Desmos snapshot (3106), on-board widgets (3185), drawer (3490), NUET photo bank (3544), photos/peek/solo (3747), export PNG (3853), zen (3898), save/load (3907), settings modal (3955), room modal (4023), shortcuts (4044), boot (4092) and many small blocks after it (menus, cursors, timer, follow, shake, cursor styles, scribble erase, Telegram stickers, feel).

Everything hangs off the open question: `currentQ()` = `QUESTIONS[currentIndex]`; ink is one `objects` array saved by `workspaceKey(qId)` per room + question; progress is one localStorage key; multiplayer edits `objects` directly (the hardest part to move).

### Target layout

`lazy` = loaded with `import()` on first use.

```
src/
  main.js            boot only
  core/              bus (UI events only), store, db (IndexedDB + OPFS via Worker), errors, flags, version, profiles, time
  world/             schema, catalog + reverse index, objects (load bodies on demand), links, migrations (old ids → new)
  you/               log, fsrs (ts-fsrs, lazy), models (computed from the log)
  desk/              board API, canvas (static + live layer), input, strokes, undo, gestures, snap, scribble, eraser,
                     highlighter, text, grid, toolcircle, masks, layouts/ (workspace, split-passage, diagram-recall)
  mech/              M1 reveal, M2 places, M3 masks, M4 generators, M5 records
  features/          lazy: sets, drills, review, study, me, pdfdesk, ingest (pdf, docx, pptx, image, check screen), room
  ui/                shell, [Exam ⌄] switcher, windows, settings, picker, palette (lazy), admin editor (lazy)
tools/               Node scripts for CI (not shipped): check.mjs, check_cards.js, bench/
```

Don't create an empty file for something that doesn't exist yet.

### Steps

1. **Baseline:** git repo on GitHub, tag `v29-baseline`. Before the first commit, check `git status` against `.gitignore`: his PDFs, photos, `_backup_*`, `_to_delete/`, `*.bak-*`, `Claude outputs/` and `tools/bench/*.json` must not be in it. Everything committed is public on GitHub Pages.
2. **Delete leftovers**, one group per commit:
   - phone UI (`isPhone`, `#toolsSheet`, `#phoneMoreTools`, `#qCollapseBtn`, `@media (max-width:640px)`)
   - geometry marks (`rightMark`, `tick`, `tick2`, `angleArc`)
   - figure zoom (`#diagMinusBtn`, `#diagPlusBtn`, `#diagResetBtn`, then `.q-diagram-bar`). **Keep `#diagCopyBtn`** ("⧉ Copy", `index.html` ~707, handler `app.js` ~2138: copies the question figure onto the board). It lives inside `.q-diagram-bar`, so in the same commit move it out to stand on its own next to the figure, keeping `hide-in-zen` and its handler. Deleting it would remove a working feature, which rule 2 forbids. Also update the `.q-diagram-bar` selectors in `app.js` (~1089, ~1095, ~2530) and its CSS (`index.html` ~40–42, ~186, ~314–316); grep for any others.
   - `#peekWindow`
   - the overridden Inter-era CSS
   - `supabase/functions/ai-tutor`
3. **Supabase security fix**, all in one commit + one migration, deployed together:
   - `question_assets`: owner-only writes.
   - `desmos-images` bucket private, owner-only write/delete, **and at the same time** change pasted-image loading in `app.js` (~3785–3787, `handlePastedFile`): after `upload(fname, …)`, store the **path** `fname` instead of `getPublicUrl(fname)`, and resolve it to an image with `createSignedUrl(fname, ttl)` when the board loads or draws it (cache the URL until it expires; re-sign on a 400/403). Boards saved earlier hold full public URLs: map them back to paths (the part after `/desmos-images/`) when loading.
   - Never flip the bucket before this code change is live, or every pasted image breaks.
   - Test: paste an image, reload, open the board on a second device, check the image shows; check a logged-out request to the old public URL fails.
4. **Write `MAP.md`** (every function and global → module). Wait for Adil's OK.
5. **Write the contracts** (section 5) and `tools/check.mjs` + a GitHub Action.
6. **Move leaf code first:** helpers, errors, version, flags, settings.
7. **Move the World side:** question loading, cards, NUET bank → `world/` behind the catalog. Old banks load through it unchanged; run `validate()` and list the failures.
8. **Move the Desk** behind the board API. Ink keeps working on question cards first; other surfaces come later.
9. **Move sync** (Supabase client, auth). The signed-URL helper from step 3 moves with it.
10. **Move room code** to `features/room/` and make it lazy. Fix room boards to `(room_code, question_id)` while doing it.
11. **Move UI** (shell, settings, picker, windows). `app.js` should now be gone or under ~100 lines.
12. **Test pass** on laptop Chrome and iPad Safari.

---

## 7. Checks

**Automatic** (`tools/check.mjs`, in CI):
- every file passes `node --check`
- every import resolves
- every bank passes `validate()`
- no duplicate ids
- `tools/check_cards.js` passes

**By hand, after every step (2 minutes):**
- the site loads with no console errors
- open a question, draw, erase, scribble-erase, undo, reload — the ink is still there
- pick an answer, check it, open formula cards
- open Desmos (SAT profile)
- join a room, draw, leave (from step 10 on)

**Benchmark** (not in CI; run whenever the upload model or its prompt changes):
`node tools/bench/score.mjs tools/bench/people-linking-ru-kz.json answers.json` — 43 cases (16 wrong links, 18 undecided, 9 missed). `--expected` instead of an answers file must print 43/43.

---

## 8. Not measured yet

- Memory and startup time on iPad with about 10,000 objects.
- A real cheap model on the 43-case benchmark.
- Duplicate questions across different TSA years.
