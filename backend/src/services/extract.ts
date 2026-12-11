import JSZip from "jszip";
import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";

// Plain text out of the files students actually get: lecture slides (PDF, PPTX), readings (PDF, DOCX) and notes
// (TXT, MD). Everything runs in-process; nothing is uploaded anywhere.

export const DOCUMENT_TYPES: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".markdown": "text/markdown; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".rtf": "application/rtf",
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
};

export interface Extracted {
  text: string;
  /** Pages (PDF) or slides (PPTX); null for formats without pages. */
  pages: number | null;
}

const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");

/** Slide text in order: each `<a:p>` paragraph on its own line, slides separated by a heading. */
async function pptxText(buffer: Buffer): Promise<Extracted> {
  const zip = await JSZip.loadAsync(buffer);
  const slideNames = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
  const slides: string[] = [];
  for (const [i, name] of slideNames.entries()) {
    const xml = await zip.files[name].async("string");
    const paragraphs = xml
      .split(/<\/a:p>/)
      .map((p) => decodeXml([...p.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]).join("")).trim())
      .filter(Boolean);
    // speaker notes often hold the actual explanation
    const notesName = `ppt/notesSlides/notesSlide${name.match(/\d+/)![0]}.xml`;
    let notes = "";
    if (zip.files[notesName]) {
      const notesXml = await zip.files[notesName].async("string");
      notes = decodeXml([...notesXml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]).join(" ")).trim();
      if (/^\d+$/.test(notes)) notes = ""; // just the slide number placeholder
    }
    slides.push([`Slide ${i + 1}`, ...paragraphs, ...(notes ? [`Notes: ${notes}`] : [])].join("\n"));
  }
  return { text: slides.join("\n\n"), pages: slideNames.length };
}

function htmlText(html: string) {
  return decodeXml(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<\/(p|div|h\d|li|tr|br)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  );
}

function rtfText(rtf: string) {
  return rtf
    .replace(/\\par[d]?/g, "\n")
    .replace(/\{\\\*[^{}]*\}/g, "")
    .replace(/\\'[0-9a-f]{2}/gi, "")
    .replace(/\\[a-z]+-?\d* ?/gi, "")
    .replace(/[{}]/g, "");
}

/** Collapses runs of spaces, keeps paragraph breaks. */
function tidy(text: string) {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function extract(buffer: Buffer, ext: string): Promise<Extracted> {
  switch (ext) {
    case ".pdf": {
      const pdf = await getDocumentProxy(new Uint8Array(buffer));
      const { totalPages, text } = await extractText(pdf, { mergePages: false });
      // keep a marker per page so answers and summaries can point at a page
      const pages = (text as string[]).map((t, i) => `[Page ${i + 1}]\n${t}`);
      return { text: tidy(pages.join("\n\n")), pages: totalPages };
    }
    case ".docx": {
      const { value } = await mammoth.extractRawText({ buffer });
      return { text: tidy(value), pages: null };
    }
    case ".pptx": {
      const out = await pptxText(buffer);
      return { text: tidy(out.text), pages: out.pages };
    }
    case ".html":
    case ".htm":
      return { text: tidy(htmlText(buffer.toString("utf8"))), pages: null };
    case ".rtf":
      return { text: tidy(rtfText(buffer.toString("utf8"))), pages: null };
    default:
      return { text: tidy(buffer.toString("utf8")), pages: null };
  }
}
