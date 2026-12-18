import {
  addSheetDraft,
  listSheetDrafts,
  MAX_SHEET_DRAFT_BODY_BYTES,
  sheetDraftSubmissionSchema,
} from "~/server/sheetDrafts/sheetDraftRepository";

import { jsonNoStore, readJsonBody } from "../auth/responses";
import { requireSheetDraftUser, toApiSheetDraft } from "./sheetDraftsApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `GET /api/sheet-drafts` — the signed-in user's sheets sent from another
 * device, newest first: `{ drafts: [{ id, sheet, issues, createdAt }] }`.
 * 401 without a session, 404 in local mode or without AI features.
 */
export async function GET(request: Request): Promise<Response> {
  const guard = await requireSheetDraftUser(request);
  if ("response" in guard) return guard.response;
  const drafts = await listSheetDrafts(guard.db, guard.user.id, new Date());
  return jsonNoStore({ drafts: drafts.map(toApiSheetDraft) });
}

/**
 * `POST /api/sheet-drafts` — `{ sheet }` → 201 `{ draft }`. The sheet is
 * validated again on the server; no photo is accepted (ADR 0014).
 */
export async function POST(request: Request): Promise<Response> {
  const guard = await requireSheetDraftUser(request);
  if ("response" in guard) return guard.response;
  const json = await readJsonBody(request, MAX_SHEET_DRAFT_BODY_BYTES);
  if ("response" in json) return json.response;
  const parsed = sheetDraftSubmissionSchema.safeParse(json.body);
  if (!parsed.success) return jsonNoStore({ error: "invalid_request" }, 400);
  const draft = await addSheetDraft(
    guard.db,
    guard.user.id,
    parsed.data,
    new Date(),
  );
  return jsonNoStore({ draft: toApiSheetDraft(draft) }, 201);
}
