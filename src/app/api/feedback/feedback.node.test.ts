// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createUser } from "~/server/auth/accounts";
import type { OpenDatabase } from "~/server/db/database";
import { feedback, sessions } from "~/server/db/schema";
import { setServerDatabaseForTesting } from "~/server/db/serverDatabase";
import { openMigratedTestDatabase } from "~/server/db/testing";
import { createFeedbackRateLimiter } from "~/server/feedback/feedbackRateLimit";

import { DELETE as deleteEntry } from "../admin/feedback/[id]/route";
import { GET as listEntries } from "../admin/feedback/route";
import { POST as login } from "../auth/login/route";
import { POST as submit } from "./route";

const ORIGIN = "https://palette.werk.local";
const ADMIN_PASSWORD = "Kraftkarton-2026";
const USER_PASSWORD = "correct horse battery";

let database: OpenDatabase;

beforeAll(async () => {
  database = await openMigratedTestDatabase();
  await createUser(
    database.db,
    { username: "chef", password: ADMIN_PASSWORD, role: "admin" },
    new Date("2026-01-01T00:00:00Z"),
  );
  await createUser(
    database.db,
    { username: "planer", password: USER_PASSWORD, role: "user" },
    new Date("2026-01-02T00:00:00Z"),
  );
});

afterAll(async () => {
  setServerDatabaseForTesting(undefined);
  await database.close();
});

beforeEach(async () => {
  setServerDatabaseForTesting(database.db);
  await database.db.delete(sessions);
  await database.db.delete(feedback);
});

const VALID = {
  kind: "idea",
  message: "  Zwischenlagen pro Lage einzeln wählbar  ",
  contact: "",
  appVersion: "1.4.0",
  locale: "de",
};

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`${ORIGIN}/api/feedback`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

async function signIn(username: string, password: string): Promise<string> {
  const response = await login(post({ username, password }));
  expect(response.status).toBe(200);
  return (response.headers.get("set-cookie") ?? "").split(";")[0]!;
}

function asCookie(path: string, cookie: string | null, method = "GET") {
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers: cookie ? { cookie } : {},
  });
}

describe("POST /api/feedback", () => {
  it("stores anonymous feedback trimmed, with an empty contact as null", async () => {
    const response = await submit(post(VALID));
    expect(response.status).toBe(201);
    const rows = await database.db.select().from(feedback);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "idea",
      message: "Zwischenlagen pro Lage einzeln wählbar",
      contact: null,
      appVersion: "1.4.0",
      locale: "de",
    });
  });

  it("rejects empty, oversized and unknown-kind submissions", async () => {
    const responses = [
      await submit(post({ ...VALID, message: "   " })),
      await submit(post({ ...VALID, message: "x".repeat(4001) })),
      await submit(post({ ...VALID, kind: "praise" })),
      await submit(post({ ...VALID, contact: "x".repeat(201) })),
    ];
    expect(responses.map((r) => r.status)).toEqual([400, 400, 400, 400]);
    expect(await database.db.select().from(feedback)).toHaveLength(0);
  });

  it("answers 201 to a filled honeypot without storing it", async () => {
    const response = await submit(post({ ...VALID, website: "spam.example" }));
    expect(response.status).toBe(201);
    expect(await database.db.select().from(feedback)).toHaveLength(0);
  });

  it("answers 404 in local storage mode", async () => {
    setServerDatabaseForTesting(null);
    expect((await submit(post(VALID))).status).toBe(404);
  });
});

describe("admin inbox", () => {
  it("is admin-only", async () => {
    const user = await signIn("planer", USER_PASSWORD);
    expect(
      (await listEntries(asCookie("/api/admin/feedback", null))).status,
    ).toBe(401);
    expect(
      (await listEntries(asCookie("/api/admin/feedback", user))).status,
    ).toBe(403);
  });

  it("lists entries newest first and deletes them", async () => {
    await submit(post({ ...VALID, message: "erste" }));
    await new Promise((resolve) => setTimeout(resolve, 5));
    await submit(
      post({
        ...VALID,
        kind: "problem",
        message: "zweite",
        contact: "Lager 3",
      }),
    );
    const admin = await signIn("chef", ADMIN_PASSWORD);

    const list = await listEntries(asCookie("/api/admin/feedback", admin));
    expect(list.status).toBe(200);
    const body = (await list.json()) as {
      feedback: {
        id: string;
        kind: string;
        message: string;
        contact: string | null;
      }[];
    };
    expect(
      body.feedback.map((entry) => [entry.kind, entry.message, entry.contact]),
    ).toEqual([
      ["problem", "zweite", "Lager 3"],
      ["idea", "erste", null],
    ]);

    const id = body.feedback[0]!.id;
    const params = { params: Promise.resolve({ id }) };
    const path = `/api/admin/feedback/${id}`;
    expect(
      (await deleteEntry(asCookie(path, admin, "DELETE"), params)).status,
    ).toBe(204);
    expect(
      (await deleteEntry(asCookie(path, admin, "DELETE"), params)).status,
    ).toBe(404);
    expect(await database.db.select().from(feedback)).toHaveLength(1);
  });
});

describe("feedback rate limit", () => {
  it("allows 5 per address per 15 minutes, then reports the wait", () => {
    let time = 0;
    const limiter = createFeedbackRateLimiter(() => time);
    expect([1, 2, 3, 4, 5].map(() => limiter.take("10.0.0.1"))).toEqual([
      0, 0, 0, 0, 0,
    ]);
    expect(limiter.take("10.0.0.1")).toBe(900);
    expect(limiter.take("10.0.0.2")).toBe(0);
    time = 15 * 60 * 1000;
    expect(limiter.take("10.0.0.1")).toBe(0);
  });

  it("caps unidentified clients through the shared bucket at 60", () => {
    const limiter = createFeedbackRateLimiter(() => 0);
    for (let i = 0; i < 60; i++) expect(limiter.take("unknown")).toBe(0);
    expect(limiter.take("unknown")).toBe(900);
    expect(limiter.take("10.0.0.9")).toBe(900);
  });
});
