import { describe, expect, it } from "vitest";
import { ImageGenerationIntentEventSchema } from "./transport";
import { ImageGenerationOperationOutcomeSchema } from "@/ipc/types/image_generation";
import { transition } from "./transition";

describe("Seltra blueprint image-generation contract", () => {
  it("accepts the dashboard payload shape and preserves the asset slot", () => {
    const firstEvent = {
      type: "SUBMIT",
      requestId: "first-request",
      operationId: "first-operation",
      job: {
        id: "hero-job",
        startedAt: 1,
        prompt: "A premium landscape hero photo",
        themeMode: "plain",
        targetAppId: 7,
        targetAppName: "App",
        assetSlot: "hero",
        source: "chat",
      },
    } as const;
    const parsed = ImageGenerationIntentEventSchema.parse(firstEvent);
    const first = transition({ jobs: [] }, parsed);
    expect(first.kind).toBe("applied");
    if (first.kind !== "applied") throw new Error("valid image job was rejected");
    expect(first.commands).toContainEqual(expect.objectContaining({
      type: "GenerateImage",
      params: expect.objectContaining({ assetSlot: "hero" }),
    }));

    const secondEvent = ImageGenerationIntentEventSchema.parse({
      ...firstEvent,
      requestId: "second-request",
      operationId: "second-operation",
      job: { ...firstEvent.job, id: "trust-job", assetSlot: "trust-photo" },
    });
    const second = transition(first.state, secondEvent);
    expect(second.kind).toBe("applied");
    if (second.kind !== "applied") throw new Error("second slot was rejected");
    expect(second.state.jobs).toHaveLength(2);
    expect(second.commands).toContainEqual(expect.objectContaining({
      type: "GenerateImage",
      params: expect.objectContaining({ assetSlot: "trust-photo" }),
    }));
  });

  it("rejects invalid jobs through the real schema", () => {
    expect(() => ImageGenerationIntentEventSchema.parse({
      type: "SUBMIT",
      requestId: "bad",
      operationId: "bad",
      job: { id: "bad", prompt: "", themeMode: "plain", targetAppId: 7, targetAppName: "App", startedAt: 1 },
    })).toThrow();
  });

  it("returns the public asset path in the wait-for-operation success outcome", () => {
    const event = ImageGenerationIntentEventSchema.parse({
      type: "SUBMIT",
      requestId: "request",
      operationId: "operation",
      job: {
        id: "hero-job", startedAt: 1, prompt: "A hero", themeMode: "plain",
        targetAppId: 7, targetAppName: "App", assetSlot: "hero", source: "chat",
      },
    });
    const submitted = transition({ jobs: [] }, event);
    if (submitted.kind !== "applied") throw new Error("valid image job was rejected");
    const generate = submitted.commands.find((command) => command.type === "GenerateImage");
    if (!generate || generate.type !== "GenerateImage") throw new Error("generation command missing");
    const succeeded = transition(submitted.state, {
      type: "JOB_SUCCEEDED",
      jobId: generate.jobId,
      invocationRef: generate.invocationRef,
      result: {
        fileName: "hero.png", appId: 7, appName: "App", appPath: "/app",
        filePath: "/app/hero.png", publicAssetPath: "public/assets/hero.png",
      },
    });
    if (succeeded.kind !== "applied") throw new Error("success was not applied");
    expect(ImageGenerationOperationOutcomeSchema.parse(succeeded.outcomes?.[0]?.outcome)).toMatchObject({
      kind: "succeeded",
      result: { fileName: "hero.png", publicAssetPath: "public/assets/hero.png" },
    });
  });
});
