/**
 * Keeps a build from drifting into many tiny steps.
 *
 * Measured on 43 real builds (Nov to Dec 2026): a median build made 35 model calls and about half of all calls
 * produced under 500 tokens, each still paying a full round trip. The system prompt already states a step
 * budget; these notes, sent once at fixed points, are what holds the model to it.
 */
export type StepNote = { atStep: number; text: string };

const FIRST_BUILD: StepNote[] = [
  { atStep: 10, text: "You have used 10 steps. Stop exploring. Write every remaining file now, all write_file calls together in one step, and request any images together in that same step." },
  { atStep: 18, text: "You have used 18 steps. Finish now: fix only what is broken, run check_in_browser at most once more, then summarize in a few sentences and stop." },
  { atStep: 28, text: "You have used 28 steps. Do not start anything new. Make the app build, then summarize what is done and what is left." },
];

const EDIT: StepNote[] = [
  { atStep: 6, text: "You have used 6 steps on a change to a working app. Make all remaining edits together in one step; read nothing you do not need to edit." },
  { atStep: 12, text: "You have used 12 steps. Finish the requested change now, then summarize in one or two sentences and stop." },
];

/** The note due at this step, if any. `step` counts model steps in the whole turn, from 0. */
export function stepNote(step: number, kind: "first_build" | "edit"): string | undefined {
  const note = (kind === "first_build" ? FIRST_BUILD : EDIT).find((item) => item.atStep === step);
  return note ? `<system-reminder>\n${note.text}\n</system-reminder>` : undefined;
}
