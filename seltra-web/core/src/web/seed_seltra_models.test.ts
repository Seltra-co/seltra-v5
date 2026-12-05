import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({ db: {} }));
vi.mock("../main/settings", () => ({ readSettings: vi.fn(), writeSettings: vi.fn() }));

import { getSeltraModelDefinitions, modelForChatMode } from "./seed_seltra_models";

const builder = { provider: "custom::seltra", name: "seltra-builder" };

describe("modelForChatMode", () => {
  afterEach(() => {
    delete process.env.AI_MODEL_CHAT;
  });

  it("defines a Seltra Chat model with a small output cap", () => {
    const chat = getSeltraModelDefinitions().find((model) => model.alias === "seltra-chat");
    expect(chat).toMatchObject({ apiName: "seltra-chat", maxOutputTokens: 1_024, contextWindow: 65_536 });
  });

  it("routes Chat (ask) mode to the Seltra Chat model", () => {
    expect(modelForChatMode(builder, "ask")).toEqual({ provider: "custom::seltra", name: "seltra-chat" });
  });

  it("uses the configured chat model id when set", () => {
    process.env.AI_MODEL_CHAT = "groq:openai/gpt-oss-20b";
    expect(modelForChatMode(builder, "ask").name).toBe("groq:openai/gpt-oss-20b");
  });

  it("leaves Build, Plan, image turns and other providers unchanged", () => {
    expect(modelForChatMode(builder, "local-agent")).toBe(builder);
    expect(modelForChatMode(builder, "plan")).toBe(builder);
    expect(modelForChatMode(builder, "ask", { hasImageAttachments: true })).toBe(builder);
    const other = { provider: "openai", name: "gpt-5" };
    expect(modelForChatMode(other, "ask")).toBe(other);
  });
});
