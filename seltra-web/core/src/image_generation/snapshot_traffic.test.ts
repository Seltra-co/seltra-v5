import { describe, expect, it } from "vitest";
import type { RequestId } from "@/distributed_machines/request_identity";
import { transition } from "./transition";
import { projectImageGenerationRemoteSnapshot } from "./transport";
import type { ImageGenerationActorState } from "./state";

/**
 * How many bytes the image-generation machine sends to the browser during a build's image step.
 *
 * Every applied change re-sends the WHOLE job list (each job carries its prompt, up to 1,900 characters,
 * and its error, up to 500), and terminal jobs stay in the list for 30 minutes. Every `subscribe` call
 * answers with the whole list too. So the bytes grow with jobs x changes. The gateway closes the
 * browser socket (1009) once 4 MB are waiting to be sent.
 *
 * Measured with the real transition and projection, not a model of them.
 */
const PROMPT = "Visual brief: ".padEnd(1_700, "warm earthy product photograph of shea butter in a clay bowl, ");
const ERROR = "OUT_OF_CREDITS: ".padEnd(420, "Your Seltra account has insufficient credits. Credits are shared across your projects. ");

function measure(attempts: Array<{ slot: number; ok: boolean }>, options: { subscribePerAttempt: boolean }) {
  let state: ImageGenerationActorState = { jobs: [] };
  let revision = 0;
  let bytes = 0;
  const send = () => {
    revision += 1;
    bytes += Buffer.byteLength(JSON.stringify({
      channel: "distributed-machine:snapshot",
      payload: {
        protocolVersion: 1, machineId: "image_generation", encodedKey: { scope: "jobs" },
        actorInstanceId: "actor-1", revision,
        encodedState: projectImageGenerationRemoteSnapshot(state, revision),
      },
    }));
  };
  if (!options.subscribePerAttempt) send();
  attempts.forEach(({ slot, ok }, index) => {
    const id = `job-${index}`;
    if (options.subscribePerAttempt) send();
    const submitted = transition(state, {
      type: "SUBMIT",
      requestId: `request-${index}` as RequestId,
      operationId: `operation-${index}`,
      job: { id, startedAt: index, prompt: PROMPT, themeMode: "plain", targetAppId: 7, targetAppName: "Ama's Shea", assetSlot: `slot-${slot}`, source: "chat" },
    });
    state = submitted.state;
    send();
    const ref = state.jobs.find(({ job }) => job.id === id)!.activeInvocationRef!;
    state = transition(state, ok
      ? { type: "JOB_SUCCEEDED", jobId: id, invocationRef: ref, result: { fileName: `${id}.jpg`, filePath: `/app/public/assets/${id}.jpg`, appPath: "/app", appId: 7, appName: "Ama's Shea", publicAssetPath: `public/assets/slot-${slot}.jpg` } }
      : { type: "JOB_FAILED", jobId: id, invocationRef: ref, message: ERROR, kind: "provider" }).state;
    send();
  });
  return bytes;
}

const slots = (count: number) => Array.from({ length: count }, (_, slot) => slot);
const MB = 1024 * 1024;

describe("image-generation snapshot traffic to the browser", () => {
  it("a build whose images all fail, retried 3 times each with a subscribe per attempt, sends more than the 4 MB limit", () => {
    const failedRun = slots(12).flatMap((slot) => [0, 1, 2].map(() => ({ slot, ok: false })));
    const bytes = measure(failedRun, { subscribePerAttempt: true });
    console.info(`failed run (12 slots x 3 attempts): ${(bytes / MB).toFixed(2)} MB`);
    expect(bytes).toBeGreaterThan(4 * MB);
  });

  it("a build whose images succeed stays far below it", () => {
    const bytes = measure(slots(11).map((slot) => ({ slot, ok: true })), { subscribePerAttempt: true });
    console.info(`successful run (11 slots): ${(bytes / MB).toFixed(2)} MB`);
    expect(bytes).toBeLessThan(1 * MB);
  });

  it("with credit refusals not retried and one subscribe per build, a fully failed build stays below 1 MB", () => {
    const bytes = measure(slots(12).map((slot) => ({ slot, ok: false })), { subscribePerAttempt: false });
    console.info(`failed run after the fix (12 slots, no retries, one subscribe): ${(bytes / MB).toFixed(2)} MB`);
    expect(bytes).toBeLessThan(1 * MB);
  });
});
