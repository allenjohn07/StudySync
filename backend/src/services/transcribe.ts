import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

// Speech to text with whisper.cpp.
//
// The model is kept loaded in a `whisper-server` child process: the live recording sends a preview every second, and
// loading a 574 MB model for each of those (what `whisper-cli` does) costs more than transcribing the audio itself.
// If the server can't be started, every call falls back to `whisper-cli`, which needs nothing running.
//
// Silero VAD (voice activity detection) runs before Whisper when its model file is present: Whisper only hears the
// parts that contain speech, which stops it inventing "Thank you." over silence and speeds up quiet stretches.

const FFMPEG = process.env.FFMPEG_BIN ?? "ffmpeg";
const WHISPER_CLI = process.env.WHISPER_BIN ?? "whisper-cli";
const WHISPER_SERVER = process.env.WHISPER_SERVER_BIN ?? "whisper-server";
const MODEL = process.env.WHISPER_MODEL_PATH ?? "./models/ggml-large-v3-turbo-q5_0.bin";
const VAD_MODEL = process.env.WHISPER_VAD_MODEL_PATH ?? "./models/ggml-silero-v5.1.2.bin";
const SERVER_PORT = Number(process.env.WHISPER_SERVER_PORT ?? 8178);
// "off" uses whisper-cli for every piece (slower, but nothing stays running).
const USE_SERVER = (process.env.WHISPER_SERVER ?? "on") !== "off";
// "en" by default (what whisper-cli did before); "auto" detects the language of every piece.
const LANGUAGE = process.env.WHISPER_LANGUAGE ?? "en";
// The M1 Pro has 8 performance cores; Whisper's own default is 4.
const THREADS = String(process.env.WHISPER_THREADS ?? 8);

/** The speech model file and language in use, for the settings screen. */
export const speechSettings = () => ({ model: basename(MODEL), language: LANGUAGE });

const vadArgs = () => (existsSync(VAD_MODEL) ? ["--vad", "-vm", VAD_MODEL] : []);

function run(cmd: string, args: string[], signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "ignore", "pipe"], signal });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (err) => reject(new Error(`Could not run ${cmd}: ${err.message}`)));
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`${cmd} failed (exit ${code}): ${stderr.trim().split("\n").slice(-2).join(" ")}`))
    );
  });
}

function runOutput(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => reject(new Error(`Could not run ${cmd}: ${e.message}`)));
    child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} failed (exit ${code}): ${err.trim().slice(-300)}`))));
  });
}

// ─── whisper-server lifecycle ─────────────────────────────────────────────────────────────────────────────────────

let serverProcess: ChildProcess | null = null;
let serverReady: Promise<string | null> | null = null;
// After a failed start, don't try again on every piece; retry after a while (e.g. the model was being downloaded).
let serverFailedAt = 0;
const RETRY_AFTER_MS = 60_000;

const serverUrl = `http://127.0.0.1:${SERVER_PORT}`;
// The pid of the server this app started, so one left running by a backend that was killed hard can be stopped.
const PID_FILE = join(tmpdir(), `studysync-whisper-${SERVER_PORT}.pid`);

/** Whether `pid` is still a whisper-server (after a reboot or a crash the number may belong to anything else). */
function isWhisperServer(pid: number) {
  const ps = spawnSync("ps", ["-p", String(pid), "-o", "comm="], { encoding: "utf8" });
  return ps.status === 0 && /whisper-server/.test(ps.stdout);
}

function stopLeftover() {
  try {
    const pid = Number(readFileSync(PID_FILE, "utf8"));
    if (pid > 0 && isWhisperServer(pid)) process.kill(pid);
  } catch {
    // no leftover, or it already exited
  }
  rmSync(PID_FILE, { force: true });
}

async function isUp() {
  try {
    const res = await fetch(`${serverUrl}/`, { signal: AbortSignal.timeout(1000) });
    return res.ok;
  } catch {
    return false;
  }
}

