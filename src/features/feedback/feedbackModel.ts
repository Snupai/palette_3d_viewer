import type { MessageKey } from "~/i18n";

/**
 * Anonymous feedback form and the admin inbox (ADR 0013). No React: every
 * call takes `fetch` so tests run against a fake.
 */

export const FEEDBACK_KINDS = ["idea", "problem", "other"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];
export const MAX_FEEDBACK_MESSAGE_LENGTH = 4000;
export const MAX_FEEDBACK_CONTACT_LENGTH = 200;

export type FeedbackForm = {
  kind: FeedbackKind;
  message: string;
  contact: string;
  /** Honeypot; hidden from people. */
  website: string;
};

export const EMPTY_FEEDBACK_FORM: FeedbackForm = {
  kind: "idea",
  message: "",
  contact: "",
  website: "",
};

export type FeedbackSubmitResult =
  | { ok: true }
  | { ok: false; message: MessageKey; params?: { minutes: number } };

type Fetch = typeof fetch;

export function feedbackFormProblem(form: FeedbackForm): MessageKey | null {
  const message = form.message.trim();
  if (message === "") return "feedback.error.empty";
  if (message.length > MAX_FEEDBACK_MESSAGE_LENGTH)
    return "feedback.error.tooLong";
  if (form.contact.trim().length > MAX_FEEDBACK_CONTACT_LENGTH)
    return "feedback.error.contactTooLong";
  return null;
}

export async function submitFeedbackForm(
  fetchImpl: Fetch,
  form: FeedbackForm,
  context: { appVersion: string; locale: string },
): Promise<FeedbackSubmitResult> {
  const problem = feedbackFormProblem(form);
  if (problem) return { ok: false, message: problem };
  let response: Response;
  try {
    response = await fetchImpl("/api/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: form.kind,
        message: form.message.trim(),
        contact: form.contact.trim() || undefined,
        appVersion: context.appVersion,
        locale: context.locale,
        website: form.website || undefined,
      }),
    });
  } catch {
    return { ok: false, message: "feedback.error.network" };
  }
  if (response.status === 201) return { ok: true };
  if (response.status === 404)
    return { ok: false, message: "feedback.error.unavailable" };
  if (response.status === 429) {
    const seconds = Number(response.headers.get("retry-after"));
    return {
      ok: false,
      message: "feedback.error.rateLimited",
      params: {
        minutes:
          Number.isFinite(seconds) && seconds > 0
            ? Math.ceil(seconds / 60)
            : 15,
      },
    };
  }
  return { ok: false, message: "feedback.error.failed" };
}

export type FeedbackEntry = {
  id: string;
  kind: FeedbackKind;
  message: string;
  contact: string | null;
  appVersion: string;
  locale: string;
  /** ISO timestamp. */
  createdAt: string;
};

function parseEntry(value: unknown): FeedbackEntry | null {
  if (typeof value !== "object" || value === null) return null;
  const entry = value as Record<string, unknown>;
  if (
    typeof entry.id !== "string" ||
    !FEEDBACK_KINDS.includes(entry.kind as FeedbackKind) ||
    typeof entry.message !== "string" ||
    (entry.contact !== null && typeof entry.contact !== "string") ||
    typeof entry.appVersion !== "string" ||
    typeof entry.locale !== "string" ||
    typeof entry.createdAt !== "string"
  ) {
    return null;
  }
  return {
    id: entry.id,
    kind: entry.kind as FeedbackKind,
    message: entry.message,
    contact: entry.contact,
    appVersion: entry.appVersion,
    locale: entry.locale,
    createdAt: entry.createdAt,
  };
}

/** Admin inbox; `null` on any unexpected answer. */
export async function loadFeedbackInbox(
  fetchImpl: Fetch,
): Promise<FeedbackEntry[] | null> {
  try {
    const response = await fetchImpl("/api/admin/feedback", {
      cache: "no-store",
    });
    if (!response.ok) return null;
    const body = (await response.json()) as unknown;
    const list =
      typeof body === "object" && body !== null
        ? (body as { feedback?: unknown }).feedback
        : null;
    if (!Array.isArray(list)) return null;
    const entries: FeedbackEntry[] = [];
    for (const item of list) {
      const entry = parseEntry(item);
      if (!entry) return null;
      entries.push(entry);
    }
    return entries;
  } catch {
    return null;
  }
}

/** Deleted or already gone both count as success. */
export async function deleteFeedbackEntry(
  fetchImpl: Fetch,
  id: string,
): Promise<boolean> {
  try {
    const response = await fetchImpl(
      `/api/admin/feedback/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
    return response.status === 204 || response.status === 404;
  } catch {
    return false;
  }
}
