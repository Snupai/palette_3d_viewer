import {
  addSentPlan,
  listSentPlans,
  MAX_SENT_PLAN_BODY_BYTES,
  sentPlanSubmissionSchema,
} from "~/server/sentPlans/sentPlanRepository";

import { jsonNoStore, readJsonBody } from "../auth/responses";
import { requireSentPlanUser, toApiSentPlan } from "./sentPlansApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `GET /api/sent-plans` — finished plans the signed-in user sent from
 * another device, newest first:
 * `{ plans: [{ id, projectId, title, createdAt }] }`.
 * 401 without a session, 404 in local mode.
 */
export async function GET(request: Request): Promise<Response> {
  const guard = await requireSentPlanUser(request);
  if ("response" in guard) return guard.response;
  const plans = await listSentPlans(guard.db, guard.user.id, new Date());
  return jsonNoStore({ plans: plans.map(toApiSentPlan) });
}

/**
 * `POST /api/sent-plans` — `{ projectId }` of a plan saved on the server →
 * 201 `{ plan }`; 404 `not_found` when no such plan is stored.
 */
export async function POST(request: Request): Promise<Response> {
  const guard = await requireSentPlanUser(request);
  if ("response" in guard) return guard.response;
  const json = await readJsonBody(request, MAX_SENT_PLAN_BODY_BYTES);
  if ("response" in json) return json.response;
  const parsed = sentPlanSubmissionSchema.safeParse(json.body);
  if (!parsed.success) return jsonNoStore({ error: "invalid_request" }, 400);
  const plan = await addSentPlan(
    guard.db,
    guard.user.id,
    parsed.data,
    new Date(),
  );
  if (!plan) return jsonNoStore({ error: "not_found" }, 404);
  return jsonNoStore({ plan: toApiSentPlan(plan) }, 201);
}
