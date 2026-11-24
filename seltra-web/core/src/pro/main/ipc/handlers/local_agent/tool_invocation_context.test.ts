import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentContext } from "./tools/types";

const registryMocks = vi.hoisted(() => ({
  request: vi.fn(() => "request-1"),
  park: vi.fn(),
}));

vi.mock("@/user_input/main", () => ({
  userInputRegistry: registryMocks,
}));

import { buildAgentToolSet, withInvocationCallbacks } from "./tool_definitions";

describe("withInvocationCallbacks", () => {
  it("overrides only the XML callbacks and writes through to the turn ctx", () => {
    const turnStream = vi.fn();
    const turnComplete = vi.fn();
    const ctx = {
      chatId: 7,
      onXmlStream: turnStream,
      onXmlComplete: turnComplete,
    } as unknown as AgentContext;
    const invocationStream = vi.fn();
    const invocationComplete = vi.fn();

    const view = withInvocationCallbacks(ctx, {
      onXmlStream: invocationStream,
      onXmlComplete: invocationComplete,
    });

    view.onXmlComplete("<done/>");
    expect(invocationComplete).toHaveBeenCalledWith("<done/>");
    expect(turnComplete).not.toHaveBeenCalled();
    expect(view.chatId).toBe(7);

    // Regression: a shallow `{ ...ctx }` copy dropped these writes.
    view.appBlueprintQuestionnaireCompleted = true;
    view.isSharedModulesChanged = true;
    expect(ctx.appBlueprintQuestionnaireCompleted).toBe(true);
    expect(ctx.isSharedModulesChanged).toBe(true);

    // Reassigning a per-invocation callback must not leak onto the turn ctx.
    view.onXmlStream = vi.fn();
    expect(ctx.onXmlStream).toBe(turnStream);
  });
});

describe("buildAgentToolSet with tool activity reporting", () => {
  beforeEach(() => {
    registryMocks.request.mockClear();
    registryMocks.park.mockReset();
  });

  it("keeps planning_questionnaire completion on the turn ctx so write_app_blueprint can see it", async () => {
    registryMocks.park.mockResolvedValue({
      kind: "questionnaire",
      answers: { conversion: "Request a quote" },
    });
    const onToolActivity = vi.fn(async () => undefined);
    const ctx = {
      appId: 1,
      appPath: "/tmp/unused-questionnaire-app",
      chatId: 1,
      isDyadPro: false,
      onXmlComplete: vi.fn(),
      onXmlStream: vi.fn(),
      onToolActivity,
      requireConsent: vi.fn(async () => true),
      referencedApps: new Map(),
      abortSignal: new AbortController().signal,
    } as unknown as AgentContext;

    const tools = buildAgentToolSet(ctx, {});
    expect(tools.planning_questionnaire).toBeDefined();

    await tools.planning_questionnaire.execute(
      {
        questions: [
          {
            id: "conversion",
            type: "text",
            question: "What should a customer do after browsing?",
          },
        ],
      },
      // A toolCallId plus onToolActivity selects the per-invocation context.
      { toolCallId: "call-questionnaire-1" },
    );

    expect(onToolActivity).toHaveBeenCalled();
    expect(ctx.appBlueprintQuestionnaireCompleted).toBe(true);
  });
});
