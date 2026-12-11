# StudySync

**Record a class. Get the notes.**

StudySync records a lecture in the browser, transcribes it live, and when the class ends turns the transcript into a
plain-language study summary: topics, key points, assignments with due dates, tasks and a study tip. Due dates flow
into your calendar, and every topic comes with places to learn more.

It also reads your slides and readings, turns every class into flashcards and a practice quiz with a daily spaced
review, and answers questions about your own course material with references.

Everything runs on your own computer. Speech recognition uses [whisper.cpp](https://github.com/ggerganov/whisper.cpp)
and summaries use a local language model through [Ollama](https://ollama.com). No audio, transcript or document
leaves your machine, and no accounts or API keys are needed. The only online requests are the reading lookups you
ask for (they send the topic name only).

---

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [Commands](#commands)
- [Using StudySync](#using-studysync)
- [How it works](#how-it-works)
- [Configuration](#configuration)
- [API reference](#api-reference)
- [Project structure](#project-structure)
- [Troubleshooting](#troubleshooting)
- [Known limitations](#known-limitations)

## Features

- **Live transcript.** Words appear a second or two after they are spoken, with timestamps.
- **Study summary.** Topics, key points, assignments, tasks and a study tip, written when you stop recording. Long and
  short recordings are summarized to a matching length.
- **Subjects.** Every recording is filed under a subject or class (Biology 101, Calculus II…). The sidebar groups
  sessions by subject and is searchable.
- **Continue a session.** Pick up an earlier session; the new recording is added to its transcript and the summary is
  rewritten from the whole thing.
- **Due dates in your calendar.** Written straight into Apple Calendar and kept up to date, an **Upcoming** list in the sidebar, and
  one-click **Add to calendar** (Google Calendar or a `.ics` file) on each assignment.
- **Upload a recording.** Add a voice memo or a lecture video (MP3, M4A, WAV, MP4, MOV…, up to 500 MB). It is
  transcribed in the background with timestamps and progress, then summarized like a live recording.
- **Library.** Add slides, readings and handouts (PDF, PowerPoint, Word, text, Markdown) per subject or attached to a
  session. Each gets an overview, key points, key terms and review questions; open the original any time.
- **Flashcards and quizzes.** One click turns a session or a document into flashcards and a multiple-choice quiz
  with explanations. Export the cards to Anki or Quizlet.
- **Review.** Every flashcard joins a spaced-repetition queue (Leitner boxes: again / good / easy, from 1 day up to
  2 months). The sidebar shows how many are due today.
- **Ask.** Ask questions about one session, one document, or a whole subject. Answers come only from your own
  transcripts, notes and documents, with numbered references to where each fact came from.
- **Study guide.** One page per subject to revise from: the big picture, every topic in the order taught, key terms,
  practice questions and deadlines, written from all of the subject's summaries. Saved, and downloadable as Markdown.
- **Notes.** Your own notes per session, saved automatically and included in Ask and the export.
- **Export.** A session as a Markdown file: summary, your notes and the timestamped transcript.
- **Learn more.** Each topic links to Wikipedia, Khan Academy, YouTube and MIT OpenCourseWare; open a topic to see real
  results from Wikipedia, arXiv and Hacker News (fetched on click, cached for a week).
- **Search everything** with ⌘L (or ⌘K): sessions, transcripts, topics, subjects, deadlines and actions.
- **Light and dark mode**, following your system setting by default.
- **Private by design.** Transcription, summaries and storage all happen locally.

## Quick start

### Requirements

| | |
| --- | --- |
| **OS** | macOS (tested on Apple Silicon). Linux works if you install the same tools with your package manager. |
| **Node.js** | 22.5 or newer (tested on 24). The backend uses the built-in `node:sqlite`. |
| **Tools** | `ffmpeg`, `whisper-cpp` and `ollama`, installed with [Homebrew](https://brew.sh) below. |
| **Memory** | About 9 GB at peak including the OS (the 8B summary model ~6.5 GB, Whisper ~1 GB), so a 16 GB machine is comfortable. |
| **Disk** | About 6 GB for the models. |

### Install and run

```bash
# 1. System tools
brew install ffmpeg whisper-cpp ollama

# 2. JavaScript dependencies (installs the root, backend and frontend in one go)
npm install

# 3. One-time setup: creates the settings files and downloads the models (~5.8 GB)
npm run setup

# 4. Start everything
npm run dev
```

`npm run dev` starts Ollama (unless it is already running), the API on <http://localhost:4000> and the web app on
<http://localhost:3000>, with their logs in one terminal. Press `Ctrl+C` to stop all of them. If Ollama was already
running before (for example from the menu-bar app), it is left running.

Open <http://localhost:3000>, choose **Log in**, then **New recording**, pick a subject and allow the microphone.

`npm run setup` is safe to run again at any time: it checks your tools and only does the steps that are missing.

## Commands

Run these from the repository root.

| Command | What it does |
| --- | --- |
| `npm install` | Installs dependencies for the root, `backend/` and `frontend/` |
| `npm run setup` | Checks tools, creates `backend/.env` and `frontend/.env.local`, downloads the Whisper model, pulls the Ollama model |
| `npm run dev` | Starts Ollama, the API and the web app together |
| `npm run seed` | **Deletes all subjects and sessions** and loads demo data (four subjects, seven sessions) |
| `npm run typecheck` | Type-checks the backend and the frontend |
| `npm run lint` | Lints the frontend |
| `npm test --prefix backend` | Backend unit tests (in-memory database; no models needed) |
| `npm run build` | Builds the backend (`backend/dist`) and a production frontend |

You can still run a single part on its own, for example `npm run dev:backend` or `npm run dev:frontend`.

## Using StudySync

1. **Start a recording.** Click **New recording** (or tap `Ctrl` twice). Choose a subject or create one, and optionally
   name the session; unnamed sessions are named after their topics. To add to an earlier session instead, choose
   **Continue a session**.
2. **Listen.** The transcript fills in on the left while you record.
3. **Stop** (or tap `Ctrl` twice again). The summary is written on the right, usually within 10 to 30 seconds.
4. **Review later.** Open any session from the sidebar to see its transcript and summary again.

### Calendar

Every assignment with a due date becomes an all-day event with a reminder at 9:00 the day before.

- **Apple Calendar (Mac, recommended):** click the calendar icon next to **Upcoming** in the sidebar and choose **Add to
  Apple Calendar** (also in every assignment's **Add to calendar** menu and in the ⌘L search). StudySync creates a
  "StudySync" calendar and writes the due dates straight into it, then keeps it up to date after every class and
  whenever a session is deleted or moved. The first time, macOS asks whether the app running StudySync (Terminal, VS
  Code…) may control Calendar; choose **OK**. If you declined, allow it in *System Settings → Privacy & Security →
  Automation*. The "StudySync" calendar belongs to the app: edits made there are replaced on the next update.
- **Other calendar apps** (Outlook, Thunderbird): subscribe to the feed at <http://localhost:4000/api/calendar.ics>
  (copy it from the same popover). It refreshes about once an hour while StudySync is running.
- **One at a time:** every assignment has **Add to calendar** → a prefilled Google Calendar event or a `.ics` file.
  Use this for Google Calendar, which cannot subscribe to a feed on your own computer.

### Demo data

`npm run seed` replaces everything with sample subjects and sessions, which is handy for trying the interface. It
deletes your existing sessions first.

## How it works

```
Browser ── audio in ~4 s pieces, plus a live preview every second ──▶ POST /api/lessons/:id/chunks
                                                                          │
Backend (Hono) ── ffmpeg ─▶ 16 kHz mono WAV ─▶ whisper.cpp ─▶ transcript lines ─▶ SQLite
                                                                          │
Stop ──▶ POST /api/lessons/:id/finish ─▶ Ollama (qwen3:8b) ─▶ JSON summary ─▶ SQLite ─▶ browser
```

- The browser records audio only and cuts it into short, self-contained pieces. While a piece is being recorded, a
  growing preview of it is sent so words show up quickly; the finished piece replaces the preview.
- The backend converts each piece with ffmpeg and transcribes it with whisper.cpp. The model stays loaded in a
  `whisper-server` process the backend starts (about 1 s per piece instead of ~8 s when it was reloaded every time),
  Silero voice-activity detection skips silence, and Whisper is primed with the subject name and the previous line so
  course terms are spelled consistently across pieces. Finished pieces use beam search; live previews are greedy.
- When you stop, the backend joins the transcript and asks the Ollama model for a summary in a fixed JSON shape,
  validated with Zod. The number of notes scales with how much was said (enforced through the JSON schema), long
  lectures are summarized in parts and combined, and the prompt includes a list of upcoming dates to copy from.
- Documents are read in-process (pdf.js for PDF, mammoth for Word, the slide XML for PowerPoint, including speaker
  notes) and summarized the same way.
- Ask finds the most relevant passages with keyword (BM25) ranking and streams the answer from Ollama.
- Heavy work runs one job at a time, so Whisper and the language model never compete for memory.

### Stack

| Layer | Technology |
| --- | --- |
| Frontend | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4, shadcn/ui on Base UI, TanStack Query |
| Backend | Node.js, Hono, TypeScript (ESM) |
| Database | SQLite through Node's built-in `node:sqlite` (one file: `backend/studysync.db`) |
| Speech to text | whisper.cpp (`whisper-server`) with `ggml-large-v3-turbo-q5_0` and Silero VAD, audio converted by ffmpeg |
| Summaries, study sets, Ask | Ollama running `qwen3:8b` (thinking turned off) |

## Configuration

`npm run setup` creates both settings files from their examples. The defaults match the setup steps, so most people
never need to edit them.

### Backend (`backend/.env`)

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `4000` | API port |
| `HOST` | `127.0.0.1` | Address the API listens on. Only this computer can reach it; `0.0.0.0` shares it on the network |
| `FRONTEND_URL` | `http://localhost:3000` | Origin allowed by CORS |
| `DB_PATH` | `./studysync.db` | SQLite file, relative to `backend/` |
| `WHISPER_BIN` | `whisper-cli` | whisper.cpp command |
| `WHISPER_MODEL_PATH` | `./models/ggml-large-v3-turbo-q5_0.bin` | Whisper model file |
| `FFMPEG_BIN` | `ffmpeg` | ffmpeg command |
| `OLLAMA_URL` | `http://localhost:11434` | Ollama server |
| `WHISPER_VAD_MODEL_PATH` | `./models/ggml-silero-v5.1.2.bin` | Voice-activity model; transcription works without it |
| `WHISPER_SERVER` | `on` | Keep the speech model loaded in `whisper-server` (port `WHISPER_SERVER_PORT`, default 8178); `off` runs `whisper-cli` per piece |
| `WHISPER_LANGUAGE` | `en` | Spoken language, or `auto` to detect it |
| `WHISPER_THREADS` | `8` | CPU threads for Whisper |
| `OLLAMA_MODEL` | `qwen3:8b` | Model used for summaries, study sets and Ask |
| `OLLAMA_TIMEOUT_MS` | `180000` | How long to wait for one model answer before giving up |
| `OLLAMA_NUM_CTX` | `12288` | Context window in tokens |
| `UPLOADS_DIR` | `./uploads` | Where uploaded documents are kept |

### Frontend (`frontend/.env.local`)

| Variable | Default | Description |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000/api` | Where the web app finds the API |

### Choosing models

Trade accuracy for speed without changing code:

- **Speech:** point `WHISPER_MODEL_PATH` at a smaller model such as `ggml-small.en.bin` or `ggml-tiny.en.bin`
  (download them from the [whisper.cpp models page](https://huggingface.co/ggerganov/whisper.cpp)).
- **Summaries:** set `OLLAMA_MODEL` to any model you have pulled with `ollama pull`. `qwen3:8b` is the default
  because it follows the JSON format reliably and writes much fuller notes than 3B models while fitting a 16 GB Mac.
  `llama3.2:3b` is about twice as fast if your machine has 8 GB. Larger models (14B and up) don't fit next to Whisper
  and the browser on 16 GB.
- `npm run dev` starts Ollama with flash attention, an 8-bit context cache and one model at a time, which roughly
  halves the memory the context needs.

## API reference

All routes are served under `/api`, except the health check.

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Health check |
| `GET` | `/api/lessons` | List sessions, newest first |
| `POST` | `/api/lessons` | Start a session. Body: `{ subjectId?, title? }`. Returns `{ id }` |
| `GET` | `/api/lessons/:id` | One session: status, transcript lines and summary |
| `PATCH` | `/api/lessons/:id` | Rename a session or move it to another subject. Body: `{ title?, subjectId? }` |
| `POST` | `/api/lessons/:id/chunks` | Upload an audio piece (multipart: `audio`, `seq`, `start`, `final`) |
| `POST` | `/api/lessons/:id/finish` | Stop recording and write the summary |
| `POST` | `/api/lessons/:id/resume` | Continue a finished session |
| `POST` | `/api/lessons/:id/resummarize` | Write the summary again from the saved transcript |
| `DELETE` | `/api/lessons/:id` | Delete a session (refused while it is being processed) |
| `DELETE` | `/api/lessons` | Delete every session (refused while one is recording or processing) |
| `POST` | `/api/lessons/upload` | Add a recording (multipart: `file`, `subjectId?`, `title?`). Returns `{ id }`; poll for `progress` |
| `PUT` | `/api/lessons/:id/notes` | Save your notes. Body: `{ notes }` |
| `GET` / `POST` | `/api/lessons/:id/study` | Get / make flashcards and a quiz. POST streams NDJSON: each card as it is written, then the saved set |
| `GET` | `/api/lessons/:id/flashcards.txt` | Flashcards for Anki or Quizlet |
| `GET` | `/api/lessons/:id/export.md` | The session as Markdown |
| `GET` / `POST` | `/api/documents` | List documents / upload one (multipart: `file`, `subjectId?`, `lessonId?`) |
| `GET` / `PATCH` / `DELETE` | `/api/documents/:id` | One document (with its text) / rename or move / delete |
| `GET` | `/api/documents/:id/file` | The original file (`?download=1` to download) |
| `POST` | `/api/documents/:id/resummarize` | Read and summarize it again |
| `GET` / `POST` | `/api/documents/:id/study` | Flashcards and a quiz for a document (POST streams like the session one) |
| `POST` | `/api/ask` | Ask a question. Body: `{ question, lessonId? \| documentId? \| subjectId?, history? }`. Streams NDJSON |
| `GET` | `/api/guides/:subjectId` | The saved study guide for a subject (`unsorted` for sessions without one), or `null` |
| `POST` | `/api/guides/:subjectId` | Write the study guide again. Streams NDJSON; the finished guide is saved |
| `GET` | `/api/review/stats` / `/api/review/due` | Spaced-repetition counts / today's cards |
| `POST` | `/api/review/:cardId` | Grade a card. Body: `{ grade: "again" \| "good" \| "easy" }` |
| `GET` | `/api/resources?topic=` | Wikipedia, Hacker News and arXiv results for a topic (cached a week) |
| `GET` | `/api/status` | Whether Ollama is running and the model is installed |
| `GET` | `/api/subjects` | List subjects |
| `POST` | `/api/subjects` | Create a subject. Body: `{ name, color? }`. Returns the existing one if the name is taken |
| `DELETE` | `/api/subjects/:id` | Delete a subject; its sessions become unsorted |
| `GET` | `/api/calendar.ics` | iCalendar feed of every assignment with a due date |
| `GET` | `/api/calendar/apple` | Apple Calendar sync status: `{ supported, enabled, syncing, lastSyncAt, lastError, events }` |
| `PUT` | `/api/calendar/apple` | Turn Apple Calendar sync on or off. Body: `{ enabled }`. Turning it on writes every due date first |
| `POST` | `/api/calendar/apple/sync` | Write the due dates into Apple Calendar now |

A session's `status` moves from `recording` to `processing` to `done`, or to `error` if something fails.

## Project structure

```
.
├── package.json            Root scripts: npm run setup / dev / seed / …
├── scripts/
│   ├── setup.mjs           One-time setup (tools check, settings files, models)
│   └── ollama.mjs          Starts Ollama for `npm run dev` unless it is already running
├── backend/                Hono API (port 4000)
│   ├── src/
│   │   ├── index.ts        Server entry point
│   │   ├── app.ts          App, CORS and routes
│   │   ├── db.ts           SQLite schema and migrations
│   │   ├── seed.ts         Demo data (`npm run seed`)
│   │   ├── routes/         lessons.ts, subjects.ts, calendar.ts (feed + Apple Calendar sync)
│   │   └── services/       transcribe.ts (ffmpeg + whisper.cpp), summarize.ts (Ollama)
│   └── models/             Whisper model (downloaded by setup, not committed)
└── frontend/               Next.js app (port 3000)
    ├── src/app/            Pages: landing, login, dashboard
    ├── src/components/     App components and UI primitives (shadcn/ui)
    ├── src/hooks/          Data and recording hooks
    ├── src/lib/            API client, types, calendar and resource helpers
    ├── public/illustrations/  Landing page artwork
    ├── .claude/skills/     Design system guide
    └── CLAUDE.md           Frontend conventions
```

To look inside the database:

```bash
sqlite3 -header -column backend/studysync.db "SELECT id, title, status, created_at FROM lessons ORDER BY id DESC;"
```

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `npm run setup` reports a missing tool | Install it with Homebrew (`brew install ffmpeg whisper-cpp ollama`) and run setup again |
| "Could not run ffmpeg" or "Could not run whisper-cli" | The tool is not on your `PATH`. Check with `ffmpeg -version` and `whisper-cli --help` |
| Error about the Whisper model file | Run `npm run setup` to download it again |
| "Ollama returned…" or "fetch failed" when summarizing | Ollama is not running or the model is missing. `npm run dev` starts it; `npm run setup` pulls the model |
| `listen tcp 127.0.0.1:11434: bind: address already in use` | Ollama is already running, so there is nothing to start. `npm run dev` detects this and uses it |
| Stuck on "Summarizing…" | Ollama is busy or stalled. After 90 seconds the summary fails; use **Summarize again** or **Try again** |
| "Couldn't reach the backend" | The API is not running on port 4000. Start it with `npm run dev` |
| "No speech was detected" | Check that the right microphone is selected |
| macOS picks your iPhone as the microphone | Continuity Camera is active. Choose your Mac's microphone in *System Settings → Sound → Input* |

## Known limitations

- **No real accounts yet.** "Log in" sets a flag in the browser, and everyone using the computer sees the same
  sessions.
- **Long documents:** a document's summary covers roughly its first 300,000 characters (Ask searches all of it).
- **Scanned PDFs** (pictures of pages) have no text to read yet.
- **Accuracy:** Whisper occasionally mishears words, especially at the boundary between two audio pieces, and the
  summary is only as accurate as the dates and assignments the model picks out.
- **Audio is not kept.** Only the transcript and summary are saved.
- **Calendar subscriptions** only refresh while StudySync is running, and Google Calendar cannot subscribe to a feed on
  your own computer.
- **Tests** cover the backend services only (`npm test --prefix backend`); the frontend has none yet.
