export declare const SILENT_CORE_CHANNELS: Set<string>
export declare const isCoreFailureFrame: (channel: unknown, payload?: unknown) => boolean
export declare const isSilentCoreChannel: (channel: unknown, payload?: unknown) => channel is string
