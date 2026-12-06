import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ModelMessage } from "ai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CHAT_LIMITS,
  chatContextNote,
  compactChatHistory,
  refreshAppIndex,
  resetChatIndexes,
  retrieveChunks,
} from "./chat_context";

let root: string;

function write(rel: string, content: string) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "chat-context-"));
  resetChatIndexes();
  write("src/components/Footer.tsx", 'export const hours = "Mon–Sat 6:00am–7:00pm, Sun 8:00am–2:00pm";\nexport function Footer() { return <footer>Opening hours</footer> }\n');
  write("src/data/products.ts", 'export const products = [{ name: "Butter bread", price: 15 }, { name: "Meat pie", price: 12 }];\n');
  write("src/components/Nav.tsx", 'export const links = [{ to: "/shop", label: "Shop" }, { to: "/visit", label: "Visit us" }];\n');
  write("node_modules/react/index.js", "module.exports = { opening: 'hours hours hours' };\n");
  write("package-lock.json", '{"hours": "hours"}\n');
});

afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("store index cache", () => {
  it("reads every source file once, then only files that changed", () => {
    expect(refreshAppIndex(root).reread).toBe(3);
    expect(refreshAppIndex(root).reread).toBe(0);
    const footer = path.join(root, "src/components/Footer.tsx");
    fs.writeFileSync(footer, 'export const hours = "Daily 7am–8pm";\n');
    fs.utimesSync(footer, new Date(), new Date(Date.now() + 5_000));
    expect(refreshAppIndex(root).reread).toBe(1);
  });

  it("skips dependencies and lockfiles and forgets deleted files", () => {
    const { index } = refreshAppIndex(root);
    expect([...index.files.keys()].sort()).toEqual(["src/components/Footer.tsx", "src/components/Nav.tsx", "src/data/products.ts"]);
    fs.rmSync(path.join(root, "src/data/products.ts"));
    expect([...refreshAppIndex(root).index.files.keys()]).not.toContain("src/data/products.ts");
  });
});

describe("retrieval", () => {
  it("returns the snippet a question is about", () => {
    const { index } = refreshAppIndex(root);
    expect(retrieveChunks(index, "What are the opening hours on Sunday?", 2_000)[0]?.file).toBe("src/components/Footer.tsx");
    expect(retrieveChunks(index, "how much is the meat pie", 2_000)[0]?.file).toBe("src/data/products.ts");
    expect(retrieveChunks(index, "rename the Visit us link", 2_000)[0]?.file).toBe("src/components/Nav.tsx");
  });

  it("puts rules, file list and snippets in the note within the budget", () => {
    const { note, snippets } = chatContextNote(root, "opening hours");
    expect(snippets).toBeGreaterThan(0);
    expect(note).toContain("you cannot change the store");
    expect(note).toContain("src/components/Footer.tsx (lines 1-");
    expect(note.length).toBeLessThan(CHAT_LIMITS.contextChars + 1_500);
  });
});

describe("compactChatHistory", () => {
  it("keeps recent text and the current message, and drops tool calls, results and markup", () => {
    const big = "x".repeat(20_000);
    const messages = [
      { role: "user", content: "Build me a bakery store" },
      { role: "assistant", content: [{ type: "text", text: `<think>${big}</think>Your store is ready.<dyad-write path="src/a.tsx">${big}</dyad-write>` }, { type: "tool-call", toolCallId: "1", toolName: "read_file", input: {} }] },
      { role: "tool", content: [{ type: "tool-result", toolCallId: "1", toolName: "read_file", output: { type: "text", value: big } }] },
      { role: "user", content: "What time do we open on Sunday?" },
    ] as unknown as ModelMessage[];
    const compacted = compactChatHistory(messages);
    expect(compacted.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(compacted[1].content).toBe("Your store is ready.");
    expect(compacted.at(-1)?.content).toBe("What time do we open on Sunday?");
    expect(JSON.stringify(compacted).length).toBeLessThan(1_000);
  });

  it("stays within the history budget on a long project", () => {
    const messages: ModelMessage[] = [];
    for (let i = 0; i < 60; i++) messages.push({ role: "user", content: `request ${i} ${"y".repeat(500)}` }, { role: "assistant", content: `done ${i} ${"z".repeat(2_000)}` });
    messages.push({ role: "user", content: "and now?" });
    const compacted = compactChatHistory(messages);
    const earlierChars = compacted.slice(0, -1).reduce((sum, m) => sum + String(m.content).length, 0);
    expect(earlierChars).toBeLessThanOrEqual(CHAT_LIMITS.historyChars + 10);
    expect(compacted[0].role).toBe("user");
  });
});
