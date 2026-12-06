// Migrated from e2e-tests/local_agent_ask.spec.ts, then converted from the
// node chat-flow harness to the HYBRID harness (real <ChatPanel> over the real
// IPC stack).
//
// Ask mode (Seltra Chat) routes through the local agent in read-only mode.
// Part 1: the ask-read-file fixture reads src/App.tsx with read_file and the
// <dyad-read> tag lands in the assistant message. Part 2: a fresh chat sends
// [dump] and the request payload must contain ONLY Chat's three read tools and
// preserve the engine auth header through the hybrid harness's Node fetch seam.
//
// Dyad Pro engine/gateway calls are routed to the harness fake server via
// `engine: true`.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import fs from "node:fs";
import path from "node:path";

import { screen, waitFor } from "@testing-library/react";

import {
  setupHybridChatHarness,
  type HybridChatHarness,
} from "@/testing/hybrid_chat_harness";
import { h } from "@/testing/hybrid.setup";
import { messages as messagesTable } from "@/db/schema";
import { asc, eq } from "drizzle-orm";

describe("local-agent ask mode (integration)", () => {
  let harness: HybridChatHarness;

  beforeAll(async () => {
    harness = await setupHybridChatHarness({
      electronMock: h,
      engine: true,
      // Custom providers retain their direct transport even with Pro enabled.
      // Select a cloud model to exercise the Engine request contract.
      selectedModel: { provider: "google", name: "gemini-2.5-pro" },
      chatMode: "ask",
      settings: {
        isTestMode: true,
        enableDyadPro: true,
        enableImplementerSubagent: true,
        providerSettings: { auto: { apiKey: { value: "testdyadkey" } } },
        enableCodeExplorer: false,
      },
    });
  }, 60_000);

  afterAll(async () => {
    await harness?.dispose();
  });

  it("runs read-only tools (read_file of App.tsx)", async () => {
    harness.mount();
    await waitFor(
      () => {
        expect(screen.getByTestId("messages-list")).toBeTruthy();
        expect(screen.getByTestId("chat-input-container")).toBeTruthy();
      },
      { timeout: 15_000 },
    );

    // Select Ask mode through the REAL chat-mode selector (persists
    // chatMode="ask" onto the chat row). Without this the submit would fall
    // back to the Pro default mode (local-agent) — `chatMode: "ask"` on the
    // harness only seeds settings.selectedChatMode, which per-chat submits
    // don't read for existing chats.
    await harness.selectChatMode("ask");

    const { send } = await harness.typeInChat("tc=local-agent/ask-read-file");
    send();

    // The agent's final narration renders as message text.
    await waitFor(
      () =>
        expect(
          screen.getByText(
            /This is a simple React component that renders a div with the text/,
          ),
        ).toBeTruthy(),
      { timeout: 20_000 },
    );

    // Gate main-side (db) assertions on the real end-of-stream event.
    await harness.waitForStreamEnd(harness.chatId);
    expect(
      harness.bridge.sentEvents.filter(
        (e) => e.channel === "chat:response:error",
      ),
    ).toHaveLength(0);

    const messages = await harness.db.query.messages.findMany({
      where: eq(messagesTable.chatId, harness.chatId),
      orderBy: [asc(messagesTable.id)],
    });
    const assistant = messages[messages.length - 1];
    expect(assistant.role).toBe("assistant");
    const content = assistant.content;

    expect(content).toContain("Let me look at that file.");
    expect(content).toContain(
      "This is a simple React component that renders a div with the text 'Minimal imported app'. The component is exported as the default export.",
    );

    // The read_file call is recorded, and the file is unchanged (Chat cannot edit).
    expect(content).toMatch(/<dyad-read [^>]*path="src\/App\.tsx"/);
    expect(
      fs.readFileSync(path.join(harness.appDir, "src/App.tsx"), "utf8"),
    ).toContain("Minimal imported app");

    // Every channel the UI invoked had a real handler.
    expect([...harness.bridge.missingChannels]).toEqual([]);
  }, 60_000);

  it("provides only read-only tools in the request payload", async () => {
    // Fresh chat (mirrors the e2e clicking New Chat) so the dump excludes the
    // sandbox tool result with its nondeterministic execution timing.
    const chatId = await harness.createChat();

    harness.mount({ chatId });
    await waitFor(
      () => {
        expect(screen.getByTestId("messages-list")).toBeTruthy();
        expect(screen.getByTestId("chat-input-container")).toBeTruthy();
      },
      { timeout: 15_000 },
    );

    // Select Ask mode through the REAL chat-mode selector for this fresh chat
    // (see note in the previous test).
    await harness.selectChatMode("ask");

    // Baseline-aware end gate: the previous it already produced
    // chat:response:end events on this bridge.
    const streamEnd = harness.waitForNextStreamEnd(chatId);
    const { send } = await harness.typeInChat("[dump]", { chatId });
    send();

    // The dump-path marker streams back and renders as the assistant message.
    await waitFor(
      () => expect(screen.getByText(/dyad-dump-path/)).toBeTruthy(),
      { timeout: 20_000 },
    );

    await streamEnd;
    expect(
      harness.bridge.sentEvents.filter(
        (e) => e.channel === "chat:response:error",
      ),
    ).toHaveLength(0);

    const req = harness.getServerDump({ type: "request" });
    expect(req.parsed.headers.authorization).toBe("Bearer testdyadkey");
    expect(req.parsed.body.model).toBe("[[MODEL]]");

    const tools = (req.parsed.body.tools ?? []) as Array<{
      function?: { name: string; description: string };
      name?: string;
    }>;
    const toolNames = tools.map((t) => t.function?.name ?? t.name).sort();
    // Seltra Chat keeps the three read tools and set_chat_summary (CHAT_TOOL_NAMES in chat_context.ts):
    // the other read-only tools cost ~6k tokens of schemas per call and pushed Chat past Groq's free limit.
    expect(toolNames).toEqual(["grep", "list_files", "read_file", "set_chat_summary"]);
    // Tool descriptions are masked by the harness, keeping the payload
    // snapshot-stable.
    for (const t of tools) {
      const name = t.function?.name ?? t.name;
      const description =
        t.function?.description ?? (t as { description?: string }).description;
      expect(description).toBe(`[[TOOL_DESC:${name}]]`);
    }

    // Every channel the UI invoked had a real handler.
    expect([...harness.bridge.missingChannels]).toEqual([]);
  }, 60_000);

  it("provides Explorer spawning without Implementer in Plan mode", async () => {
    const chatId = await harness.createChat();

    harness.mount({ chatId });
    await waitFor(
      () => {
        expect(screen.getByTestId("messages-list")).toBeTruthy();
        expect(screen.getByTestId("chat-input-container")).toBeTruthy();
      },
      { timeout: 15_000 },
    );
    await harness.selectChatMode("plan");

    const streamEnd = harness.waitForNextStreamEnd(chatId);
    const { send } = await harness.typeInChat("[dump]", { chatId });
    send();

    await waitFor(
      () => expect(screen.getByText(/dyad-dump-path/)).toBeTruthy(),
      { timeout: 20_000 },
    );
    await streamEnd;

    const req = harness.getServerDump({ type: "request" });
    const tools = (req.parsed.body.tools ?? []) as Array<{
      function?: { name: string; description: string };
      name?: string;
    }>;
    const toolNames = tools.map((tool) => tool.function?.name ?? tool.name);
    expect(toolNames).toContain("spawn_agent");
    expect(toolNames).not.toContain("write_file");
    for (const advancedTool of [
      "list_agents",
      "wait_agents",
      "cancel_agent",
      "send_message",
      "followup_task",
    ]) {
      expect(toolNames).not.toContain(advancedTool);
    }

    const spawnAgent = tools.find(
      (tool) => (tool.function?.name ?? tool.name) === "spawn_agent",
    );
    expect(JSON.stringify(spawnAgent)).toContain('"explorer"');
    expect(JSON.stringify(spawnAgent)).not.toContain('"implementer"');
    expect([...harness.bridge.missingChannels]).toEqual([]);
  }, 60_000);
});
