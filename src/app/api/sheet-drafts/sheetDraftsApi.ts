import { aiFeaturesEnabled } from "~/lib/aiFeatures";
import { getSessionUser, type SessionUser } from "~/server/auth/sessionUser";
import type { PlannerDatabase } from "~/server/db/database";
import { getServerDatabase } from "~/server/db/serverDatabase";
import type { SheetDraft } from "~/server/sheetDrafts/sheetDraftRepository";

import { jsonNoStore, serverStorageDisabled } from "../auth/responses";

/**
 * Every sheet-draft route needs server mode, the photo import (AI features)
 * and a session: drafts belong to the signed-in user only (ADR 0014).
 */
export async function requireSheetDraftUser(
  request: Request,
): Promise<
  { db: PlannerDatabase; user: SessionUser } | { response: Response }
> {
  const db = getServerDatabase();
  if (!db || !aiFeaturesEnabled) return { response: serverStorageDisabled() };
  const user = await getSessionUser(request, db);
  if (!user || request.headers.get("x-planner-user-id") !== user.id) {
    return { response: jsonNoStore({ error: "unauthenticated" }, 401) };
  }
  return { db, user };
}

export function toApiSheetDraft(draft: SheetDraft) {
  return {
    id: draft.id,
    sheet: draft.sheet,
    issues: draft.issues,
    createdAt: draft.createdAt.toISOString(),
  };
}
