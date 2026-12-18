import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, lt } from "drizzle-orm";
import { z } from "zod";

import { PROJECTS_STORE_NAME } from "~/lib/plannerDatabase";
import type { PlannerDatabase } from "~/server/db/database";
import { plannerRecords, sentPlans } from "~/server/db/schema";

/** A plan nobody picked up leaves the list after this long (ADR 0014). */
export const SENT_PLAN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Per user; the oldest beyond this are dropped on insert. */
export const MAX_SENT_PLANS_PER_USER = 20;
export const MAX_SENT_PLAN_BODY_BYTES = 1024;

/** `{ projectId }` of a plan already saved on the server. */
export const sentPlanSubmissionSchema = z.object({
  projectId: z.string().trim().min(1).max(200),
});

export type SentPlan = {
  id: string;
  projectId: string;
  /** Product number, else line number, else `null`. */
  title: string | null;
  createdAt: Date;
};

function expiredBefore(now: Date): Date {
  return new Date(now.getTime() - SENT_PLAN_TTL_MS);
}

function titleOf(json: Record<string, unknown>): string | null {
  for (const key of ["productNumber", "projectNumber"]) {
    const value = json[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

/** The stored, not deleted project with this id, or `null`. */
async function liveProject(db: PlannerDatabase, projectId: string) {
  const [row] = await db
    .select({ json: plannerRecords.json })
    .from(plannerRecords)
    .where(
      and(
        eq(plannerRecords.store, PROJECTS_STORE_NAME),
        eq(plannerRecords.id, projectId),
        eq(plannerRecords.deleted, false),
      ),
    );
  return row ?? null;
}

/**
 * Adds the plan to the user's list. Sending the same plan again moves it to
 * the top instead of listing it twice. `null` when no such plan is stored.
 */
export async function addSentPlan(
  db: PlannerDatabase,
  userId: string,
  input: z.output<typeof sentPlanSubmissionSchema>,
  now: Date,
): Promise<SentPlan | null> {
  const project = await liveProject(db, input.projectId);
  if (!project) return null;
  const id = randomUUID();
  await db.transaction(async (tx) => {
    await tx
      .delete(sentPlans)
      .where(
        and(
          eq(sentPlans.userId, userId),
          lt(sentPlans.createdAt, expiredBefore(now)),
        ),
      );
    await tx
      .delete(sentPlans)
      .where(
        and(
          eq(sentPlans.userId, userId),
          eq(sentPlans.projectId, input.projectId),
        ),
      );
    await tx
      .insert(sentPlans)
      .values({ id, userId, projectId: input.projectId, createdAt: now });
    const overflow = await tx
      .select({ id: sentPlans.id })
      .from(sentPlans)
      .where(eq(sentPlans.userId, userId))
      .orderBy(desc(sentPlans.createdAt), desc(sentPlans.id))
      .offset(MAX_SENT_PLANS_PER_USER);
    for (const row of overflow) {
      await tx.delete(sentPlans).where(eq(sentPlans.id, row.id));
    }
  });
  return {
    id,
    projectId: input.projectId,
    title: titleOf(project.json),
    createdAt: now,
  };
}

/**
 * The user's unexpired sent plans, newest first. Drops expired entries and
 * entries whose plan was deleted meanwhile.
 */
export async function listSentPlans(
  db: PlannerDatabase,
  userId: string,
  now: Date,
): Promise<SentPlan[]> {
  await db
    .delete(sentPlans)
    .where(
      and(
        eq(sentPlans.userId, userId),
        lt(sentPlans.createdAt, expiredBefore(now)),
      ),
    );
  const rows = await db
    .select({
      id: sentPlans.id,
      projectId: sentPlans.projectId,
      createdAt: sentPlans.createdAt,
    })
    .from(sentPlans)
    .where(eq(sentPlans.userId, userId))
    .orderBy(desc(sentPlans.createdAt), desc(sentPlans.id));
  if (rows.length === 0) return [];
  const projects = await db
    .select({ id: plannerRecords.id, json: plannerRecords.json })
    .from(plannerRecords)
    .where(
      and(
        eq(plannerRecords.store, PROJECTS_STORE_NAME),
        eq(plannerRecords.deleted, false),
        inArray(
          plannerRecords.id,
          rows.map((row) => row.projectId),
        ),
      ),
    );
  const byId = new Map(projects.map((project) => [project.id, project.json]));
  const gone = rows.filter((row) => !byId.has(row.projectId));
  if (gone.length > 0) {
    await db.delete(sentPlans).where(
      inArray(
        sentPlans.id,
        gone.map((row) => row.id),
      ),
    );
  }
  return rows
    .filter((row) => byId.has(row.projectId))
    .map((row) => ({
      id: row.id,
      projectId: row.projectId,
      title: titleOf(byId.get(row.projectId)!),
      createdAt: row.createdAt,
    }));
}

/** Only the owner's entry; returns whether one was deleted. */
export async function deleteSentPlan(
  db: PlannerDatabase,
  userId: string,
  id: string,
): Promise<boolean> {
  const deleted = await db
    .delete(sentPlans)
    .where(and(eq(sentPlans.id, id), eq(sentPlans.userId, userId)))
    .returning({ id: sentPlans.id });
  return deleted.length > 0;
}
