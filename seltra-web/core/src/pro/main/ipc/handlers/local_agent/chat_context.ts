/**
 * Chat mode context: keeps a Chat call small enough for Groq's free tier (8k tokens a minute per model)
 * and cheap everywhere else.
 *
 * - The store's source is indexed once and cached in memory; a later turn re-reads only files whose size
 *   or modified time changed. Retrieval is BM25 over ~30-line chunks, so each question gets the few
 *   snippets it is about instead of the model calling read_file on whole files.
 * - The conversation history sent with a Chat turn is the recent merchant/assistant text only: build
 *   turns' tool calls and file contents (most of a long project's history) are left out.
 */
import fs from "node:fs";
import path from "node:path";
import type { ModelMessage } from "ai";
import { tokenize } from "./tools/bm25";

/**
 * Tools a Chat turn keeps; everything else (~6k tokens of schemas) is dropped. set_chat_summary stays: the
 * shared prompt asks every turn to title the chat with it, and Groq fails a stream whose model calls a tool
 * that was not sent ("attempted to call tool 'set_chat_summary' which was not in request.tools").
 */
export const CHAT_TOOL_NAMES = new Set(["read_file", "grep", "list_files", "set_chat_summary"]);
/** Model steps a Chat turn may take: answer from the context, or look something up once or twice. */
export const CHAT_MAX_STEPS = 4;

export const CHAT_LIMITS = {
  /** Retrieved snippets (~1.3k tokens). */
  contextChars: 4_600,
  /** Earlier conversation text (~1k tokens). */
  historyChars: 3_600,
  /** Longest single earlier message kept. */
  messageChars: 900,
  /** The merchant's current message is kept whole up to this size. */
  currentMessageChars: 6_000,
  fileListEntries: 40,
  chunkLines: 30,
  maxFileBytes: 160_000,
  maxFiles: 600,
};

const TEXT_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".css", ".html", ".md", ".mdx", ".json", ".vue", ".svelte"]);
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", ".output", ".nitro", ".vite", "coverage", ".turbo", ".cache", ".dyad", ".seltra"]);
const SKIP_FILES = new Set(["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb"]);

type Chunk = { file: string; start: number; end: number; text: string; terms: Map<string, number>; length: number };
type FileEntry = { size: number; mtimeMs: number; chunks: Chunk[] };
type AppIndex = { files: Map<string, FileEntry> };

const indexes = new Map<string, AppIndex>();

function listSourceFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    if (out.length >= CHAT_LIMITS.maxFiles) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= CHAT_LIMITS.maxFiles) return;
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(full);
      } else if (entry.isFile() && TEXT_EXTENSIONS.has(path.extname(entry.name).toLowerCase()) && !SKIP_FILES.has(entry.name)) {
        out.push(full);
      }
    }
  };
  walk(root);
  return out;
}

function chunkFile(rel: string, content: string): Chunk[] {
  const lines = content.split(/\r?\n/);
  const chunks: Chunk[] = [];
  const step = CHAT_LIMITS.chunkLines - 5;
  for (let start = 0; start < lines.length; start += step) {
    const end = Math.min(lines.length, start + CHAT_LIMITS.chunkLines);
    const text = lines.slice(start, end).join("\n");
    if (text.trim()) {
      const terms = new Map<string, number>();
      // The file path counts as content: "footer", "visit", "products" often live in the name.
      const tokens = tokenize(`${rel} ${text}`);
      for (const term of tokens) terms.set(term, (terms.get(term) ?? 0) + 1);
      chunks.push({ file: rel, start: start + 1, end, text, terms, length: tokens.length });
    }
    if (end >= lines.length) break;
  }
  return chunks;
}

/** Returns the app's index, re-reading only files that are new or changed since the last Chat turn. */
export function refreshAppIndex(appPath: string): { index: AppIndex; reread: number } {
  const index = indexes.get(appPath) ?? { files: new Map<string, FileEntry>() };
  const seen = new Set<string>();
  let reread = 0;
  for (const full of listSourceFiles(appPath)) {
    const rel = path.relative(appPath, full).split(path.sep).join("/");
    seen.add(rel);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(full);
    } catch {
      continue;
    }
    if (stat.size > CHAT_LIMITS.maxFileBytes) continue;
    const cached = index.files.get(rel);
    if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) continue;
    try {
      index.files.set(rel, { size: stat.size, mtimeMs: stat.mtimeMs, chunks: chunkFile(rel, fs.readFileSync(full, "utf8")) });
      reread++;
    } catch {
      index.files.delete(rel);
    }
  }
  for (const rel of [...index.files.keys()]) if (!seen.has(rel)) index.files.delete(rel);
  indexes.set(appPath, index);
  return { index, reread };
}

