# Tiramisu — read this first, every session

This file is the vision. `ARCHITECTURE.md` is how it's built. If you only skim one, skim this one, then open the architecture section you need.

Owner: **Adil** (GitHub Dafypig228). Repo: `Dafypig228/Tiramisu` (the folder on his laptop is `satwhiteboard`). Plain JS, GitHub Pages + Supabase. He builds it for himself first; friends use it too.

---

## 0. Context & reading rules

Adil shouldn't have to say this every session.

**Big files: grep, then read a slice.** `app.js` (~4.7k lines), `index.html` (~1k), `ARCHITECTURE.md`, `MAP.md`. Find the section or the symbol first (`grep -n`), then read it with an offset and a limit. Never read one of them whole unless the task really is the whole file.

**Catching up at the start of a session**, without being asked:
1. `git log --oneline -20` — what changed last, newest first.
2. The top comment of the `src/` file you're about to touch. It says what the module does and what it must not do.
3. Only when continuing the `app.js` split: the current step in `ARCHITECTURE.md` §6 and that module's section of `MAP.md`.

That's enough. Don't re-read the vision or re-derive the plan.

**On compaction, keep:** what's being built and what's left in it, the latest commit, the decisions still open, and whether the checks and the by-hand test pass last ran clean.

---

## 1. What Tiramisu is

An exam-prep **desk**: a whiteboard where he solves with ink, sitting on top of **one growing world of everything he has uploaded**, with real exam mechanics around it.

Nobody else has all three together. Context tools (NotebookLM and similar) stop at reading and generic quizzes. Exam tools (Bluebook, UWorld, prep sites) run on fixed hand-made banks. Canvas tools (FigJam, Goodnotes) know nothing about the material. Tiramisu is all three, and the three share one data layer.

**Exams, in order:** NUET (Feb 2027, first and most urgent), ЕНТ in parallel, then CSCA and SAT. **Subjects:** math and NUET Critical Thinking/Problem Solving now; History, Biology, Physics, Chemistry and more later. Material is RU, KZ and EN.

**Devices:** laptop first. iPad must work. Phone: no new work at all.

---

## 2. The problems it exists to fix (his words)

These are the sentences that define the project. When a design doesn't answer one of them, it's the wrong design.

- **"It deletes half of a world."** Uploading a file currently creates isolated questions. But uploads are often *material* (a History chapter, a portrait deck). New material must add to what's there, link to older questions and people, and never create a second copy of something that exists. "What I need is to website have context."
- **"Tools are not working with each other."** Anki-style cards, the Me page, drills: each does its job, but alone. Harmony means they're wired together underneath (one mistake changes drills, Me and the picker with no code linking those tools), **not** forced workflows ("first warm-up, then set, then forced review" — he rejected that as annoying) and **not** primitive connections like a "related" button ("these are the most primitive connections that should be done anyway").
- **"Humans are really lazy creatures."** Notes, tags, links he'd have to maintain will "just exist" and rot. Nothing may depend on him filing, tagging, organising or fixing. A note written on Q14 is filed by being written on Q14. Upload = drop the file; he does nothing else ("I don't wanna do something myself. I just wanna upload it, just as every other user").
- **"It only does what I added."** The site is constrained to features. It should work on whatever he drops on it.
- **"You only applied functions from math remade for these subjects."** In math one question is the whole world. In History a question is not the world; the period, people, places and causes are. Each subject gets designs native to it, found by research, not math features reskinned.
- **"I absolutely hate how most prep websites make their dashboard and home page."** Generic, identical, sloppy. No stock dashboards. Analytics must be real ("not just good at this, bad at this") and every number must open down to what produced it.

The ten concrete situations in `ARCHITECTURE.md` §1 are the acceptance test for all of this.

---

## 3. Hard rules

