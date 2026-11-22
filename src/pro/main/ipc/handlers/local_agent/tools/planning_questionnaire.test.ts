import { expect, it, vi } from "vitest";
import { planningQuestionnaireTool } from "./planning_questionnaire";
import type { AgentContext } from "./types";
const mocks = vi.hoisted(() => ({
  persist: vi.fn(),
  request: vi.fn(),
  park: vi.fn(),
}));
vi.mock("@/user_input/main", () => ({
  userInputRegistry: { request: mocks.request, park: mocks.park },
}));
vi.mock("@/user_input/questionnaire_journal", () => ({
  persistQuestionnaire: mocks.persist,
}));
it.each([false, true])(
  "journals only Claude-owned questionnaire requests (%s)",
  async (persistQuestionnaireRecovery) => {
    vi.clearAllMocks();
    mocks.park.mockResolvedValue({
      kind: "questionnaire",
      answers: { label: "Hello" },
    });
    const ctx = {
      chatId: 7,
      persistQuestionnaireRecovery,
      onXmlComplete: vi.fn(),
    } as unknown as AgentContext;
    await expect(
      planningQuestionnaireTool.execute(
        { questions: [{ id: "label", type: "text", question: "Label?" }] },
        ctx,
      ),
    ).resolves.toContain("Hello");
    expect(mocks.persist).toHaveBeenCalledTimes(
      persistQuestionnaireRecovery ? 1 : 0,
    );
    expect(mocks.request).toHaveBeenCalledWith(
      expect.objectContaining({
        requiresRecovery: persistQuestionnaireRecovery,
      }),
      expect.any(String),
    );
  },
);

it("accepts up to three options and rejects four-option choices", async () => {
  const threeOptions = {
    questions: [
      {
        type: "radio" as const,
        question: "Which style?",
        options: ["Minimal", "Colorful", "Dark"],
      },
    ],
  };
  const fourOptions = {
    questions: [
      {
        type: "radio",
        question: "Which style?",
        options: ["Minimal", "Colorful", "Dark", "Classic"],
      },
    ],
  };

  expect(planningQuestionnaireTool.inputSchema.safeParse(threeOptions).success)
    .toBe(true);
  expect(planningQuestionnaireTool.inputSchema.safeParse(fourOptions).success)
    .toBe(false);

  vi.clearAllMocks();
  mocks.park.mockResolvedValue({
    kind: "questionnaire",
    answers: { q_1: "Dark" },
  });
  const ctx = {
    chatId: 7,
    onXmlComplete: vi.fn(),
    appBlueprintQuestionnaireCompleted: false,
  } as unknown as AgentContext;
  await planningQuestionnaireTool.execute(threeOptions, ctx);
  expect(mocks.request).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: "questionnaire",
      questions: [
        expect.objectContaining({ options: threeOptions.questions[0].options }),
      ],
    }),
    expect.any(String),
  );
  expect(mocks.request).toHaveBeenCalledOnce()
  expect(ctx.appBlueprintQuestionnaireCompleted).toBe(true)
});
