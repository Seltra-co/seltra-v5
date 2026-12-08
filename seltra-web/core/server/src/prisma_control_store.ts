import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import type { ControlStore, UsageEvent, WorkspaceRecord } from "./control_store.js";

export class PrismaControlStore implements ControlStore {
  constructor(private readonly prisma: PrismaClient) {}

  async getOrCreateWorkspace(userId: string, requestedId?: string, email = userId): Promise<WorkspaceRecord> {
    const user = await this.prisma.user.upsert({
      where: { email },
      update: {},
      create: { id: userId, email },
    });
    let workspace = await this.prisma.workspace.findFirst({ where: { userId } });
    if (!workspace) {
      workspace = await this.prisma.workspace.create({
        data: { id: requestedId ?? randomWorkspaceId(), userId, status: "ready" },
      });
    }
    return { workspaceId: workspace.id, userId, createdAt: workspace.createdAt.toISOString() };
  }

  async appendUsage(event: UsageEvent): Promise<void> {
    await this.prisma.usageEvent.create({
      data: {
        workspaceId: event.workspaceId,
        role: event.role,
        model: event.model,
        inputTokens: event.inputTokens,
        outputTokens: event.outputTokens,
        cachedInputTokens: event.cachedInputTokens,
        ok: event.ok,
        errorClass: event.errorClass,
        latencyMs: event.latencyMs,
        runId: event.runId,
        estimated: event.estimated,
        createdAt: new Date(event.createdAt),
      },
    });
  }

  async usageCostSince(since: Date) {
    const rows = await this.prisma.usageEvent.groupBy({
      by: ["model"],
      where: { createdAt: { gte: since } },
      _sum: { inputTokens: true, cachedInputTokens: true, outputTokens: true },
    });
    return rows.map((row) => ({
      model: row.model,
      inputTokens: row._sum.inputTokens ?? 0,
      cachedInputTokens: row._sum.cachedInputTokens ?? 0,
      outputTokens: row._sum.outputTokens ?? 0,
    }));
  }

  async usageSince(since: Date) {
    const rows = await this.prisma.usageEvent.findMany({
      where: { createdAt: { gte: since } },
      include: { workspace: { select: { userId: true } } },
      orderBy: { createdAt: "desc" },
      take: 100_000,
    });
    return rows.map((row) => ({
      workspaceId: row.workspaceId,
      userId: row.workspace.userId,
      role: row.role,
      model: row.model,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      cachedInputTokens: row.cachedInputTokens,
      ok: row.ok,
      errorClass: row.errorClass ?? undefined,
      latencyMs: row.latencyMs,
      runId: row.runId ?? "",
      estimated: row.estimated,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async chatCallsSince(since: Date) {
    const rows = await this.prisma.usageEvent.groupBy({
      by: ["workspaceId"],
      where: { role: "chat", createdAt: { gte: since } },
      _count: { _all: true },
    });
    return rows.map((row) => ({ workspaceId: row.workspaceId, count: row._count._all }));
  }

  async listUsage(workspaceId: string): Promise<UsageEvent[]> {
    return (await this.prisma.usageEvent.findMany({ where: { workspaceId }, orderBy: { createdAt: "asc" } })).map((row) => ({
      workspaceId: row.workspaceId,
      role: row.role,
      model: row.model,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      cachedInputTokens: row.cachedInputTokens,
      ok: row.ok,
      errorClass: row.errorClass ?? undefined,
      latencyMs: row.latencyMs,
      runId: row.runId ?? "",
      estimated: row.estimated,
      createdAt: row.createdAt.toISOString(),
    }));
  }
}

function randomWorkspaceId(): string {
  return randomUUID().replaceAll("-", "").slice(0, 12).toLowerCase();
}
