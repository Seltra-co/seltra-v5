import { z } from "zod";
import {
  defineEvent,
  createEventClient,
  defineContract,
  createClient,
} from "../contracts/core";

// =============================================================================
// App Blueprint Schemas
// =============================================================================

export const APP_BLUEPRINT_VISUAL_TYPES = [
  "logo",
  "photo",
  "illustration",
  "icon",
  "background",
  "other",
] as const;

export const AppBlueprintVisualTypeSchema = z.enum(APP_BLUEPRINT_VISUAL_TYPES);

export const AppBlueprintVisualSchema = z.object({
  id: z.string(),
  type: AppBlueprintVisualTypeSchema,
  description: z.string(),
  prompt: z.string(),
});

export type AppBlueprintVisual = z.infer<typeof AppBlueprintVisualSchema>;

/**
 * Seltra project capability declaration, decided at planning time (before any code is written). The backend
 * re-validates and cross-checks it, so this shape is intentionally permissive about unknown future fields.
 */
export const AppBlueprintCapabilitiesSchema = z.object({
  applicationType: z.enum([
    "static",
    "dynamic",
    "data_driven",
    "authenticated",
    "commerce",
    "marketplace",
    "full_stack",
  ]),
  data: z.object({
    required: z.boolean(),
    purpose: z.array(z.string()).max(8).optional(),
    collections: z
      .array(
        z.object({
          name: z.string(),
          access: z.enum(["public_create", "public_read", "owner", "admin"]),
          fields: z
            .record(z.string(), z.enum(["string", "number", "boolean", "date", "json"]))
            .optional(),
        }),
      )
      .max(24)
      .optional(),
  }),
  authentication: z.object({
    required: z.boolean(),
    methods: z.array(z.enum(["email_password", "magic_link", "oauth"])).optional(),
    roles: z.array(z.string()).max(8).optional(),
  }),
  storage: z.object({
    fileStorageRequired: z.boolean(),
    categories: z.array(z.string()).max(8).optional(),
  }),
  commerce: z
    .object({
      required: z.boolean(),
      catalog: z.boolean().optional(),
      orders: z.boolean().optional(),
      customerAccounts: z.boolean().optional(),
    })
    .optional(),
  email: z
    .object({ required: z.boolean(), purposes: z.array(z.string()).optional() })
    .optional(),
  integrations: z.array(z.string()).max(12).optional(),
  confidence: z.enum(["high", "medium", "low"]).optional(),
  clarification: z.string().optional(),
});

export type AppBlueprintCapabilities = z.infer<
  typeof AppBlueprintCapabilitiesSchema
>;

/** Structured starter catalog for commerce apps. Persisted by Seltra into the merchant's canonical Products. */
export const AppBlueprintCatalogSchema = z.object({
  products: z
    .array(
      z.object({
        name: z.string(),
        description: z.string().optional(),
        price: z.union([z.string(), z.number()]),
        currency: z.string().optional(),
        category: z.string().optional(),
        sku: z.string().optional(),
        tags: z.array(z.string()).optional(),
        images: z
          .array(z.object({ url: z.string(), alt: z.string().optional() }))
          .optional(),
        variants: z
          .array(z.object({ name: z.string(), value: z.string() }))
          .optional(),
      }),
    )
    .max(60),
});

export const AppBlueprintDataSchema = z.object({
  appName: z.string(),
  userPrompt: z.string(),
  attachments: z.array(z.string()).optional().default([]),
  templateId: z.string(),
  themeId: z.string(),
  designDirection: z.string(),
  primaryColor: z.string(),
  visuals: z.array(AppBlueprintVisualSchema).optional().default([]),
  /** How big the app is, decided by the planner; sizes the build turn (see build_sizing.ts). */
  complexity: z.enum(["trivial", "standard", "full"]).optional(),
  /** What the app needs (database, auth, files, commerce), declared before the build. */
  capabilities: AppBlueprintCapabilitiesSchema.optional(),
  /** Starter catalog for commerce apps (becomes the merchant's editable Products). */
  catalog: AppBlueprintCatalogSchema.optional(),
});

export type AppBlueprintData = z.infer<typeof AppBlueprintDataSchema>;

export const AppBlueprintUpdatePayloadSchema = z.object({
  chatId: z.number(),
  data: AppBlueprintDataSchema,
});

export type AppBlueprintUpdatePayload = z.infer<
  typeof AppBlueprintUpdatePayloadSchema
>;

export const AppBlueprintVisualsUpdatePayloadSchema = z.object({
  chatId: z.number(),
  visuals: z.array(AppBlueprintVisualSchema),
  complete: z.boolean().optional().default(false),
});

