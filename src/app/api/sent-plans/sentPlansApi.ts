import { getSessionUser, type SessionUser } from "~/server/auth/sessionUser";
import type { PlannerDatabase } from "~/server/db/database";
import { getServerDatabase } from "~/server/db/serverDatabase";
import type { SentPlan } from "~/server/sentPlans/sentPlanRepository";

import { jsonNoStore, serverStorageDisabled } from "../auth/responses";

/**
 * Every sent-plan route needs server mode and a session: the list belongs to
 * the signed-in user only (ADR 0014). Unlike sheet drafts it does not need
 * the AI photo import.
 */
export async function requireSentPlanUser(
  request: Request,
): Promise<
  { db: PlannerDatabase; user: SessionUser } | { response: Response }
> {
  const db = getServerDatabase();
  if (!db) return { response: serverStorageDisabled() };
  const user = await getSessionUser(request, db);
  if (!user || request.headers.get("x-planner-user-id") !== user.id) {
    return { response: jsonNoStore({ error: "unauthenticated" }, 401) };
  }
  return { db, user };
}

export function toApiSentPlan(plan: SentPlan) {
  return {
    id: plan.id,
    projectId: plan.projectId,
    title: plan.title,
    createdAt: plan.createdAt.toISOString(),
  };
}
