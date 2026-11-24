export const MAX_PLANNING_QUESTIONNAIRE_REPAIR_ATTEMPTS = 2;

export type PlanningQuestionnaireRecovery =
  | { attempts: number; reflectionMessage: string }
  | { attempts: number; terminalError: string };

export function recoverPlanningQuestionnaireValidationError(
  attempts: number,
  errorDetail: string,
  questionnaireRequired: boolean,
): PlanningQuestionnaireRecovery {
  const nextAttempts = attempts + 1;
  if (nextAttempts >= MAX_PLANNING_QUESTIONNAIRE_REPAIR_ATTEMPTS) {
    return {
      attempts: nextAttempts,
      terminalError: `planning_questionnaire failed validation after ${nextAttempts} attempts. Validator error: ${errorDetail}`,
    };
  }

  const base = `planning_questionnaire failed validation. Validator error: ${errorDetail}`;
  return {
    attempts: nextAttempts,
    reflectionMessage: questionnaireRequired
      ? `[System] ${base} Call planning_questionnaire again with corrected arguments. Each question may have at most 3 options. Correct only the offending question(s), preserve all valid questions, and do not call write_app_blueprint until the questionnaire succeeds.`
      : `[System] ${base} Review the tool's input schema, fix the issue, and re-call planning_questionnaire with correct arguments. If you do not need a questionnaire for this request, skip it and proceed with planning.`,
  };
}