export type AppBlueprintVisualsUpdatePayload = z.infer<
  typeof AppBlueprintVisualsUpdatePayloadSchema
>;

export const AppBlueprintApproveSchema = z.object({
  chatId: z.number(),
});

export type AppBlueprintApprovePayload = z.infer<
  typeof AppBlueprintApproveSchema
>;

export const APP_BLUEPRINT_EDITABLE_FIELDS = [
  "appName",
  "templateId",
  "themeId",
  "designDirection",
  "primaryColor",
] as const;

export const AppBlueprintEditableFieldSchema = z.enum(
  APP_BLUEPRINT_EDITABLE_FIELDS,
);

export type AppBlueprintEditableField = z.infer<
  typeof AppBlueprintEditableFieldSchema
>;

export const AppBlueprintFieldEditSchema = z.object({
  chatId: z.number(),
  field: AppBlueprintEditableFieldSchema,
  value: z.string(),
});

export type AppBlueprintFieldEditPayload = z.infer<
  typeof AppBlueprintFieldEditSchema
>;

export const APP_BLUEPRINT_VISUAL_EDITABLE_FIELDS = [
  "prompt",
  "description",
] as const;

export const AppBlueprintVisualEditableFieldSchema = z.enum(
  APP_BLUEPRINT_VISUAL_EDITABLE_FIELDS,
);

export type AppBlueprintVisualEditableField = z.infer<
  typeof AppBlueprintVisualEditableFieldSchema
>;

export const AppBlueprintVisualEditSchema = z.object({
  chatId: z.number(),
  visualId: z.string(),
  field: AppBlueprintVisualEditableFieldSchema,
  value: z.string(),
});

export type AppBlueprintVisualEditPayload = z.infer<
  typeof AppBlueprintVisualEditSchema
>;

export const AppBlueprintAddVisualSchema = z.object({
  chatId: z.number(),
  type: AppBlueprintVisualTypeSchema,
  description: z.string(),
  prompt: z.string(),
});

export type AppBlueprintAddVisualPayload = z.infer<
  typeof AppBlueprintAddVisualSchema
>;

export const AppBlueprintRemoveVisualSchema = z.object({
  chatId: z.number(),
  visualId: z.string(),
});

export type AppBlueprintRemoveVisualPayload = z.infer<
  typeof AppBlueprintRemoveVisualSchema
>;

export const AppBlueprintApprovedSchema = z.object({
  chatId: z.number(),
});

export type AppBlueprintApprovedPayload = z.infer<
  typeof AppBlueprintApprovedSchema
>;

export const AppBlueprintTimeoutSchema = z.object({
  chatId: z.number(),
});

export type AppBlueprintTimeoutPayload = z.infer<
  typeof AppBlueprintTimeoutSchema
>;

// =============================================================================
// App Blueprint Events (Main -> Renderer)
// =============================================================================

export const appBlueprintEvents = {
  update: defineEvent({
    channel: "app-blueprint:update",
    payload: AppBlueprintUpdatePayloadSchema,
  }),

  visualsUpdate: defineEvent({
    channel: "app-blueprint:visuals-update",
    payload: AppBlueprintVisualsUpdatePayloadSchema,
  }),

  approved: defineEvent({
    channel: "app-blueprint:approved",
    payload: AppBlueprintApprovedSchema,
  }),

  timeout: defineEvent({
    channel: "app-blueprint:timeout",
    payload: AppBlueprintTimeoutSchema,
  }),
} as const;

// =============================================================================
// App Blueprint Contracts (Renderer -> Main)
// =============================================================================

export const appBlueprintContracts = {
  approve: defineContract({
    channel: "app-blueprint:approve",
    input: AppBlueprintApproveSchema,
    output: z.void(),
    invalidates: (input) => [
      { family: "apps" },
      { family: "chat", chatId: input.chatId },
    ],
  }),

  editField: defineContract({
    channel: "app-blueprint:edit-field",
    input: AppBlueprintFieldEditSchema,
    output: z.void(),
  }),

  editVisual: defineContract({
    channel: "app-blueprint:edit-visual",
    input: AppBlueprintVisualEditSchema,
    output: z.void(),
  }),

  addVisual: defineContract({
    channel: "app-blueprint:add-visual",
    input: AppBlueprintAddVisualSchema,
    output: z.object({ visualId: z.string() }),
  }),

  removeVisual: defineContract({
    channel: "app-blueprint:remove-visual",
    input: AppBlueprintRemoveVisualSchema,
    output: z.void(),
  }),
} as const;

// =============================================================================
// App Blueprint Clients
// =============================================================================

export const appBlueprintEventClient = createEventClient(appBlueprintEvents);

export const appBlueprintClient = createClient(appBlueprintContracts);
