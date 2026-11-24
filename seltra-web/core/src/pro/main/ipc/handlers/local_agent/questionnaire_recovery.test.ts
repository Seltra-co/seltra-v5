import { describe, expect, it } from "vitest";
import { recoverPlanningQuestionnaireValidationError } from "./questionnaire_recovery";

describe("planning questionnaire validation recovery", () => {
  it("retries required questionnaires with the exact validator error", () => {
    const recovery = recoverPlanningQuestionnaireValidationError(
      0,
      "questions.0.options: Too big: expected array to have <=3 items",
      true,
    );

    expect(recovery).toMatchObject({
      attempts: 1,
      reflectionMessage: expect.stringContaining(
        "questions.0.options: Too big: expected array to have <=3 items",
      ),
    });
    expect(recovery).toMatchObject({
      reflectionMessage: expect.stringContaining("at most 3 options"),
    });
    expect(recovery).toMatchObject({
      reflectionMessage: expect.stringContaining(
        "do not call write_app_blueprint",
      ),
    });
    expect(recovery).not.toHaveProperty("terminalError");
  });

  it("terminates after the second invalid questionnaire call", () => {
    const first = recoverPlanningQuestionnaireValidationError(
      0,
      "questions.0.options: Too big",
      true,
    );
    expect(first).toHaveProperty("reflectionMessage");

    const second = recoverPlanningQuestionnaireValidationError(
      first.attempts,
      "questions.1.options: Too big",
      true,
    );

    expect(second).toEqual({
      attempts: 2,
      terminalError:
        "planning_questionnaire failed validation after 2 attempts. Validator error: questions.1.options: Too big",
    });
  });

  it("keeps the skip instruction only when a questionnaire is not required", () => {
    const recovery = recoverPlanningQuestionnaireValidationError(
      0,
      "invalid input",
      false,
    );

    expect(recovery).toMatchObject({
      reflectionMessage: expect.stringContaining("skip it"),
    });
  });
});
