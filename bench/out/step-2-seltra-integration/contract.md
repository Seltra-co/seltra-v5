# Step 2: Seltra / v5-core integration contract

## Existing request and response contracts

### Builder session

The authenticated frontend calls `POST /api/v5/builder/session` with its Seltra
user bearer token and `{ "tenantId": "<tenant UUID>" }`. The Backend resolves the
user from that bearer token, verifies ownership and active status, and returns:

```json
{
  "coreToken": "<10-minute HS256 JWT>",
  "expiresIn": 600,
  "workspaceId": "<tenant UUID>",
  "creditWorkspaceId": "<user UUID>",
  "coreWorkspaceKey": "<12-hex workspace key>",
  "storeSlug": "<tenant slug>",
  "plan": "<plan>",
  "limits": {}
}
```

The signed Core token carries the user subject and tenant/workspace identity.
The browser's `tenantId` is only a request selector; it is not an authority
claim. Core must authorize using the verified token and Backend entitlement
response.

### Core RPC and preview

The frontend sends builder RPCs directly to
`POST {NEXT_PUBLIC_CORE_URL}/api/rpc/{channel}` using the Backend-issued Core
JWT as the bearer token, `{ "args": [], "undefinedArgs": [] }`, the
`x-seltra-run-id` correlation header, and `x-runtime-session` when a runtime
session has been established. Core validates the signed user/workspace claims
and runtime-session ownership, then forwards the unchanged IPC channel to the
runtime. The Backend does not proxy builder RPCs; it remains responsible for
issuing the Core token and handling authenticated tenant, run/event, ticket,
and business-logic operations.

The event WebSocket remains a direct frontend-to-Core connection authenticated
through the Backend-issued single-use ticket described below. The v5-core
integration does not issue workspace-prewarm or app-prewarm RPCs; runtime
lifecycle and availability remain Core responsibilities.

Preview URLs are returned through the RPC response and must resolve only within
the authenticated tenant's runtime. A preview token must therefore bind the
tenant/workspace as well as the app label.

### WebSocket events

The frontend first calls `POST /api/v5/builder/ws-ticket` with its Seltra bearer
token, `{ "tenantId": "<tenant UUID>", "coreToken": "<core JWT>" }`, and the
correlation header. The Backend rechecks ownership and active status and issues
a persisted, single-use ticket that expires after 30 seconds.

The frontend connects to `/api/events?ticket=<ticket>&runId=<UUID>&cursor=<seq>`.
Core redeems the ticket through
`POST /api/v5/internal/core/ws-ticket/redeem` using
`x-core-service-secret`. The Backend returns the verified user, tenant,
workspace key, store slug, plan, credit identity, and scoped Engine key.
Core then connects that identity only to its tenant runtime and forwards real
runtime frames. The frontend persists workflow events through the Backend run
API; reconnect/replay and terminal state are owned by that persisted event log.

### Entitlements and credits

Core loads `GET /api/v5/internal/core/entitlement/{tenantId}` with the service
secret. The response is authoritative for active status and must match the
token's user, tenant workspace key, and store slug. Cache positive and negative
results with a bounded, explicit TTL and bounded capacity; do not query on each
RPC/model/tool call. Authentication or entitlement failures must not fall back
to the local gateway identity.

At each billable model request, Core calls
`POST /api/v5/internal/core/usage/reserve` with a fresh stable
`reservationId`, `tenantId`, credit `workspaceId`, `userId`, correlated `runId`,
role, and estimated maximum input/output tokens. It must not send the model
request if reservation is rejected or unavailable. After the provider attempt,
Core settles the same reservation through `/usage/settle` with actual tokens
and success/failure. Retries reuse the reservation ID; settlement is not
silently discarded.

### Backend run lifecycle

The frontend starts a run with `POST /api/v5/runs`, using an idempotency key.
The Backend checks project ownership and returns the existing run for a retry
with the same key. Workflow events are posted to
`POST /api/v5/runs/{runId}/events`; the Backend assigns increasing sequence
numbers transactionally and deduplicates an `eventKey`. The authenticated SSE
endpoint `GET /api/v5/runs/{runId}/events?after={seq}` replays events in order
and closes on completed, failed, or stopped terminal states.

The frontend currently owns build workflow event translation and persistence;
Core must not invent progress or independently reopen a terminal run. The
frontend's `CoreClient.traceId` is the cross-service correlation value: Core
request and ticket logs record it, and the frontend copies it to each related
Backend run event as `payload.coreTraceId`. The Backend `run.id` remains the
authoritative run key and is not conflated with this trace ID.

## Backend/Core ownership boundary

The Backend owns the authenticated browser RPC/dispatch boundary: it validates
the Seltra user, tenant, signed Core session, and request correlation, then
forwards to Core. It does not interpret workflow channels, create runtime
sessions, or replace Core's runtime/agent behavior. Core owns RPC authorization,
runtime-session binding, workflow execution, and preview/event production.

## Minimum adapter boundary in v5-core

Add a gateway-side Seltra adapter that:

1. Verifies the Backend-signed Core JWT and validates required identity claims.
2. Calls the Backend entitlement/ticket/credit endpoints with the service
   secret, using bounded caches and explicit invalidation.
3. Resolves an authorized tenant runtime without changing `runtime_main` or its
   IPC/agent behavior; keys runtime sessions, previews, budgets, and model
   tokens by authenticated tenant identity.
4. Reserves and settles usage at the model billing boundary with stable IDs.
5. Keeps the existing Backend run API as the owner of idempotent run creation,
   event ordering, replay, and terminal state.

The adapter belongs in the gateway/server boundary, not the agent runtime.
Explicitly out of scope: Sandbox or workspace-storage replacement, GitHub/R2/
Neon durability, publishing, completion-gate changes, and model/prompt/tool
routing changes.

## Current v5-core gap

`server/src/main.ts` currently verifies the local `seltra_session` cookie,
associates the gateway with one `GATEWAY_WORKSPACE_ID`, and forwards all RPC,
preview, and event traffic to one configured `RUNTIME_RPC_URL`. It does not yet
verify Seltra Core JWTs, consult Backend entitlements, redeem Backend event
tickets, or reserve/settle Backend credits. The existing Seltra frontend and
Backend already implement the session, ticket, credit, and run-event contracts
above.