1. **A tool, not a mentor.** Material that sits on a question or topic and that he opens by choice is a tool: worked and faded examples in Study, solutions, why an option is wrong, the CT argument structure after Reveal. Anything that interrupts while he's solving, or works something out about him and pushes it at him, is a mentor and doesn't get built. Hints while solving: optional, Practice/Learn only, locked in Sets and Exam.
2. **No cheats.** Nothing solves for him (handwriting auto-solve rejected) and nothing checks his work line by line. He has to find his own mistakes.
3. **Nothing distracting.** Cool is fine; distracting is not. Cursor pets, logo faces, easter eggs: rejected. Solo mode has no confetti, streak banners or friend-style toasts.
4. **Ink speed matters most.** The board is the core. Never add work to the stroke path. Scribble erase is "GOD TIER"; don't regress it.
5. **Laptop first, iPad needed, no phone.**
6. **Questions are stored as text** (with LaTeX), not images of text. Exception: an image-only source shows its original crop until the transcription is verified (`ARCHITECTURE.md` D1), so a vision typo never breaks a math problem.
7. **Zero maintenance for him.** If a feature needs him to tag, file or fix things to keep working, it's wrong.
8. **No stock dashboards, no generic UI.**
9. **Every feature gets built well once.** "We WILL NOT add something just because we don't have it. We WILL add things that work in the ecosystem in harmony."

---

## 4. Look and feel

- **Keep the existing look**: Fredoka, cream/cocoa, sticker outlines and offset shadows, the tilted chip, Pusheen/Korilakkuma, crumble, sleepy cursors. Friends loved the custom cursors and stickers.
- **"Tiramisu" = the dessert's colours and feel** (white, brown, yellowish; something everyone loves). Not "creamy" (don't overcream it), not bittersweet/dark mode, not jars, glasses, bakery or packaging references, not cake gimmicks bolted on. "Tiramisu is a fucking tiramisu."
- A "textbook" redesign was tried and rejected: "there's no tiramisu in it."
- Accepted visual direction: cream slabs with outline instead of black slabs, matte cocoa outlines, soft inner highlight on boxes, soft layered shadow under the kept offset shadow, squircle corners. A second round stacked on top was "overmade."
- Motion: soft squash on press, no rebound, no shake (a wrong answer sinks softly), calm while solving, one lift at the end of a set, piano-like timer chime.
- New cosmetics (flavour themes, more cursors, confetti, high-five) are deferred until the core works. Existing warmth stays.

---

## 5. How to work with Adil

**Talking**
- Plain, concrete, point by point. Deadpan; no hype, no inflated framing. Abstract summaries read to him as "blurred" and he rejects them.
- Give him things he can argue with. He argues back; that's the process, not a problem.
- Don't override what he said with your assumptions. Don't impose your structure on his.
- When he's wrong, start from why he thought it. If he still disagrees, change the angle; don't repeat your version.
- He writes casually and in caps when he cares. "Nah" / "no" means rethink, not tweak.

**Designing features** (this is how the whiteboard got good: research every whiteboard, steal the pen-erase and similar tricks, build again)
- **Research first, never invent.** "Without researching you give very strange answers." Find the 2–3 most obsessive tools at that exact micro-job (Zetamac for speed drills, 7Sage for Blind Review, Lichess for mistakes, Anki for memory, MarginNote/LiquidText for reading). Steal the micro-mechanic that makes them feel good in the hand, not their dashboards.
- **Don't trust everything online.** Check claims before building on them. Two past misses from guessing: judging skill from writing pauses ("you can't decide if you're clever at something by the pauses") and FSRS with more than 2 grade buttons ("everyone recommends to use only 2 buttons in anki").
- **Several researched options, then he picks.** Not one solution. Ideas come in rounds of about 5.
- **Build the "v2 model" the first time.** Don't build a weak v1 to throw away.
- When he says "search more", search more. Don't summarise instead.
- **No build-order or roadmap documents.** Features are picked with him one at a time.

**He knows the speed:** the current site was built in about 1.5 days with no vision. Don't pad estimates.

---

## 6. Decisions already made (don't re-propose the rejected ones)

