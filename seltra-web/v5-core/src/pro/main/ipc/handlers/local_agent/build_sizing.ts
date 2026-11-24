/**
 * Plan-level build sizing.
 *
 * The planner records how big the app is (`complexity` on the app blueprint). Once the user approves
 * the blueprint, the build turn uses that size for two things: a hard ceiling on model steps, and a
 * short instruction that tells the builder its tier and its todo budget. Without this, a trivial
 * counter app ran the same multi-todo review loop as a full application (about 30 steps).
 */
export const BUILD_COMPLEXITIES = ["trivial", "standard", "full"] as const;
export type BuildComplexity = (typeof BUILD_COMPLEXITIES)[number];

type Tier = {
  /** Hard ceiling on model steps for the build turn; leaves headroom above the target. */
  stepCap: number;
  /** The step count the builder should aim for. */
  targetSteps: number;
  /** Maximum number of todo items the builder may track. */
  maxTodos: number;
  describe: string;
};

export const BUILD_TIERS: Record<BuildComplexity, Tier> = {
  trivial: {
    stepCap: 14,
    targetSteps: 6,
    maxTodos: 2,
    describe:
      "a single-purpose app (one page, a few components). Write every file in one step, run type checks once, then summarize and stop.",
  },
  standard: {
    stepCap: 40,
    targetSteps: 20,
    maxTodos: 5,
    describe:
      "a small multi-page app or landing site. Write files in a few batches grouped by layer (shell and routing, shared components, pages).",
  },
  full: {
    stepCap: 90,
    targetSteps: 45,
    maxTodos: 8,
    describe:
      "a full application (accounts, data, payments, many screens). Build feature by feature, writing each feature's files together.",
  },
};

export type BuildSizing = {
  complexity: BuildComplexity;
  stepCap: number;
  prompt: string;
};

/**
 * Sizing for a build turn, or undefined when there is no approved, sized blueprint (follow-up edits,
 * apps built before this field existed): those keep the normal step limit.
 */
export function buildSizingFor(
  blueprint: { complexity?: BuildComplexity; approved?: boolean } | undefined,
): BuildSizing | undefined {
  if (!blueprint?.approved || !blueprint.complexity) return undefined;
  const tier = BUILD_TIERS[blueprint.complexity];
  if (!tier) return undefined;
  const label = blueprint.complexity.toUpperCase();
  return {
    complexity: blueprint.complexity,
    stepCap: tier.stepCap,
    prompt: `<seltra_build_size tier="${blueprint.complexity}">
The planner sized this app ${label}: ${tier.describe}
- Aim to finish in about ${tier.targetSteps} model steps. The build is stopped automatically at ${tier.stepCap} steps, so do not spend steps on exploration or review.
- Track at most ${tier.maxTodos} todo items, and only for building work. Never add review, QA, refine or polish todos.
- Issue all independent write_file calls for a batch in the SAME step.
</seltra_build_size>`,
  };
}

/** The step limit for a turn: the user's setting, lowered to the tier's ceiling when one applies. */
export function effectiveStepLimit(
  configured: number,
  sizing: BuildSizing | undefined,
): number {
  return sizing ? Math.min(configured, sizing.stepCap) : configured;
}
