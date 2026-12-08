import { describe, expect, it } from "vitest";
import { hasNoVisibleAnswer } from "./chat_context";

describe("a Chat turn with no reply", () => {
  it("is detected when there are only thinking and tool blocks", () => {
    expect(hasNoVisibleAnswer('<think>hm</think>\n<dyad-read path="a.tsx"></dyad-read>\n<dyad-list-files directory="src" />')).toBe(true);
    expect(hasNoVisibleAnswer("")).toBe(true);
  });

  it("leaves real answers alone", () => {
    expect(hasNoVisibleAnswer('<dyad-read path="a.tsx"></dyad-read>\nThe button is green.')).toBe(false);
  });
});
