// @vitest-environment node
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { deleteRecord } from "~/server/records/recordRepository";
import { createUser } from "~/server/auth/accounts";
import type { OpenDatabase } from "~/server/db/database";
import { plannerRecords, sentPlans, sessions } from "~/server/db/schema";
import { setServerDatabaseForTesting } from "~/server/db/serverDatabase";
import { openMigratedTestDatabase } from "~/server/db/testing";
import {
  MAX_SENT_PLANS_PER_USER,
  SENT_PLAN_TTL_MS,
} from "~/server/sentPlans/sentPlanRepository";

import { POST as login } from "../auth/login/route";
import { DELETE as deleteSent } from "./[id]/route";
import { GET as listSent, POST as sendPlan } from "./route";

const ORIGIN = "https://palette.werk.local";
const PASSWORD = "correct horse battery";

let database: OpenDatabase;

beforeAll(async () => {
  database = await openMigratedTestDatabase();
  for (const username of ["planer", "lager"]) {
    await createUser(
      database.db,
      { username, password: PASSWORD, role: "user" },
      new Date("2026-01-01T00:00:00Z"),
    );
  }
});

afterAll(async () => {
  setServerDatabaseForTesting(undefined);
  await database.close();
});

beforeEach(async () => {
  setServerDatabaseForTesting(database.db);
  await database.db.delete(sessions);
  await database.db.delete(sentPlans);
  await database.db.delete(plannerRecords);
});

/** Only the fields the list reads; the server does not validate projects. */
async function storePlan(
  id: string,
  fields: { productNumber?: string; projectNumber?: string } = {},
): Promise<void> {
  await database.db.insert(plannerRecords).values({
    store: "projects",
    id,
    json: { id, productNumber: "", projectNumber: "", ...fields },
  });
}

type Login = { cookie: string; userId: string };