function startServer(): Promise<string | null> {
  return (async () => {
    // A server left over from an earlier run of this backend is stopped: it may have been started with other
    // settings, and nothing would stop it when the app closes. One that someone else runs on the port is used as is.
    if (existsSync(PID_FILE)) {
      stopLeftover();
      for (let i = 0; i < 20 && (await isUp()); i++) await new Promise((r) => setTimeout(r, 100));
    }
    if (await isUp()) return serverUrl;
    if (!existsSync(MODEL)) return null;
    const child = spawn(
      WHISPER_SERVER,
      ["-m", MODEL, "--host", "127.0.0.1", "--port", String(SERVER_PORT), "-t", THREADS, "-l", LANGUAGE, ...vadArgs()],
      { stdio: ["ignore", "ignore", "pipe"] }
    );
    serverProcess = child;
    if (child.pid) writeFileSync(PID_FILE, String(child.pid));
    let failed = false;
    child.stderr?.on("data", () => {}); // drain, or the pipe fills and the server blocks
    child.on("error", () => (failed = true));
    child.on("exit", () => {
      failed = true;
      // forget its pid (unless a newer server has already written its own)
      try {
        if (readFileSync(PID_FILE, "utf8") === String(child.pid)) rmSync(PID_FILE, { force: true });
      } catch {
        // already gone
      }
      if (serverProcess === child) {
        serverProcess = null;
        serverReady = null;
      }
    });
    // Loading the model takes a second or two (longer the very first time macOS compiles the Metal shaders).
    for (let i = 0; i < 120 && !failed; i++) {
      if (await isUp()) return serverUrl;
      await new Promise((r) => setTimeout(r, 250));
    }
    child.kill();
    return null;
  })();
}

async function server(): Promise<string | null> {
  if (!USE_SERVER) return null;
  if (!serverReady) {
    if (Date.now() - serverFailedAt < RETRY_AFTER_MS) return null;
    serverReady = startServer().then((url) => {
      if (!url) {
        serverFailedAt = Date.now();
        serverReady = null;
        console.warn("whisper-server could not be started; using whisper-cli for each piece instead.");
      }
      return url;
    });
  }
  return serverReady;
}

/** Starts loading the speech model in the background, so the first words of a recording aren't slow. */
export function warmUpWhisper() {
  void server();
}

/** Stops the whisper-server this app started (called on exit and on Ctrl+C, see index.ts). */
export function stopWhisper() {
  if (serverProcess) {
    serverProcess.kill();
    rmSync(PID_FILE, { force: true });
  }
  serverProcess = null;
}
process.on("exit", stopWhisper);

// ─── transcription ───────────────────────────────────────────────────────────────────────────────────────────────

export interface TranscribeOptions {
  /**
   * Text Whisper treats as what came just before: the subject name and the last sentence heard. It spells course
   * terms the way they were spelled before and keeps a sentence cut between two pieces flowing.
   */
  prompt?: string;
  /** Beam search (slower, a little more accurate) for finished pieces; greedy decoding for live previews. */
  accurate?: boolean;
  /** Stops the work (an upload that was cancelled). */
  signal?: AbortSignal;
  /** Times for each segment are needed (uploaded files); without them a live piece is transcribed about twice as fast. */
  timed?: boolean;
}

export interface TimedText {
  start: number; // seconds
  end: number;
  text: string;
}

async function toWav(input: string, wav: string) {
  await run(FFMPEG, ["-y", "-i", input, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav]);
}

async function viaServer(url: string, wav: string, opts: TranscribeOptions): Promise<TimedText[]> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(await readFile(wav))]), "audio.wav");
  // Per-segment times cost whisper-server about as much again as the transcription itself (it works out token
  // timestamps for them), so they're only asked for when they are used: uploaded files. A live piece needs the text.
  form.append("response_format", opts.timed ? "verbose_json" : "json");
  form.append("temperature", "0");
  if (opts.prompt) form.append("prompt", opts.prompt);
  if (opts.accurate) {
    form.append("beam_size", "5");
    form.append("best_of", "5");
  }
  const res = await fetch(`${url}/inference`, {
    method: "POST",
    body: form,
    signal: AbortSignal.any([AbortSignal.timeout(10 * 60_000), ...(opts.signal ? [opts.signal] : [])]),
  });
  if (!res.ok) throw new Error(`whisper-server returned ${res.status}`);
  const body = (await res.json()) as { segments?: { start: number; end: number; text: string }[]; text?: string; error?: string };
  if (body.error) throw new Error(`whisper-server: ${body.error}`);
  if (!opts.timed) return body.text ? [{ start: 0, end: 0, text: body.text }] : [];
  return (body.segments ?? []).map((s) => ({ start: s.start, end: s.end, text: s.text }));
}

