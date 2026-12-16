/**
 * Where a half-answered questionnaire is kept. The request id alone is not enough: every new build's first
 * questions share one id, so the answers to an earlier build's questions were applied to the next build's.
 */
export function questionnaireDraftKey(requestId: string, questions: Array<{ id: string; question: string }>): string {
  let hash = 5381
  for (const char of questions.map((question) => `${question.id}:${question.question}`).join('\n')) {
    hash = ((hash * 33) ^ char.charCodeAt(0)) >>> 0
  }
  return `seltra:core:questionnaire:${requestId}:${hash.toString(36)}`
}
