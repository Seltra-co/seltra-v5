import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import {
  ContextSlimmer,
  IMAGE_PART_TOKENS,
  estimateTokens,
  isSlimStub,
  hardTokensForContextWindow,
  slimMessage,
  slimOptionsFromEnv,
  type SlimOptions,
} from "./context_slimming";

const OPTIONS: SlimOptions = { enabled: true, highTokens: 6_000, keepRecentMessages: 6, minChars: 600, minSavingTokens: 0, hardTokens: 0, hardKeepRecentMessages: 4 };
const BIG = "x".repeat(4_000);

const user = (text: string): ModelMessage => ({ role: "user", content: text });
const assistantCall = (id: string, toolName: string, input: unknown): ModelMessage => ({
  role: "assistant",
  content: [{ type: "tool-call", toolCallId: id, toolName, input }],
});
const toolResult = (id: string, toolName: string, output: unknown): ModelMessage => ({
  role: "tool",
  content: [{ type: "tool-result", toolCallId: id, toolName, output }] as never,
});

const writeStep = (n: number): ModelMessage[] => [
  assistantCall(`w${n}`, "write_file", { path: `src/File${n}.tsx`, content: BIG + n }),
  toolResult(`w${n}`, "write_file", { type: "text", value: `Successfully wrote file: src/File${n}.tsx` }),
];

function history(steps: number): ModelMessage[] {
  const messages: ModelMessage[] = [{ role: "system", content: "You are the builder." }, user("Build BeeJu")];
  for (let i = 0; i < steps; i += 1) messages.push(...writeStep(i));
  return messages;
}

const json = (messages: ModelMessage[]) => messages.map((m) => JSON.stringify(m));

describe("slimMessage", () => {
  it("replaces a large write_file body with a stub that keeps the path and size", () => {
    const [call] = writeStep(1);
    const slim = slimMessage(call, 600) as any;
    expect(slim.content[0].toolCallId).toBe("w1");
    expect(slim.content[0].toolName).toBe("write_file");
    expect(slim.content[0].input.path).toBe("src/File1.tsx");
    expect(slim.content[0].input.content).toContain("4001 chars written to src/File1.tsx");
    expect(JSON.stringify(slim).length).toBeLessThan(400);
  });

  it("leaves short writes and unrelated tool calls alone", () => {
    const small = assistantCall("a", "write_file", { path: "a.ts", content: "export {}" });
    expect(slimMessage(small, 600)).toBe(small);
    const other = assistantCall("b", "update_todos", { todos: BIG });
    expect(slimMessage(other, 600)).toBe(other);
  });

  it("trims both strings of a large search_replace but keeps small ones", () => {
    const call = assistantCall("s", "search_replace", { file_path: "src/A.tsx", old_string: BIG, new_string: "tiny" });
    const slim = slimMessage(call, 600) as any;
    expect(slim.content[0].input.old_string).toContain("chars written to src/A.tsx");
    expect(slim.content[0].input.new_string).toBe("tiny");
  });

  it("trims a large read_file result (text and json) and keeps the tool call id for pairing", () => {
    for (const output of [
      { type: "text", value: BIG },
      { type: "json", value: { lines: BIG } },
    ]) {
      const slim = slimMessage(toolResult("r1", "read_file", output), 600) as any;
      expect(slim.content[0].toolCallId).toBe("r1");
      expect(slim.content[0].output.type).toBe("text");
      expect(slim.content[0].output.value).toContain("read_file output");
      expect(slim.content[0].output.value).toContain("Call read_file again");
    }
  });

  it("never touches errors, mixed content, results of unknown tools, or user and system messages", () => {
    const error = toolResult("e", "read_file", { type: "error-text", value: BIG });
    expect(slimMessage(error, 600)).toBe(error);
    const mixed = toolResult("m", "read_file", { type: "content", value: [{ type: "text", text: BIG }] });
    expect(slimMessage(mixed, 600)).toBe(mixed);
    const unknown = toolResult("u", "execute_sql", { type: "text", value: BIG });
    expect(slimMessage(unknown, 600)).toBe(unknown);
    const u = user(BIG);
    expect(slimMessage(u, 600)).toBe(u);
    const sys: ModelMessage = { role: "system", content: BIG };
    expect(slimMessage(sys, 600)).toBe(sys);
  });

  it("does not mutate the message it was given", () => {
    const [call] = writeStep(2);
    const before = JSON.stringify(call);
    slimMessage(call, 600);
    expect(JSON.stringify(call)).toBe(before);
  });

  it("is deterministic: the same message always slims to the same bytes", () => {
    const [call] = writeStep(3);
    expect(JSON.stringify(slimMessage(call, 600))).toBe(JSON.stringify(slimMessage(call, 600)));
  });
});

