const PLANNING_CONSENT_FAILURE =
  /^(?:User denied permission for (planning_questionnaire|write_app_blueprint)|Required planning tool "(planning_questionnaire|write_app_blueprint)" (?:timed out waiting for a responder|had no responder)\.)$/i;

export function isTerminalPlanningConsentFailure(
  toolName: string,
  message: string,
): boolean {
  if (toolName !== "planning_questionnaire" && toolName !== "write_app_blueprint") {
    return false;
  }
  const match = PLANNING_CONSENT_FAILURE.exec(message);
  return (match?.[1] ?? match?.[2]) === toolName;
}
