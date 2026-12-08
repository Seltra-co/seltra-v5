export declare function toolLabel(name: unknown): string
export declare function decodeEntities(value: unknown): string
export declare function readableDiff(raw: unknown): string
export declare function humanErrorMessage(payload: unknown): string
export declare function isToolCallRunning(
  call: { started?: boolean; event?: { seq?: number | string } } | null | undefined,
  records: ReadonlyArray<{ seq: number | string; type: string }>,
  active: boolean,
): boolean
export function plainFailureMessage(payload: unknown): string