describe("ContextSlimmer", () => {
  it("does nothing while the history is under the high-water mark", () => {
    const slimmer = new ContextSlimmer(OPTIONS);
    const messages = history(1);
    expect(estimateTokens(messages)).toBeLessThan(OPTIONS.highTokens);
    expect(slimmer.apply(messages)).toBe(messages);
    expect(slimmer.currentBoundary).toBe(0);
  });

  it("past the mark, trims everything older than the recent window and keeps the window intact", () => {
    const slimmer = new ContextSlimmer(OPTIONS);
    const messages = history(8); // ~8k tokens of file bodies
    const out = slimmer.apply(messages);
    expect(slimmer.currentBoundary).toBe(messages.length - OPTIONS.keepRecentMessages);
    expect(estimateTokens(out)).toBeLessThan(estimateTokens(messages) / 2);
    // The recent window is byte-identical to the original.
    expect(json(out.slice(-OPTIONS.keepRecentMessages))).toEqual(json(messages.slice(-OPTIONS.keepRecentMessages)));
    // System and user messages are never trimmed.
    expect(out[0]).toEqual(messages[0]);
    expect(out[1]).toEqual(messages[1]);
    // Same number of messages, same tool-call ids, so call/result pairing is intact.
    expect(out).toHaveLength(messages.length);
    const ids = (ms: ModelMessage[]) => ms.flatMap((m) => (Array.isArray(m.content) ? (m.content as any[]).map((p) => p.toolCallId).filter(Boolean) : []));
    expect(ids(out)).toEqual(ids(messages));
  });

  it("keeps the trimmed prefix byte-identical on following steps, so the prompt cache stays valid", () => {
    const slimmer = new ContextSlimmer(OPTIONS);
    let messages = history(8);
    const first = slimmer.apply(messages);
    const boundary = slimmer.currentBoundary;
    expect(boundary).toBeGreaterThan(0);
    // Two more steps are appended; each is still under the mark after trimming, so nothing jumps.
    for (let i = 8; i < 10; i += 1) {
      messages = [...messages, ...writeStep(i)];
      const next = slimmer.apply(messages);
      if (slimmer.currentBoundary !== boundary) break; // a jump is allowed to change the prefix
      expect(json(next.slice(0, boundary))).toEqual(json(first.slice(0, boundary)));
    }
  });

  it("only moves the boundary forward, in rare jumps, as the history keeps growing", () => {
    // A realistic mark relative to the recent window; with a tiny mark any scheme jumps constantly.
    const slimmer = new ContextSlimmer({ ...OPTIONS, highTokens: 20_000 });
    let messages = history(8);
    const boundaries: number[] = [];
    for (let i = 8; i < 40; i += 1) {
      slimmer.apply(messages);
      boundaries.push(slimmer.currentBoundary);
      messages = [...messages, ...writeStep(i)];
    }
    for (let i = 1; i < boundaries.length; i += 1) expect(boundaries[i]).toBeGreaterThanOrEqual(boundaries[i - 1]);
    const distinct = new Set(boundaries);
    // Far fewer jumps than steps: that is what keeps most steps on a stable cached prefix.
    expect(distinct.size).toBeGreaterThan(1);
    expect(distinct.size).toBeLessThanOrEqual(Math.ceil(boundaries.length / 8));
  });

  it("does not jump on every step when its floor sits near the mark", () => {
    const slimmer = new ContextSlimmer(OPTIONS); // tiny mark: the floor is close to it
    let messages = history(8);
    let jumps = 0;
    let previous = -1;
    for (let i = 8; i < 60; i += 1) {
      slimmer.apply(messages);
      if (slimmer.currentBoundary !== previous) jumps += 1;
      previous = slimmer.currentBoundary;
      messages = [...messages, ...writeStep(i)];
    }
    // Each jump must save at least a fifth of the mark (about a step and a half of writes here), so at
    // most every other step; the realistic-mark test above shows the real, much rarer frequency.
    expect(jumps).toBeLessThanOrEqual(26);
  });

  it("does not jump when the saving is too small to pay for rebuilding the prompt cache", () => {
    // Above the mark, but trimming would remove far less than minSavingTokens: stay put.
    const slimmer = new ContextSlimmer({ ...OPTIONS, highTokens: 6_000, minSavingTokens: 50_000 });
    const messages = history(8);
    expect(estimateTokens(messages)).toBeGreaterThan(6_000);
    expect(slimmer.apply(messages)).toBe(messages);
    expect(slimmer.currentBoundary).toBe(0);
  });

  it("jumps once the saving clears the minimum", () => {
    const slimmer = new ContextSlimmer({ ...OPTIONS, highTokens: 6_000, minSavingTokens: 3_000 });
    slimmer.apply(history(8));
    expect(slimmer.currentBoundary).toBeGreaterThan(0);
  });

  it("keeps a long build's history bounded instead of growing with every file written", () => {
    const slimmer = new ContextSlimmer(OPTIONS);
    let messages = history(0);
    let peakSlim = 0;
    for (let i = 0; i < 60; i += 1) {
      messages = [...messages, ...writeStep(i)];
      peakSlim = Math.max(peakSlim, estimateTokens(slimmer.apply(messages)));
    }
    // 60 files of ~1,000 tokens would be ~60,000 tokens untrimmed.
    expect(estimateTokens(messages)).toBeGreaterThan(55_000);
    expect(peakSlim).toBeLessThan(OPTIONS.highTokens + 4_000);
  });

  it("starts over when the history is replaced by something shorter, and on reset()", () => {
    const slimmer = new ContextSlimmer(OPTIONS);
    slimmer.apply(history(8));
    expect(slimmer.currentBoundary).toBeGreaterThan(0);
    const shorter = history(1);
    expect(slimmer.apply(shorter)).toBe(shorter);
    expect(slimmer.currentBoundary).toBe(0);
    slimmer.apply(history(8));
    slimmer.reset();
    expect(slimmer.currentBoundary).toBe(0);
  });

  it("is a no-op when disabled", () => {
    const slimmer = new ContextSlimmer({ ...OPTIONS, enabled: false });
    const messages = history(20);
    expect(slimmer.apply(messages)).toBe(messages);
  });

  it("never changes the array it was given", () => {
    const slimmer = new ContextSlimmer(OPTIONS);
    const messages = history(8);
    const before = JSON.stringify(messages);
    slimmer.apply(messages);
    expect(JSON.stringify(messages)).toBe(before);
  });
});

