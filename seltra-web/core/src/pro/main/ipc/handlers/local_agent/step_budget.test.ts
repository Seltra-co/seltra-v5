import { describe, expect, it } from "vitest";
import { stepNote } from "./step_budget";

const dueSteps = (kind: "first_build" | "edit") => Array.from({ length: 60 }, (_, step) => step).filter((step) => stepNote(step, kind));

describe("step budget", () => {
  it("sends each note once, at its step", () => {
    expect(dueSteps("first_build")).toEqual([10, 18, 28]);
    expect(dueSteps("edit")).toEqual([6, 12]);
  });

  it("wraps the note as a system reminder", () => {
    expect(stepNote(6, "edit")).toMatch(/^<system-reminder>\n.+\n<\/system-reminder>$/s);
  });
});
