import db from "../db.js";

// "Learn more" with real results: for a topic from class, the matching Wikipedia articles, well-discussed Hacker
// News stories and arXiv papers. Only the topic name is sent, only when the student asks, and results are cached
// for a week. The sources are fixed, well-known and free; nothing about the lecture itself is sent.

export interface ResourceItem {
  title: string;
  url: string;
  snippet?: string;
  meta?: string;
  /** For Hacker News: the comments page. */
  discussion?: string;
}

export interface TopicResources {
  topic: string;
  wikipedia: ResourceItem[];
  hackernews: ResourceItem[];
  arxiv: ResourceItem[];
  fetchedAt: string;
}

const CACHE_DAYS = 7;
const TIMEOUT_MS = 6000;
// A generic client name: Wikipedia asks automated clients to identify themselves, but nothing personal is sent.
const HEADERS = { "User-Agent": "StudySync/0.1 (local study app)", Accept: "application/json" };

const stripTags = (html: string) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${new URL(url).host} returned ${res.status}`);
  return (await res.json()) as T;
}

async function wikipedia(topic: string): Promise<ResourceItem[]> {
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&utf8=1&srlimit=3&srprop=snippet&srsearch=${encodeURIComponent(topic)}`;
  const body = await getJson<{ query?: { search?: { title: string; snippet: string }[] } }>(url);
  return (body.query?.search ?? []).map((r) => ({
    title: r.title,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(r.title.replace(/ /g, "_"))}`,
    snippet: stripTags(r.snippet) + "…",
  }));
}

async function hackernews(topic: string): Promise<ResourceItem[]> {
  // stories with real discussion only: a points floor filters out the noise
  const url = `https://hn.algolia.com/api/v1/search?tags=story&hitsPerPage=4&numericFilters=points%3E40&query=${encodeURIComponent(topic)}`;
  const body = await getJson<{ hits?: { objectID: string; title: string; url: string | null; points: number; num_comments: number; created_at: string }[] }>(url);
  return (body.hits ?? []).map((h) => ({
    title: h.title,
    url: h.url ?? `https://news.ycombinator.com/item?id=${h.objectID}`,
    discussion: `https://news.ycombinator.com/item?id=${h.objectID}`,
    meta: `${h.points} points · ${h.num_comments} comments · ${new Date(h.created_at).getFullYear()}`,
  }));
}

async function arxiv(topic: string): Promise<ResourceItem[]> {
  const query = encodeURIComponent(`all:"${topic.replace(/"/g, "")}"`);
  const res = await fetch(`https://export.arxiv.org/api/query?search_query=${query}&max_results=3&sortBy=relevance`, {
    headers: { "User-Agent": HEADERS["User-Agent"] },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`arxiv returned ${res.status}`);
  const xml = await res.text();
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, entry]) => {
    const field = (name: string) => stripTags(entry.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1] ?? "");
    const authors = [...entry.matchAll(/<name>([^<]+)<\/name>/g)].map((m) => m[1]);
    const id = field("id");
    return {
      title: field("title"),
      url: id.replace(/^http:/, "https:"),
      snippet: field("summary").slice(0, 220) + "…",
      meta: `${authors.slice(0, 2).join(", ")}${authors.length > 2 ? " et al." : ""} · ${field("published").slice(0, 4)}`,
    };
  });
}

const settle = async (p: Promise<ResourceItem[]>) => {
  try {
    return await p;
  } catch (err) {
    console.warn("Resource lookup failed:", err instanceof Error ? err.message : err);
    return [];
  }
};

export async function findResources(topic: string): Promise<TopicResources> {
  const key = topic.trim().toLowerCase();
  const cached = db
    .prepare(`SELECT json FROM resource_cache WHERE query = ? AND fetched_at > datetime('now', '-${CACHE_DAYS} days')`)
    .get(key) as { json: string } | undefined;
  if (cached) return JSON.parse(cached.json);

  const [wiki, hn, papers] = await Promise.all([settle(wikipedia(topic)), settle(hackernews(topic)), settle(arxiv(topic))]);
  const result: TopicResources = { topic, wikipedia: wiki, hackernews: hn, arxiv: papers, fetchedAt: new Date().toISOString() };
  // a lookup that failed everywhere (offline) isn't cached, so it is tried again next time
  if (wiki.length || hn.length || papers.length) {
    db.prepare(
      "INSERT INTO resource_cache (query, json, fetched_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(query) DO UPDATE SET json = excluded.json, fetched_at = excluded.fetched_at"
    ).run(key, JSON.stringify(result));
  }
  return result;
}