describe("slimOptionsFromEnv", () => {
  it("is on by default with sensible thresholds, and can be turned off or tuned", () => {
    expect(slimOptionsFromEnv({} as NodeJS.ProcessEnv)).toEqual({ enabled: true, highTokens: 64_000, keepRecentMessages: 14, minChars: 600, minSavingTokens: 24_000, hardTokens: 0, hardKeepRecentMessages: 4 });
    expect(slimOptionsFromEnv({ AGENT_CONTEXT_SLIMMING: "0" } as NodeJS.ProcessEnv).enabled).toBe(false);
    expect(
      slimOptionsFromEnv({ AGENT_SLIM_HIGH_TOKENS: "9000", AGENT_SLIM_KEEP_RECENT_MESSAGES: "8", AGENT_SLIM_MIN_CHARS: "100" } as NodeJS.ProcessEnv),
    ).toMatchObject({ highTokens: 9_000, keepRecentMessages: 8, minChars: 100 });
    expect(slimOptionsFromEnv({ AGENT_SLIM_HIGH_TOKENS: "junk" } as NodeJS.ProcessEnv).highTokens).toBe(64_000);
  });
});

describe("hard context ceiling", () => {
  const screenshot = (n: number): ModelMessage => ({
    role: "user",
    content: [{ type: "text", text: `screenshot ${n}` }, { type: "image", image: "data:image/png;base64," + "A".repeat(200_000) }] as never,
  });

  it("counts images at their billed size, not their base64 size", () => {
    expect(estimateTokens([screenshot(1)])).toBeLessThan(IMAGE_PART_TOKENS + 50);
    expect(estimateTokens([screenshot(1)])).toBeGreaterThanOrEqual(IMAGE_PART_TOKENS);
  });

  it("derives a ceiling below the context window with room for output", () => {
    expect(hardTokensForContextWindow(262_144, 16_384)).toBe(Math.floor(262_144 * 0.8) - 16_384);
    expect(hardTokensForContextWindow(0)).toBe(0);
  });

  it("trims beyond the cache-friendly rules when a step would exceed the ceiling", () => {
    // Cache rule alone would refuse to jump (minSavingTokens is huge), so only the ceiling can act.
    const slimmer = new ContextSlimmer({ ...OPTIONS, highTokens: 1_000_000, minSavingTokens: 1_000_000, hardTokens: 6_000 });
    const messages = history(20);
    expect(estimateTokens(messages)).toBeGreaterThan(6_000);
    const out = slimmer.apply(messages);
    expect(estimateTokens(out)).toBeLessThanOrEqual(6_000);
    expect(out).toHaveLength(messages.length);
    expect(out[out.length - 1]).toBe(messages[messages.length - 1]);
  });

  it("removes old screenshots before failing, but keeps the newest one", () => {
    const slimmer = new ContextSlimmer({ ...OPTIONS, highTokens: 1_000_000, minSavingTokens: 1_000_000, hardTokens: 5_000, hardKeepRecentMessages: 6 });
    const messages: ModelMessage[] = [user("Build"), screenshot(1), screenshot(2), screenshot(3), screenshot(4)];
    const out = slimmer.apply(messages);
    expect(estimateTokens(out)).toBeLessThanOrEqual(5_000);
    expect(JSON.stringify(out[out.length - 1])).toContain("base64");
    expect(JSON.stringify(out[1])).not.toContain("base64");
  });

  it("does nothing while under the ceiling", () => {
    const slimmer = new ContextSlimmer({ ...OPTIONS, highTokens: 1_000_000, hardTokens: 1_000_000 });
    const messages = history(3);
    expect(slimmer.apply(messages)).toBe(messages);
  });
});

describe("placeholders are never accepted as file content", () => {
  it("recognises the stubs this module writes into the history", () => {
    const written = (slimMessage({ role: "assistant", content: [{ type: "tool-call", toolCallId: "1", toolName: "write_file", input: { path: "src/pages/About.tsx", content: BIG } }] } as ModelMessage, 600).content as any)[0].input.content;
    expect(isSlimStub(written)).toBe(true);
    expect(isSlimStub("[13,261 chars written to src/pages/About.tsx; trimmed to save tokens. Use read_file if you need the current content.]")).toBe(true);
    expect(isSlimStub("[Earlier read_file output (9000 chars) was trimmed to save tokens. Call read_file again if you need it.]")).toBe(true);
  });

  it("leaves real code alone", () => {
    expect(isSlimStub("export default function About() { return <main /> }")).toBe(false);
    expect(isSlimStub("// [12 chars written] is how we log\n" + "x".repeat(500))).toBe(false);
    expect(isSlimStub(undefined)).toBe(false);
  });
});
