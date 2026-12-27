import type {
  PalletSheet,
  RawPalletSheet,
  SheetIssue,
} from "~/domain/sheetExtraction";

/**
 * "Vom Handy" (ADR 0014): a sheet read on one device waits on the server for
 * the same user on another. No React; the calls take `fetch` so tests run
 * without a server. Failures come back as results, never as throws.
 */
type Fetch = typeof fetch;

export type SheetDraft = {
  id: string;
  sheet: PalletSheet;
  issues: SheetIssue[];
  createdAt: string;
};

export type SheetDraftFailure = "session-lost" | "failed";

const JSON_HEADERS = { "content-type": "application/json" };

function isDraft(value: unknown): value is SheetDraft {
  if (typeof value !== "object" || value === null) return false;
  const draft = value as Record<string, unknown>;
  return (
    typeof draft.id === "string" &&
    typeof draft.createdAt === "string" &&
    typeof draft.sheet === "object" &&
    draft.sheet !== null &&
    Array.isArray(draft.issues)
  );
}

/** `POST /api/sheet-drafts`. */
export async function sendSheetDraft(
  fetchImpl: Fetch,
  sheet: RawPalletSheet,
): Promise<{ ok: true } | { ok: false; reason: SheetDraftFailure }> {
  try {
    const response = await fetchImpl("/api/sheet-drafts", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ sheet }),
    });
    if (response.status === 401) return { ok: false, reason: "session-lost" };
    return response.ok ? { ok: true } : { ok: false, reason: "failed" };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/** `GET /api/sheet-drafts`, newest first. */
export async function loadSheetDrafts(
  fetchImpl: Fetch,
): Promise<
  { ok: true; drafts: SheetDraft[] } | { ok: false; reason: SheetDraftFailure }
> {
  try {
    const response = await fetchImpl("/api/sheet-drafts", {
      cache: "no-store",
    });
    if (response.status === 401) return { ok: false, reason: "session-lost" };
    if (!response.ok) return { ok: false, reason: "failed" };
    const body = (await response.json()) as { drafts?: unknown };
    if (!Array.isArray(body.drafts)) return { ok: false, reason: "failed" };
    return { ok: true, drafts: body.drafts.filter(isDraft) };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/** `DELETE /api/sheet-drafts/:id`; an already removed draft counts as done. */
export async function removeSheetDraft(
  fetchImpl: Fetch,
  id: string,
): Promise<boolean> {
  try {
    const response = await fetchImpl(
      `/api/sheet-drafts/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
    return response.ok || response.status === 404;
  } catch {
    return false;
  }
}

/** Short row title: product number, else name, else carton id. */
export function sheetDraftTitle(sheet: PalletSheet): string | null {
  return sheet.productNumber ?? sheet.productName ?? sheet.cartonId;
}
