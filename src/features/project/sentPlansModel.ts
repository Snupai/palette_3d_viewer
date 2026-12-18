/**
 * "Vom Handy" for finished plans (ADR 0014): the phone marks a plan saved on
 * the server for the same user's computer, which downloads its `.rob`. No
 * React; the calls take `fetch` so tests run without a server. Failures come
 * back as results, never as throws.
 */
type Fetch = typeof fetch;

export type SentPlan = {
  id: string;
  projectId: string;
  title: string | null;
  createdAt: string;
};

export type SentPlanFailure = "session-lost" | "not-saved" | "failed";

function isSentPlan(value: unknown): value is SentPlan {
  if (typeof value !== "object" || value === null) return false;
  const plan = value as Record<string, unknown>;
  return (
    typeof plan.id === "string" &&
    typeof plan.projectId === "string" &&
    typeof plan.createdAt === "string" &&
    (plan.title === null || typeof plan.title === "string")
  );
}

/** `POST /api/sent-plans`; `not-saved` when the server has no such plan. */
export async function sendPlanToComputer(
  fetchImpl: Fetch,
  projectId: string,
): Promise<{ ok: true } | { ok: false; reason: SentPlanFailure }> {
  try {
    const response = await fetchImpl("/api/sent-plans", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ projectId }),
    });
    if (response.status === 401) return { ok: false, reason: "session-lost" };
    if (response.status === 404) return { ok: false, reason: "not-saved" };
    return response.ok ? { ok: true } : { ok: false, reason: "failed" };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/** `GET /api/sent-plans`, newest first. */
export async function loadSentPlans(
  fetchImpl: Fetch,
): Promise<
  { ok: true; plans: SentPlan[] } | { ok: false; reason: SentPlanFailure }
> {
  try {
    const response = await fetchImpl("/api/sent-plans", { cache: "no-store" });
    if (response.status === 401) return { ok: false, reason: "session-lost" };
    if (!response.ok) return { ok: false, reason: "failed" };
    const body = (await response.json()) as { plans?: unknown };
    if (!Array.isArray(body.plans)) return { ok: false, reason: "failed" };
    return { ok: true, plans: body.plans.filter(isSentPlan) };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/** `DELETE /api/sent-plans/:id`; an already removed entry counts as done. */
export async function removeSentPlan(
  fetchImpl: Fetch,
  id: string,
): Promise<boolean> {
  try {
    const response = await fetchImpl(
      `/api/sent-plans/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
    return response.ok || response.status === 404;
  } catch {
    return false;
  }
}
