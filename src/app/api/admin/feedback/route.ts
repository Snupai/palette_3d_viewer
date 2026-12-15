import { listFeedback } from "~/server/feedback/feedbackRepository";

import { jsonNoStore } from "../../auth/responses";
import { requireAdmin } from "../requireAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** `GET /api/admin/feedback` — every submitted entry, newest first. */
export async function GET(request: Request): Promise<Response> {
  const guard = await requireAdmin(request);
  if ("response" in guard) return guard.response;
  const entries = await listFeedback(guard.db);
  return jsonNoStore({
    feedback: entries.map((entry) => ({
      ...entry,
      createdAt: entry.createdAt.toISOString(),
    })),
  });
}
