# overall-refining: plan

Branch `overall-refining`, worked on autonomously overnight (2026-12-11). Each milestone is committed separately
and reviewed by the `studysync-reviewer` agent (`.claude/agents/studysync-reviewer.md`) before the next starts.

## Constraints
- M1 Pro, 16 GB RAM: only one heavy model in memory at a time (the existing one-job queue), models ≤ ~6 GB.
- Local first: lecture audio, transcripts and documents never leave the machine. Online resource lookups only
  happen when the student clicks, and send only the topic name.
- Keep the current design language (neutral OKLCH greys, Geist, hairlines, sparing yellow) and borrow from
  Claude/Anthropic: warmer neutrals, a serif for reading content, a clay accent for AI-made things, a composer-style
  "Ask" box.

## Milestones
1. **Models.** Summaries: `qwen3:8b` (thinking off) instead of `llama3.2:3b`, bigger context, long lectures
   summarized in parts and merged instead of being cut at 24k characters. Speech: keep `large-v3-turbo-q5_0`
   (best accuracy that runs in real time on an M1 Pro), add Silero VAD (fewer invented words over silence), an
   initial prompt with the subject name and the previous sentence (better spelling of course terms and smoother
   chunk boundaries), beam search for finished pieces.
2. **Upload a lecture recording.** mp3/m4a/wav/… → transcript with timestamps → summary, with progress.
3. **Documents.** Upload PDF / DOCX / PPTX / TXT / MD per subject; text extraction, a study summary (overview, key
   points, key terms, review questions), view the original file.
4. **Study tools.** Flashcards and a practice quiz generated from a session or a document; export flashcards
   for Anki; export notes as Markdown.
5. **Resources.** Real results (titles + snippets) from Wikipedia, Hacker News and arXiv per topic, on click,
   cached locally, plus the existing search links.
6. **Ask.** Ask questions about a session or document, answered from its own text.
7. **UI polish** in the Claude direction; design skill doc updated to match.

## Done beyond the plan
8. **Review.** Spaced repetition (Leitner boxes) for every flashcard, a daily Review view with a due badge.
9. **Ask your classes.** Ask across a whole subject (BM25 over every session and document), with references.
10. **Key terms.** A glossary in each lecture summary, kept through edits and exports.
11. **Study guide.** One page per subject (big picture, topics in order, key terms, practice questions,
    deadlines) written from every summary; written as a backend job that survives leaving the view.
12. **Home overview** with what's due, recent sessions and documents; landing page copy for the new features.

## Left for later
- Transcription language setting in the UI (now `WHISPER_LANGUAGE` in `backend/.env`).
- Embeddings (`nomic-embed-text` is pulled) for Ask, if keyword ranking misses paraphrased questions.
