import "dotenv/config";
import { serve } from "@hono/node-server";
import { readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import app from "./app.js";
import { backfillCards } from "./services/review.js";
import { stopWhisper } from "./services/transcribe.js";

backfillCards();

// Temporary audio left behind by a restart in the middle of an upload (the session itself is cleaned up in db.ts).
for (const name of readdirSync(tmpdir())) {
  if (name.startsWith("studysync-") && !name.endsWith(".pid")) rmSync(join(tmpdir(), name), { recursive: true, force: true });
}

// Ctrl+C / a restart by `tsx watch`: stop the speech server this app started, then exit as Node would.
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]] as const) {
  process.once(signal, () => {
    stopWhisper();
    process.exit(code);
  });
}

const port = Number(process.env.PORT ?? 4000);
// Only this computer can reach the API (transcripts and documents are private); set HOST=0.0.0.0 to share it.
const hostname = process.env.HOST ?? "127.0.0.1";

serve({ fetch: app.fetch, port, hostname }, () => {
  console.log(`StudySync backend listening on http://localhost:${port}`);
});
