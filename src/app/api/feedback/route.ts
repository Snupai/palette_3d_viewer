import { loginClientAddress } from "~/server/auth/loginRateLimit";
import { getServerDatabase } from "~/server/db/serverDatabase";
import { feedbackRateLimiter } from "~/server/feedback/feedbackRateLimit";
import {
  feedbackSubmissionSchema,
  submitFeedback,
} from "~/server/feedback/feedbackRepository";

import {
  jsonNoStore,
  readJsonBody,
  serverStorageDisabled,
} from "../auth/responses";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `POST /api/feedback` — anonymous feedback or feature request (ADR 0013).
 * `{ kind, message, contact?, appVersion, locale }` → 201. No sign-in.
 * 400 `invalid_request`, 429 `too_many_requests` (with `Retry-After`),
 * 404 in local storage mode.
 */
export async function POST(request: Request): Promise<Response> {
  const db = getServerDatabase();
  if (!db) return serverStorageDisabled();

  const json = await readJsonBody(request);
  if ("response" in json) return json.response;
  const parsed = feedbackSubmissionSchema.safeParse(json.body);
  if (!parsed.success) return jsonNoStore({ error: "invalid_request" }, 400);
  const { website, ...submission } = parsed.data;
  // Bots fill the hidden field; pretend success so they do not adapt.
  if (website) return jsonNoStore({ ok: true }, 201);

  const retryAfter = feedbackRateLimiter.take(
    loginClientAddress(
      request,
      process.env.PALETTE_LOGIN_TRUST_PROXY === "true",
    ),
  );
  if (retryAfter) {
    const response = jsonNoStore({ error: "too_many_requests" }, 429);
    response.headers.set("Retry-After", String(retryAfter));
    return response;
  }

  await submitFeedback(db, submission, new Date());
  return jsonNoStore({ ok: true }, 201);
}
