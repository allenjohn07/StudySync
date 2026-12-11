import { z } from "zod";

// One place that talks to Ollama, used by lecture summaries, document summaries, study sets and questions.
//
// Model choice (an M1 Pro with 16 GB): `qwen3:8b` (~5.2 GB at Q4) writes far better notes than `llama3.2:3b`, follows
// a JSON schema reliably and handles a 32k-token context. Its "thinking" mode is turned off: it would roughly triple
// the time to a summary for little gain on note-taking. Any model pulled into Ollama can be used instead through
// OLLAMA_MODEL; `think` is only sent to models that understand it.

export const OLLAMA_URL = process.env.OLLAMA_URL ?? "http://localhost:11434";
export const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? "qwen3:8b";
// Without a limit, one stalled call would block every later job (the queue runs one at a time).
export const OLLAMA_TIMEOUT_MS = Number(process.env.OLLAMA_TIMEOUT_MS ?? 180_000);
// Tokens of context. 12k holds ~25 minutes of lecture plus the instructions and the answer, and keeps the model plus
// its cache around 7 GB, leaving room for Whisper and the browser on a 16 GB machine.
export const OLLAMA_NUM_CTX = Number(process.env.OLLAMA_NUM_CTX ?? 12_288);
// How long Ollama keeps the model loaded after a call. Its default (5 minutes) means the first flashcards or question
// after a break waits for the 5 GB model to load again; 30 minutes covers a class plus the revision after it.
const OLLAMA_KEEP_ALIVE = process.env.OLLAMA_KEEP_ALIVE ?? "30m";

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

// Families that have a thinking mode which `think: false` turns off. Others reject the field, so it's left out.
const THINKS = /qwen3|deepseek-r1|gpt-oss|magistral|granite3\.[2-9]|phi4-reasoning|cogito/i;

export class LlmTimeoutError extends Error {
  constructor() {
    super(`Ollama took longer than ${Math.round(OLLAMA_TIMEOUT_MS / 1000)} seconds to answer. It may be busy or stuck.`);
    this.name = "LlmTimeoutError";
  }
}

interface ChatOptions {
  messages: ChatMessage[];
  /** A JSON schema the answer must follow (Ollama's structured outputs). */
  format?: unknown;
  temperature?: number;
  /** Caps the answer, so a model stuck repeating itself fails fast instead of running until the timeout. */
  maxTokens?: number;
  numCtx?: number;
  signal?: AbortSignal;
}

function requestBody(opts: ChatOptions, stream: boolean) {
  return JSON.stringify({
    model: OLLAMA_MODEL,
    stream,
    keep_alive: OLLAMA_KEEP_ALIVE,
    ...(THINKS.test(OLLAMA_MODEL) ? { think: false } : {}),
    ...(opts.format ? { format: opts.format } : {}),
    options: {
      temperature: opts.temperature ?? 0.2,
      num_ctx: opts.numCtx ?? OLLAMA_NUM_CTX,
      num_predict: opts.maxTokens ?? 1500,
    },
    messages: opts.messages,
  });
}

async function post(opts: ChatOptions, stream: boolean, timeout: AbortSignal = AbortSignal.timeout(OLLAMA_TIMEOUT_MS)) {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.any([timeout, ...(opts.signal ? [opts.signal] : [])]),
      body: requestBody(opts, stream),
    });
    if (!res.ok) {
      const text = (await res.text()).slice(0, 300);
      if (res.status === 404 && /not found/i.test(text)) {
        throw new Error(`The model "${OLLAMA_MODEL}" isn't installed in Ollama. Run: ollama pull ${OLLAMA_MODEL}`);
      }
      throw new Error(`Ollama returned ${res.status}: ${text}`);
    }
    return res;
  } catch (err) {
    if (err instanceof Error && err.name === "TimeoutError") throw new LlmTimeoutError();
    throw err;
  }
}

/** A complete answer as plain text. */
export async function chat(opts: ChatOptions): Promise<string> {
  const res = await post(opts, false);
  const body = (await res.json()) as { message?: { content?: string } };
  return stripThinking(body.message?.content ?? "");
}

/** An answer that must match `schema`; retried once when the model returns something that doesn't parse. */
export async function chatJson<T>(schema: z.ZodType<T>, opts: Omit<ChatOptions, "format">): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const text = await chat({ ...opts, format: z.toJSONSchema(schema), temperature: (opts.temperature ?? 0.2) + attempt * 0.1 });
      return schema.parse(JSON.parse(text));
    } catch (err) {
      if (opts.signal?.aborted || err instanceof LlmTimeoutError) throw err;
      lastError = err;
    }
  }
  throw new Error(`The model's answer didn't have the expected shape: ${lastError instanceof Error ? lastError.message : lastError}`);
}

/**
 * Streams the answer as text pieces (for "Ask"), so the first words show up at once. The timeout here is for
 * silence, not for the whole answer: a long answer is fine as long as words keep coming.
 */
export async function* chatStream(opts: ChatOptions): AsyncGenerator<string> {
  const idle = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const touch = () => {
    clearTimeout(timer);
    timer = setTimeout(() => idle.abort(new DOMException("No answer from the model", "TimeoutError")), OLLAMA_TIMEOUT_MS);
  };
  touch();
  try {
    yield* readStream(await post(opts, true, idle.signal), touch);
  } catch (err) {
    if (idle.signal.aborted && !opts.signal?.aborted) throw new LlmTimeoutError();
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function* readStream(res: Response, touch: () => void): AsyncGenerator<string> {
  if (!res.body) return;
  const decoder = new TextDecoder();
  let buffer = "";
  let inThink = false;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    touch();
    buffer += decoder.decode(chunk, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      const data = JSON.parse(line) as { message?: { content?: string }; error?: string };
      if (data.error) throw new Error(data.error);
      let piece = data.message?.content ?? "";
      // a model that thinks out loud despite think:false: hide the <think> block
      if (piece.includes("<think>")) inThink = true;
      if (inThink) {
        const end = piece.indexOf("</think>");
        if (end < 0) continue;
        inThink = false;
        piece = piece.slice(end + "</think>".length);
      }
      if (piece) yield piece;
    }
  }
}

const stripThinking = (text: string) => text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();

/** Rough token count for English text (Ollama doesn't expose a tokenizer). */
export const approxTokens = (text: string) => Math.ceil(text.length / 3.6);

/**
 * Splits a long text into parts of at most `maxChars`, at paragraph or sentence ends where possible, so each part
 * fits the model's context with room for the instructions and the answer.
 */
export function splitText(text: string, maxChars: number): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars);
    const cut = Math.max(window.lastIndexOf("\n\n"), window.lastIndexOf(". "), window.lastIndexOf("? "), window.lastIndexOf("! "));
    const at = cut > maxChars * 0.5 ? cut + 1 : maxChars;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

/** Is Ollama up, and is the model pulled? For the status shown in the app. */
export async function llmStatus(): Promise<{ running: boolean; model: string; installed: boolean }> {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(1500) });
    const body = (await res.json()) as { models?: { name: string }[] };
    const names = (body.models ?? []).map((m) => m.name);
    const want = OLLAMA_MODEL.includes(":") ? OLLAMA_MODEL : `${OLLAMA_MODEL}:latest`;
    return { running: true, model: OLLAMA_MODEL, installed: names.includes(want) };
  } catch {
    return { running: false, model: OLLAMA_MODEL, installed: false };
  }
}
