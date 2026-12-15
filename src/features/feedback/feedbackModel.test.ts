import { describe, expect, it } from "vitest";

import {
  EMPTY_FEEDBACK_FORM,
  deleteFeedbackEntry,
  feedbackFormProblem,
  loadFeedbackInbox,
  submitFeedbackForm,
} from "./feedbackModel";

const CONTEXT = { appVersion: "1.4.0", locale: "de" };

function respond(status: number, body?: unknown, headers?: HeadersInit) {
  return (async () =>
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers,
    })) as unknown as typeof fetch;
}

describe("feedbackFormProblem", () => {
  it("requires a non-blank message within the limits", () => {
    expect(feedbackFormProblem({ ...EMPTY_FEEDBACK_FORM, message: "  " })).toBe(
      "feedback.error.empty",
    );
    expect(
      feedbackFormProblem({
        ...EMPTY_FEEDBACK_FORM,
        message: "x".repeat(4001),
      }),
    ).toBe("feedback.error.tooLong");
    expect(
      feedbackFormProblem({
        ...EMPTY_FEEDBACK_FORM,
        message: "ok",
        contact: "x".repeat(201),
      }),
    ).toBe("feedback.error.contactTooLong");
    expect(feedbackFormProblem({ ...EMPTY_FEEDBACK_FORM, message: "ok" })).toBe(
      null,
    );
  });
});

describe("submitFeedbackForm", () => {
  it("posts the trimmed form with version and locale, omitting empty fields", async () => {
    let sent: unknown;
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      sent = JSON.parse(init!.body as string);
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;
    const result = await submitFeedbackForm(
      fetchImpl,
      { ...EMPTY_FEEDBACK_FORM, kind: "problem", message: " Kamera springt " },
      CONTEXT,
    );
    expect(result).toEqual({ ok: true });
    expect(sent).toEqual({
      kind: "problem",
      message: "Kamera springt",
      appVersion: "1.4.0",
      locale: "de",
    });
  });

  it("does not call the server for an invalid form", async () => {
    let called = false;
    const fetchImpl = (async () => {
      called = true;
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;
    expect(
      await submitFeedbackForm(fetchImpl, EMPTY_FEEDBACK_FORM, CONTEXT),
    ).toEqual({
      ok: false,
      message: "feedback.error.empty",
    });
    expect(called).toBe(false);
  });

  it("maps server answers to messages", async () => {
    const form = { ...EMPTY_FEEDBACK_FORM, message: "Idee" };
    expect(await submitFeedbackForm(respond(404), form, CONTEXT)).toEqual({
      ok: false,
      message: "feedback.error.unavailable",
    });
    expect(
      await submitFeedbackForm(
        respond(429, undefined, { "retry-after": "130" }),
        form,
        CONTEXT,
      ),
    ).toEqual({
      ok: false,
      message: "feedback.error.rateLimited",
      params: { minutes: 3 },
    });
    expect(await submitFeedbackForm(respond(500), form, CONTEXT)).toEqual({
      ok: false,
      message: "feedback.error.failed",
    });
    const offline = (async () => {
      throw new TypeError("offline");
    }) as unknown as typeof fetch;
    expect(await submitFeedbackForm(offline, form, CONTEXT)).toEqual({
      ok: false,
      message: "feedback.error.network",
    });
  });
});

describe("admin inbox", () => {
  const ENTRY = {
    id: "f1",
    kind: "idea",
    message: "Mehr Paletten",
    contact: null,
    appVersion: "1.4.0",
    locale: "en",
    createdAt: "2026-12-15T08:00:00.000Z",
  };

  it("loads valid entries and rejects malformed answers", async () => {
    expect(
      await loadFeedbackInbox(respond(200, { feedback: [ENTRY] })),
    ).toEqual([ENTRY]);
    expect(
      await loadFeedbackInbox(
        respond(200, { feedback: [{ ...ENTRY, kind: "praise" }] }),
      ),
    ).toBe(null);
    expect(await loadFeedbackInbox(respond(403, { error: "forbidden" }))).toBe(
      null,
    );
  });

  it("treats an already deleted entry as deleted", async () => {
    expect(await deleteFeedbackEntry(respond(204), "f1")).toBe(true);
    expect(await deleteFeedbackEntry(respond(404), "f1")).toBe(true);
    expect(await deleteFeedbackEntry(respond(403), "f1")).toBe(false);
  });
});