function request(
  path: string,
  method: string,
  cookie: Login | null,
  body?: unknown,
): Request {
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers: {
      ...(cookie
        ? { cookie: cookie.cookie, "x-planner-user-id": cookie.userId }
        : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function signIn(username: string): Promise<Login> {
  const response = await login(
    request("/api/auth/login", "POST", null, { username, password: PASSWORD }),
  );
  expect(response.status).toBe(200);
  const { user } = (await response.json()) as { user: { id: string } };
  return {
    cookie: (response.headers.get("set-cookie") ?? "").split(";")[0]!,
    userId: user.id,
  };
}

type ApiSentPlan = {
  id: string;
  projectId: string;
  title: string | null;
  createdAt: string;
};

async function send(cookie: Login, projectId: string): Promise<Response> {
  return sendPlan(request("/api/sent-plans", "POST", cookie, { projectId }));
}

async function list(cookie: Login): Promise<ApiSentPlan[]> {
  const response = await listSent(request("/api/sent-plans", "GET", cookie));
  expect(response.status).toBe(200);
  return ((await response.json()) as { plans: ApiSentPlan[] }).plans;
}

describe("/api/sent-plans", () => {
  it("rejects a stale tab after the session cookie switches accounts", async () => {
    const original = await signIn("planer");
    const other = await signIn("lager");
    const stale = { ...original, cookie: other.cookie };
    expect(
      (
        await sendPlan(
          request("/api/sent-plans", "POST", stale, { projectId: "p1" }),
        )
      ).status,
    ).toBe(401);
    expect(
      (await listSent(request("/api/sent-plans", "GET", stale))).status,
    ).toBe(401);
    expect(await list(other)).toEqual([]);
  });

  it("needs a session and server mode", async () => {
    expect(
      (await listSent(request("/api/sent-plans", "GET", null))).status,
    ).toBe(401);
    expect(
      (
        await sendPlan(
          request("/api/sent-plans", "POST", null, { projectId: "p1" }),
        )
      ).status,
    ).toBe(401);
    setServerDatabaseForTesting(null);
    expect(
      (await listSent(request("/api/sent-plans", "GET", null))).status,
    ).toBe(404);
  });

  it("lists a sent plan for its sender only, titled by product number", async () => {
    await storePlan("p1", {
      productNumber: "1292-00051",
      projectNumber: "L4",
    });
    await storePlan("p2", { projectNumber: "L7" });
    const phone = await signIn("planer");
    expect((await send(phone, "p1")).status).toBe(201);
    expect((await send(phone, "p2")).status).toBe(201);

    const computer = await signIn("planer");
    const plans = await list(computer);
    expect(plans.map(({ projectId, title }) => ({ projectId, title }))).toEqual(
      [
        { projectId: "p2", title: "L7" },
        { projectId: "p1", title: "1292-00051" },
      ],
    );
    expect(await list(await signIn("lager"))).toEqual([]);
  });

  it("refuses unknown and deleted plans and bad bodies", async () => {
    await storePlan("gone");
    await database.db
      .update(plannerRecords)
      .set({ deleted: true })
      .where(eq(plannerRecords.id, "gone"));
    const phone = await signIn("planer");
    expect((await send(phone, "missing")).status).toBe(404);
    expect((await send(phone, "gone")).status).toBe(404);
    expect(
      (await sendPlan(request("/api/sent-plans", "POST", phone, {}))).status,
    ).toBe(400);
    expect(await list(phone)).toEqual([]);
  });

  it("keeps a single pointer across simultaneous sends and drops it before id reuse", async () => {
    await storePlan("shared");
    const phone = await signIn("planer");
    const results = await Promise.all(
      Array.from({ length: 5 }, () => send(phone, "shared")),
    );
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    expect((await list(phone)).map((row) => row.projectId)).toEqual(["shared"]);
    await deleteRecord(database.db, {
      store: "projects",
      id: "shared",
      expectedVersion: 1,
    });
    await database.db
      .update(plannerRecords)
      .set({ deleted: false, version: 2, json: { id: "shared" } })
      .where(eq(plannerRecords.id, "shared"));
    expect(await list(phone)).toEqual([]);
  });

  it("lists a plan sent twice once, and drops it once the plan is deleted", async () => {
    await storePlan("p1", { productNumber: "1292-00051" });
    const phone = await signIn("planer");
    await send(phone, "p1");
    await send(phone, "p1");
    expect(await list(phone)).toHaveLength(1);

    await database.db
      .update(plannerRecords)
      .set({ deleted: true })
      .where(eq(plannerRecords.id, "p1"));
    expect(await list(phone)).toEqual([]);
    expect(await database.db.select().from(sentPlans)).toEqual([]);
  });

  it("removes only the owner's entry and keeps the plan", async () => {
    await storePlan("p1");
    const phone = await signIn("planer");
    await send(phone, "p1");
    const [entry] = await list(phone);
    const other = await signIn("lager");
    const remove = (cookie: Login) =>
      deleteSent(request(`/api/sent-plans/${entry!.id}`, "DELETE", cookie), {
        params: Promise.resolve({ id: entry!.id }),
      });
    expect((await remove(other)).status).toBe(404);
    expect((await remove(phone)).status).toBe(204);
    expect(await list(phone)).toEqual([]);
    expect(await database.db.select().from(plannerRecords)).toHaveLength(1);
  });

  it("expires entries and keeps at most the newest per user", async () => {
    const ids = Array.from(
      { length: MAX_SENT_PLANS_PER_USER + 1 },
      (_, index) => `p${index}`,
    );
    for (const id of ids) await storePlan(id);
    const phone = await signIn("planer");
    const sent = await Promise.all(ids.map((id) => send(phone, id)));
    expect(sent.map((r) => r.status)).toEqual(ids.map(() => 201));
    expect(await list(phone)).toHaveLength(MAX_SENT_PLANS_PER_USER);

    await database.db
      .update(sentPlans)
      .set({ createdAt: new Date(Date.now() - SENT_PLAN_TTL_MS - 1000) });
    expect(await list(phone)).toEqual([]);
  });
});
