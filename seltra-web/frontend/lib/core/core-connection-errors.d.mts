export declare function builderSessionError(message: string | null | undefined, status?: number): Error & { status?: number }
export declare function isAccessDeniedError(error: unknown): boolean
export declare function isPermanentConnectionError(error: unknown): boolean
export declare function connectionFailureMessage(error: unknown): string
