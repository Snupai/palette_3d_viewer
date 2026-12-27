import { deleteSheetDraft } from "~/server/sheetDrafts/sheetDraftRepository";

import { jsonNoStore } from "../../auth/responses";
import { requireSheetDraftUser } from "../sheetDraftsApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `DELETE /api/sheet-drafts/:id` — 204 once the user's own draft is gone;
 * 404 `not_found` for unknown ids and for other users' drafts alike.
 */
export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await requireSheetDraftUser(request);
  if ("response" in guard) return guard.response;
  const { id } = await context.params;
  if (!(await deleteSheetDraft(guard.db, guard.user.id, id))) {
    return jsonNoStore({ error: "not_found" }, 404);
  }
  return new Response(null, {
    status: 204,
    headers: { "cache-control": "no-store" },
  });
}