async function viaCli(wav: string, outBase: string, opts: TranscribeOptions): Promise<TimedText[]> {
  await run(WHISPER_CLI, [
    "-m",
    MODEL,
    "-f",
    wav,
    "-oj",
    "-of",
    outBase,
    "-np",
    "-t",
    THREADS,
    "-l",
    LANGUAGE,
    ...(opts.accurate ? [] : ["-bs", "1", "-bo", "1"]),
    ...(opts.prompt ? ["--prompt", opts.prompt] : []),
    ...vadArgs(),
    "-nf",
  ], opts.signal);
  const json = JSON.parse(await readFile(`${outBase}.json`, "utf8")) as {
    transcription?: { offsets: { from: number; to: number }; text: string }[];
  };
  return (json.transcription ?? []).map((s) => ({ start: s.offsets.from / 1000, end: s.offsets.to / 1000, text: s.text }));
}

async function transcribeWav(wav: string, dir: string, opts: TranscribeOptions): Promise<TimedText[]> {
  // the server this call used: a live piece and an upload can run at once, and only one of them may replace it
  const ready = serverReady;
  const url = await server();
  if (url) {
    try {
      return await viaServer(url, wav, opts);
    } catch (err) {
      if (opts.signal?.aborted) throw err;
      // the server went away (crashed, or was stopped): start a new one for the next piece
      if (serverReady === ready && !(await isUp())) serverReady = null;
      console.warn("whisper-server failed, falling back to whisper-cli:", err instanceof Error ? err.message : err);
    }
  }
  return viaCli(wav, join(dir, "transcript"), opts);
}

/** Whisper's segments joined back into running text (a segment can end in the middle of a word). */
export const joinSegments = (segments: TimedText[]) => segments.map((s) => s.text).join("").replace(/\s+/g, " ").trim();

/** Converts the recording to 16 kHz mono wav with ffmpeg, then transcribes it with whisper.cpp. */
export async function transcribe(audio: Buffer, opts: TranscribeOptions = {}): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "studysync-"));
  try {
    const input = join(dir, "input");
    const wav = join(dir, "audio.wav");
    await writeFile(input, audio);
    await toWav(input, wav);
    return joinSegments(await transcribeWav(wav, dir, opts));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ─── long recordings (uploaded files) ────────────────────────────────────────────────────────────────────────────

/** Length of an audio or video file in seconds (0 if ffprobe can't tell). */
export async function audioDuration(path: string): Promise<number> {
  try {
    const out = await runOutput(process.env.FFPROBE_BIN ?? "ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=nw=1:nk=1",
      path,
    ]);
    return Number(out.trim()) || 0;
  } catch {
    return 0;
  }
}

// Long files are cut into pieces of this length: each piece is one job in the queue, so a live recording never
// waits minutes behind an upload, and the student sees progress.
export const PIECE_SECONDS = 180;

/** Cuts an uploaded file into 16 kHz mono wav pieces of PIECE_SECONDS in `dir`; returns their paths in order. */
export async function splitAudio(input: string, dir: string, signal?: AbortSignal): Promise<string[]> {
  await run(FFMPEG, [
    "-y",
    "-i",
    input,
    "-vn",
    "-ar",
    "16000",
    "-ac",
    "1",
    "-c:a",
    "pcm_s16le",
    "-f",
    "segment",
    "-segment_time",
    String(PIECE_SECONDS),
    join(dir, "piece-%04d.wav"),
  ], signal);
  return (await readdir(dir))
    .filter((f) => /^piece-\d+\.wav$/.test(f))
    .sort()
    .map((f) => join(dir, f));
}

/** Transcribes one wav piece of an uploaded file, with timestamps relative to the piece. */
export async function transcribePiece(wav: string, opts: TranscribeOptions = {}): Promise<TimedText[]> {
  const dir = await mkdtemp(join(tmpdir(), "studysync-"));
  try {
    return await transcribeWav(wav, dir, { accurate: true, timed: true, ...opts });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