/** BM25 over the cached chunks. */
export function retrieveChunks(index: AppIndex, query: string, maxChars: number): Chunk[] {
  const queryTerms = [...new Set(tokenize(query))];
  const chunks = [...index.files.values()].flatMap((file) => file.chunks);
  if (!queryTerms.length || !chunks.length) return [];
  const avgLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0) / chunks.length || 1;
  const df = new Map<string, number>();
  for (const term of queryTerms) df.set(term, chunks.filter((chunk) => chunk.terms.has(term)).length);
  const k1 = 1.5;
  const b = 0.75;
  const scored = chunks
    .map((chunk) => {
      let score = 0;
      for (const term of queryTerms) {
        const tf = chunk.terms.get(term) ?? 0;
        if (!tf) continue;
        const n = df.get(term) ?? 0;
        const idf = Math.log(1 + (chunks.length - n + 0.5) / (n + 0.5));
        score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * chunk.length) / avgLength)));
      }
      return { chunk, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b2) => b2.score - a.score);
  const picked: Chunk[] = [];
  let used = 0;
  for (const { chunk } of scored) {
    if (picked.some((other) => other.file === chunk.file && other.start < chunk.end && chunk.start < other.end)) continue;
    const cost = chunk.text.length + chunk.file.length + 30;
    if (used + cost > maxChars) {
      if (picked.length >= 2) break;
      continue;
    }
    picked.push(chunk);
    used += cost;
    if (picked.length >= 6) break;
  }
  return picked;
}

function messageText(message: ModelMessage): string {
  if (typeof message.content === "string") return message.content;
  if (!Array.isArray(message.content)) return "";
  return message.content
    .map((part) => (part && typeof part === "object" && part.type === "text" && "text" in part ? String(part.text) : ""))
    .join("\n");
}

/** Assistant text a merchant saw, without tool markup or reasoning. */
function visibleText(text: string): string {
  return text
    .replace(/<think>[\s\S]*?(<\/think>|$)/gi, "")
    .replace(/<((?:dyad|seltra)-[a-z-]+)\b[^>]*>[\s\S]*?(<\/\1>|$)/gi, "")
    .replace(/<(?:dyad|seltra)-[a-z-]+\b[^>]*\/>/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

/**
 * The history a Chat turn sends: the current merchant message plus as many earlier user/assistant
 * messages (text only, newest first) as fit in the history budget.
 */
export function compactChatHistory(messages: ModelMessage[]): ModelMessage[] {
  const lastUserIndex = messages.map((message) => message.role).lastIndexOf("user");
  if (lastUserIndex < 0) return messages;
  const current = messages[lastUserIndex];
  const currentMessage: ModelMessage =
    typeof current.content === "string"
      ? { role: "user", content: clip(current.content, CHAT_LIMITS.currentMessageChars) }
      : // Keep images and file parts on the current message: Chat can look at what was just attached.
        { ...current, content: current.content.map((part) => (part.type === "text" ? { ...part, text: clip(part.text, CHAT_LIMITS.currentMessageChars) } : part)) } as ModelMessage;
  const earlier: ModelMessage[] = [];
  let budget = CHAT_LIMITS.historyChars;
  for (let i = lastUserIndex - 1; i >= 0 && budget > 0; i--) {
    const message = messages[i];
    if (message.role !== "user" && message.role !== "assistant") continue;
    const text = clip(message.role === "assistant" ? visibleText(messageText(message)) : messageText(message).trim(), Math.min(CHAT_LIMITS.messageChars, budget));
    if (!text) continue;
    budget -= text.length;
    earlier.unshift({ role: message.role, content: text } as ModelMessage);
  }
  // Providers expect the conversation to start with the user.
  while (earlier[0]?.role === "assistant") earlier.shift();
  return [...earlier, currentMessage];
}

/** The note added to the merchant's message: the turn's rules, the file list and retrieved snippets. */
export function chatContextNote(appPath: string, question: string): { note: string; snippets: number; reread: number } {
  const { index, reread } = refreshAppIndex(appPath);
  const chunks = retrieveChunks(index, question, CHAT_LIMITS.contextChars);
  const files = [...index.files.keys()].filter((file) => /^(src|app|pages|components|server)\//.test(file)).sort();
  const fileList = files.slice(0, CHAT_LIMITS.fileListEntries).join(", ") + (files.length > CHAT_LIMITS.fileListEntries ? `, and ${files.length - CHAT_LIMITS.fileListEntries} more` : "");
  const snippets = chunks.map((chunk) => `--- ${chunk.file} (lines ${chunk.start}-${chunk.end})\n${chunk.text}`).join("\n");
  const note = `\n\n<system-reminder>
This is Chat, a conversation: you cannot change the store in this turn. Answer from the store context below. Read a file only if the answer is not in it. If the merchant wants a change, say in plain words what would change and tell them to switch to Build.

<store_files>${fileList}</store_files>
<store_context>
${snippets || "(no matching code; answer from general knowledge or read a file if needed)"}
</store_context>
</system-reminder>`;
  return { note, snippets: chunks.length, reread };
}

/** For tests: forget cached indexes. */
export function resetChatIndexes(): void {
  indexes.clear();
}

/** Shown when a Chat model finishes without writing anything (reasoning only, or only look-ups). */
export const CHAT_NO_ANSWER = "I looked at your project but didn't get a written answer back. Please ask again, or ask about one page or section at a time.";

/** True when a response holds only tool and thinking blocks, so the merchant would see no reply. */
export function hasNoVisibleAnswer(response: string): boolean {
  return !response
    .replace(/<think>[\s\S]*?(<\/think>|$)/g, "")
    .replace(/<(dyad-[a-z-]+)\b[^>]*?(?:\/>|>[\s\S]*?(<\/\1>|$))/g, "")
    .trim();
}
