import { deleteFeedback } from "~/server/feedback/feedbackRepository";

import { jsonNoStore } from "../../../auth/responses";
import { requireAdmin } from "../../requireAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** `DELETE /api/admin/feedback/:id` — 204, or 404 `not_found`. */
export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await requireAdmin(request);
  if ("response" in guard) return guard.response;
  const { id } = await context.params;
  if (!(await deleteFeedback(guard.db, id))) {
    return jsonNoStore({ error: "not_found" }, 404);
  }
  return new Response(null, {
    status: 204,
    headers: { "cache-control": "no-store" },
  });
}