**In:** Blind Review in a second ink colour; answers revealed at the end of a set, not per question; small sets (5 by default); W→R / R→W counts; one-key error log that also takes slow or lucky questions; FSRS (via ts-fsrs) on all reviewable material, not just wrong questions; theme drills (√72 → 6√2, LCM/HCF, fast arithmetic, history equivalents) — answers written with the pen and read by the site, misses return inside the round; cold sets and pre-questions as selection rules; twin questions; "same trap twice"; crossed-out-right-answer from a pen stroke; tab-away log; stuck pin; replay at real pace with a scrub bar; first try vs redo side by side; exam profiles driving every limit; NUET pencil-only exam mode; overtime marked; panic fills count for the mock score only; Me page where every number opens down to its questions; lazy notes that follow the thing they're about; PDF Desk (cover answers, write on pages — a separate feature from how questions are stored); Study/Guide view; Print Packet PDF; co-study / rooms; recommendations / Me home; tool circle (marking menu); one gesture rulebook; options that always shuffle (numbers stay ascending, "Neither…" stays last).

**Out:** Name-the-Type rounds; Booklet Margin; an AI tutor (the `ai-tutor` function is deleted); endurance curve; time-vs-result grid; voice recording and webcam; zero-click start; recall-first formula cards; spot-the-planted-slip; separate bubble sheet; time-tinted ink; hold-a-key temporary tools; 1€/perfect-freehand smoothing; geometry-marks tools; scroll zoom over figures; Goodnotes-style zoom window; booklet-sized scratch area; N-of-1 strategy experiments; argument-map layer; confusable pairs; expressive-writing box; manual "wrong cards" fixing; importing his old Telegram log; running checks in WebKit; standalone app window; linking with Academia.

The full list with reasons lives in the chat history he keeps (`chat.md`, outside the repo). If something isn't listed here, ask him rather than assume.

---

## 7. Project rules for code

- **No build step.** Native ES modules on GitHub Pages. Every external library is a browser-ready bundle committed in `vendor/` (like `vendor/katex`, `vendor/supabase`). No bare `import … from 'ts-fsrs'`. Applies to ts-fsrs, pdf.js, JSZip, pdf-lib, MiniSearch and anything later. Only Desmos stays remote. Not true yet: Desmos still loads at page start (`index.html`) and `lottie-web` comes from a CDN (`app.js`, `loadLottie`).
- **No API keys in the client.** AI calls go through a Supabase Edge Function.
- **The repo is served publicly by GitHub Pages.** His PDFs, photos, backups and test-derived files must never be committed (see `.gitignore`). The benchmark `tools/bench/people-linking-ru-kz.json` contains text from his files and is local only.
- **Deleting files** in his folder is off by default; move things to `_to_delete/` and tell him, or ask for delete permission.
- Splitting `app.js` and everything structural: follow `ARCHITECTURE.md` §0 and §6 exactly (map first, one move per commit, no behaviour change). New features don't wait for the split; they go in their own module under `src/`.

---

## 8. Where things are

- `ARCHITECTURE.md` — the ten situations, World / You / Desk / Tools, the five mechanisms (M1–M5), the five data decisions (D1–D5), the ink model, the ingest spec per format with measured results, the contracts, and the `app.js` split.
- `tools/bench/` — the 43-case RU/KZ people-linking benchmark (local only) and `score.mjs`. Any AI model used at upload must pass it.
- `me/` — the Me page (passport, today, diagnostics, drills). Its own document, opened in a frame over the board by `src/you/me.js`; it counts from the log and never makes a number up. `me/js/data.js` is where the numbers come from.
- `src/` — `core/` (accounts, sync, settings, exam profiles), `world/` (banks, NUET, PDF ingest), `you/` (the log), `desk/` (board, ink, solving card, sets, pause menu, tool wheel, PDF Desk), `features/` (drills, PDF upload).
- `tools/check.mjs` — run before every commit; CI runs it too.
- `MAP.md` — the split map (function → module). It lists what is **still** in `app.js`, so a module that has moved out is not in it any more.

**Status:** the split stopped partway through step 8 on 1 Dec 2026. Since then the work has been features. For what's built, trust `git log` and `src/`, not a list here.
