import { deleteSentPlan } from "~/server/sentPlans/sentPlanRepository";

import { jsonNoStore } from "../../auth/responses";
import { requireSentPlanUser } from "../sentPlansApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `DELETE /api/sent-plans/:id` — 204 once the user's own entry is gone (the
 * plan itself stays); 404 `not_found` for unknown ids and other users' alike.
 */
export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await requireSentPlanUser(request);
  if ("response" in guard) return guard.response;
  const { id } = await context.params;
  if (!(await deleteSentPlan(guard.db, guard.user.id, id))) {
    return jsonNoStore({ error: "not_found" }, 404);
  }
  return new Response(null, {
    status: 204,
    headers: { "cache-control": "no-store" },
  });
}
