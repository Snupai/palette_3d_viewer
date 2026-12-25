// @vitest-environment node
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { IDBFactory } from "fake-indexeddb";

import { createProject } from "~/domain/project/projectFactory";
import {
  planBrowserSync,
  runBrowserSync,
} from "~/features/import/browserSyncModel";
import { createLocalImportTarget } from "~/features/import/localImportModel";
import { PROJECTS_STORE_NAME } from "~/lib/plannerDatabase";
import { createBrowserLocalPlannerStorage } from "~/lib/plannerStorageFactory";
import { createProjectRepository } from "~/lib/projectRepository";
import { ServerPlannerRecordStorage } from "~/lib/serverPlannerRecordStorage";
import { RecordVersionConflictError } from "~/lib/plannerRecordStorage";

import { createSession, revokeSession } from "~/server/auth/accounts";
import type { OpenDatabase } from "~/server/db/database";
import { plannerRecords, sessions, users } from "~/server/db/schema";
import { setServerDatabaseForTesting } from "~/server/db/serverDatabase";
import { openMigratedTestDatabase } from "~/server/db/testing";
import { listRecordRevisions } from "~/server/records/recordListEtag";
import { MAX_RECORD_BYTES } from "~/server/records/recordRepository";

import {
  DELETE as deleteOne,
  GET as getOne,
  PUT as putOne,
} from "./[store]/[id]/route";
import { GET as list } from "./[store]/route";
import { GET as manifest } from "../record-manifest/projects/route";
import { MAX_PROJECTS_PER_USER, MAX_RECORD_BODY_BYTES } from "./recordApi";

const ORIGIN = "https://palette.werk.local";
const T0 = new Date("2026-01-01T00:00:00Z");

let database: OpenDatabase;
const cookies: Record<"alice" | "bob" | "admin", string> = {
  alice: "",
  bob: "",
  admin: "",
};

beforeAll(async () => {
  database = await openMigratedTestDatabase();
});

afterAll(async () => {
  setServerDatabaseForTesting(undefined);
  await database.close();
});

beforeEach(async () => {
  setServerDatabaseForTesting(database.db);
  await database.db.delete(plannerRecords);
  await database.db.delete(sessions);
  await database.db.delete(users);
  // Direct rows: these tests need sessions, not password logins.
  await database.db.insert(users).values([
    {
      id: "alice",
      username: "alice",
      passwordHash: "x",
      role: "user",
      createdAt: T0,
    },
    {
      id: "bob",
      username: "bob",
      passwordHash: "x",
      role: "user",
      createdAt: T0,
    },
    {
      id: "admin",
      username: "admin",
      passwordHash: "x",
      role: "admin",
      createdAt: T0,
    },
  ]);
  for (const name of ["alice", "bob", "admin"] as const) {
    const session = await createSession(database.db, name, new Date());
    cookies[name] = `palette_session=${session.token}`;
  }
});

type As = keyof typeof cookies | "anonymous";

function request(
  method: string,
  path: string,
  as: As,
  init: { body?: unknown; contentType?: string } = {},
): Request {
  const headers: Record<string, string> = {};
  if (as !== "anonymous") headers.cookie = cookies[as];
  if (init.body !== undefined) {
    headers["content-type"] = init.contentType ?? "application/json";
  }
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body:
      init.body === undefined
        ? undefined
        : typeof init.body === "string"
          ? init.body
          : JSON.stringify(init.body),
  });
}

function params<T extends Record<string, string>>(value: T) {
  return { params: Promise.resolve(value) };
}

function get(store: string, id: string, as: As = "anonymous") {
  return getOne(
    request("GET", `/api/records/${store}/${id}`, as),
    params({ store, id }),
  );
}

function listStore(store: string, as: As = "anonymous") {
  return list(request("GET", `/api/records/${store}`, as), params({ store }));
}

function put(
  store: string,
  id: string,
  as: As,
  body: unknown,
  contentType?: string,
) {
  return putOne(
    request("PUT", `/api/records/${store}/${id}`, as, { body, contentType }),
    params({ store, id }),
  );
}

function remove(
  store: string,
  id: string,
  as: As,
  expectedVersion: string | number | null,
) {
  const query =
    expectedVersion === null ? "" : `?expectedVersion=${expectedVersion}`;
  return deleteOne(
    request("DELETE", `/api/records/${store}/${id}${query}`, as),
    params({ store, id }),
  );
}

async function create(
  store: string,
  id: string,
  as: As,
  body: Record<string, unknown> = {},
) {
  const response = await put(store, id, as, {
    record: { id, ...body },
    expectedVersion: null,
  });
  expect(response.status).toBe(201);
}

/** Client storage whose requests go straight to the route handlers. */
function routedStorage(as: keyof typeof cookies) {
  return new ServerPlannerRecordStorage({
    fetch: async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const req = new Request(new URL(url, ORIGIN), init);
      req.headers.set("cookie", cookies[as]);
      const parts = new URL(req.url).pathname.split("/");
      const store = parts[3]!;
      const id = parts[4] && decodeURIComponent(parts[4]);
      if (!id) return list(req, params({ store }));
      const context = params({ store, id });
      if (req.method === "PUT") return putOne(req, context);
      if (req.method === "DELETE") return deleteOne(req, context);
      return getOne(req, context);
    },
  });
}

async function storedVersion(store: string, id: string) {
  const [row] = await database.db
    .select({ version: plannerRecords.version, json: plannerRecords.json })
    .from(plannerRecords)
    .where(eq(plannerRecords.id, id));
  return row && { version: row.version, json: row.json, store };
}

describe("public reads", () => {
  it("lists and gets projects and Werkskatalog entries without a session, unfiltered by creator", async () => {
    await create("projects", "p-alice", "alice", { name: "A" });
    await create("projects", "p-bob", "bob", { name: "B" });
    await create("project-resources", "r-1", "admin", { kind: "pallet" });

    const projects = await listStore("projects");
    expect(projects.status).toBe(200);
    expect(projects.headers.get("cache-control")).toBe("no-store");
    expect(await projects.json()).toEqual({
      records: [
        { record: { id: "p-alice", name: "A" }, version: 1 },
        { record: { id: "p-bob", name: "B" }, version: 1 },
      ],
    });

    const one = await get("projects", "p-alice");
    expect(one.status).toBe(200);
    expect(one.headers.get("cache-control")).toBe("no-store");
    expect(await one.json()).toEqual({
      record: { id: "p-alice", name: "A" },
      version: 1,
    });

    const catalog = await listStore("project-resources");
    expect(await catalog.json()).toEqual({
      records: [{ record: { id: "r-1", kind: "pallet" }, version: 1 }],
    });
  });

  it("lists live project ids and versions for everyone, without payloads or creators", async () => {
    await create("projects", "p-alice", "alice", { name: "A" });
    await create("projects", "p-bob", "bob", { name: "B" });
    await create("projects", "p-gone", "alice", { name: "C" });
    await create("project-resources", "r-1", "admin", { kind: "pallet" });
    expect((await remove("projects", "p-gone", "alice", 1)).status).toBe(204);

    const response = await manifest();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      entries: [
        { id: "p-alice", version: 1 },
        { id: "p-bob", version: 1 },
      ],
    });
  });

  it("reveals a creator id only to that creator or an admin", async () => {
    await create("projects", "p-alice", "alice", { name: "A" });
    await create("projects", "p-bob", "bob", { name: "B" });

    const creators = async (as: As) =>
      (
        (await (await listStore("projects", as)).json()) as {
          records: { createdBy?: string | null }[];
        }
      ).records.map((entry) => entry.createdBy);
    expect(await creators("anonymous")).toEqual([undefined, undefined]);
    expect(await creators("bob")).toEqual([null, "bob"]);
    expect(await creators("admin")).toEqual(["alice", "bob"]);
    expect(await (await get("projects", "p-alice", "bob")).json()).toEqual({
      record: { id: "p-alice", name: "A" },
      version: 1,
      createdBy: null,
    });
    expect(await (await get("projects", "p-alice", "alice")).json()).toEqual({
      record: { id: "p-alice", name: "A" },
      version: 1,
      createdBy: "alice",
    });
  });

  it("answers 404 for a missing record and an unexposed store", async () => {
    const missing = await get("projects", "nope");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "record_not_found" });

    for (const store of ["pallets", "project-quarantine", "users", "x"]) {
      const listed = await listStore(store);
      const single = await get(store, "a");
      for (const response of [listed, single]) {
        expect(response.status).toBe(404);
        expect(await response.json()).toEqual({ error: "unknown_store" });
      }
    }
  });

  it("rejects an invalid id", async () => {
    const response = await get("projects", "a\u0001b");
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_id" });
  });
});

describe("conditional lists", () => {
  function listIfNoneMatch(as: As, tag: string, store = "projects") {
    const conditional = request("GET", `/api/records/${store}`, as);
    conditional.headers.set("if-none-match", tag);
    return list(conditional, params({ store }));
  }

  async function tagOf(as: As, store = "projects") {
    const response = await listStore(store, as);
    expect(response.status).toBe(200);
    const tag = response.headers.get("etag")!;
    expect(tag).toMatch(/^"[0-9a-f]{64}"$/);
    return tag;
  }

  it("answers 304 without a body while nothing changed", async () => {
    await create("projects", "p-1", "alice", { name: "A" });
    const tag = await tagOf("alice");

    const unchanged = await listIfNoneMatch("alice", tag);

    expect(unchanged.status).toBe(304);
    expect(unchanged.headers.get("etag")).toBe(tag);
    expect(unchanged.headers.get("cache-control")).toBe("no-store");
    expect(await unchanged.text()).toBe("");
  });

  it("answers the full list with the new tag after update, create, delete and recreate", async () => {
    await create("projects", "p-1", "alice", { n: 1 });
    const seen = [await tagOf("alice")];
    const changes: [() => Promise<Response>, unknown[]][] = [
      [
        () =>
          put("projects", "p-1", "alice", {
            record: { id: "p-1", n: 2 },
            expectedVersion: 1,
          }),
        [{ record: { id: "p-1", n: 2 }, version: 2, createdBy: "alice" }],
      ],
      [
        () =>
          put("projects", "p-2", "alice", {
            record: { id: "p-2" },
            expectedVersion: null,
          }),
        [
          { record: { id: "p-1", n: 2 }, version: 2, createdBy: "alice" },
          { record: { id: "p-2" }, version: 1, createdBy: "alice" },
        ],
      ],
      [
        () => remove("projects", "p-1", "alice", 2),
        [{ record: { id: "p-2" }, version: 1, createdBy: "alice" }],
      ],
      [
        () =>
          put("projects", "p-1", "alice", {
            record: { id: "p-1", n: 2 },
            expectedVersion: null,
          }),
        [
          { record: { id: "p-1", n: 2 }, version: 3, createdBy: "alice" },
          { record: { id: "p-2" }, version: 1, createdBy: "alice" },
        ],
      ],
    ];
    for (const [change, records] of changes) {
      expect((await change()).ok).toBe(true);
      const response = await listIfNoneMatch("alice", seen.at(-1)!);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ records });
      const tag = response.headers.get("etag")!;
      expect(tag).toBe(await tagOf("alice"));
      seen.push(tag);
    }
    expect(new Set(seen).size).toBe(5);
  });

  it("notices a deleted creator only where the reader could see it", async () => {
    await create("projects", "p-1", "alice");
    const before = {
      admin: await tagOf("admin"),
      bob: await tagOf("bob"),
      anonymous: await tagOf("anonymous"),
    };

    await database.db.delete(users).where(eq(users.id, "alice"));

    const admin = await listIfNoneMatch("admin", before.admin);
    expect(admin.status).toBe(200);
    expect(await admin.json()).toEqual({
      records: [{ record: { id: "p-1" }, version: 1, createdBy: null }],
    });
    expect((await listIfNoneMatch("bob", before.bob)).status).toBe(304);
    expect((await listIfNoneMatch("anonymous", before.anonymous)).status).toBe(
      304,
    );
  });

  it("separates readers whose answers differ: omitted, null and visible creator", async () => {
    await create("projects", "p-1", "alice");
    const anonymous = await tagOf("anonymous");
    const bob = await tagOf("bob");
    const alice = await tagOf("alice");

    expect(new Set([anonymous, bob, alice]).size).toBe(3);
    // The admin sees the same creator id as alice, hence the same answer.
    expect(await tagOf("admin")).toBe(alice);
    expect((await listIfNoneMatch("alice", anonymous)).status).toBe(200);
    expect((await listIfNoneMatch("anonymous", alice)).status).toBe(200);
  });

  it("separates stores, even empty ones", async () => {
    const projects = await tagOf("anonymous");
    expect(await tagOf("anonymous", "project-resources")).not.toBe(projects);
    expect((await listIfNoneMatch("anonymous", projects)).status).toBe(304);
  });

  it("compares weakly, reads tag lists and matches *", async () => {
    await create("projects", "p-1", "alice");
    const tag = await tagOf("anonymous");
    const status = async (value: string) =>
      (await listIfNoneMatch("anonymous", value)).status;

    expect(await status(`W/${tag}`)).toBe(304);
    expect(await status(`"other", W/"x,y" , ${tag}`)).toBe(304);
    expect(await status("*")).toBe(304);
    expect(await status('"other"')).toBe(200);
    expect(await status(tag.slice(1, -1))).toBe(200);
    expect(await status("")).toBe(200);
  });

  it("reads revisions without payloads and without deleted records", async () => {
    await create("projects", "p-2", "bob", { name: "B" });
    await create("projects", "p-1", "alice", { name: "A" });
    await create("projects", "p-gone", "alice");
    await remove("projects", "p-gone", "alice", 1);

    const revisions = await listRecordRevisions(database.db, "projects");

    expect(
      revisions.map(({ updatedAt, ...rest }) => [
        rest,
        updatedAt instanceof Date,
      ]),
    ).toEqual([
      [{ id: "p-1", version: 1, createdBy: "alice" }, true],
      [{ id: "p-2", version: 1, createdBy: "bob" }, true],
    ]);
  });
});

describe("writes need a session", () => {
  it("answers 401 to anonymous and revoked or forged sessions and changes nothing", async () => {
    await create("projects", "p-1", "alice");
    const aliceToken = cookies.alice.split("=")[1]!;
    await revokeSession(database.db, aliceToken);
    cookies.bob = `palette_session=${"a".repeat(43)}`;

    for (const as of ["anonymous", "alice", "bob"] as const) {
      const responses = [
        await put("projects", "p-1", as, {
          record: { id: "p-1", name: "x" },
          expectedVersion: 1,
        }),
        await put("projects", "p-new", as, {
          record: { id: "p-new" },
          expectedVersion: null,
        }),
        await put("project-resources", "r-1", as, {
          record: { id: "r-1" },
          expectedVersion: null,
        }),
        await remove("projects", "p-1", as, 1),
      ];
      for (const response of responses) {
        expect(response.status).toBe(401);
        expect(await response.json()).toEqual({ error: "unauthenticated" });
      }
    }
    expect(await storedVersion("projects", "p-1")).toMatchObject({
      version: 1,
      json: { id: "p-1" },
    });
    expect(await storedVersion("projects", "p-new")).toBeUndefined();
  });
});

describe("projects: creator or admin", () => {
  it("lets any signed-in user create a project and records them as creator", async () => {
    const response = await put("projects", "p-1", "bob", {
      record: { id: "p-1", name: "B" },
      expectedVersion: null,
    });
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      record: { id: "p-1", name: "B" },
      version: 1,
      createdBy: "bob",
    });
  });

  it("lets the creator update and delete", async () => {
    await create("projects", "p-1", "alice", { name: "A" });

    const updated = await put("projects", "p-1", "alice", {
      record: { id: "p-1", name: "A2" },
      expectedVersion: 1,
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toEqual({
      record: { id: "p-1", name: "A2" },
      version: 2,
      createdBy: "alice",
    });

    const deleted = await remove("projects", "p-1", "alice", 2);
    expect(deleted.status).toBe(204);
    expect(deleted.headers.get("cache-control")).toBe("no-store");
    expect((await get("projects", "p-1")).status).toBe(404);
  });

  it("forbids another user to update or delete, even with a stale version", async () => {
    await create("projects", "p-1", "alice", { name: "A" });

    const responses = [
      await put("projects", "p-1", "bob", {
        record: { id: "p-1", name: "B" },
        expectedVersion: 1,
      }),
      await put("projects", "p-1", "bob", {
        record: { id: "p-1", name: "B" },
        expectedVersion: 5,
      }),
      await remove("projects", "p-1", "bob", 1),
      await remove("projects", "p-1", "bob", 5),
    ];
    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "forbidden" });
    }
    expect(await storedVersion("projects", "p-1")).toMatchObject({
      version: 1,
      json: { id: "p-1", name: "A" },
    });
  });

  it("lets an admin update and delete someone else's project without taking it over", async () => {
    await create("projects", "p-1", "alice", { name: "A" });

    const updated = await put("projects", "p-1", "admin", {
      record: { id: "p-1", name: "fixed" },
      expectedVersion: 1,
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toEqual({
      record: { id: "p-1", name: "fixed" },
      version: 2,
      createdBy: "alice",
    });

    expect((await remove("projects", "p-1", "admin", 2)).status).toBe(204);
    expect((await get("projects", "p-1")).status).toBe(404);
  });

  it("leaves a project whose creator was deleted to admins", async () => {
    await create("projects", "p-1", "alice");
    await database.db.delete(users).where(eq(users.id, "alice"));

    const byBob = await put("projects", "p-1", "bob", {
      record: { id: "p-1" },
      expectedVersion: 1,
    });
    expect(byBob.status).toBe(403);
    const byAdmin = await put("projects", "p-1", "admin", {
      record: { id: "p-1" },
      expectedVersion: 1,
    });
    expect(byAdmin.status).toBe(200);
    expect(await byAdmin.json()).toMatchObject({ createdBy: null });
  });
});

describe("deleted project ids (ADR 0012)", () => {
  it("lets only the former creator or an admin recreate a deleted id", async () => {
    await create("projects", "p-1", "alice", { name: "A" });
    expect((await remove("projects", "p-1", "alice", 1)).status).toBe(204);

    const takeover = await put("projects", "p-1", "bob", {
      record: { id: "p-1", name: "bob's" },
      expectedVersion: null,
    });
    expect(takeover.status).toBe(403);
    expect(await takeover.json()).toEqual({ error: "forbidden" });
    expect((await get("projects", "p-1")).status).toBe(404);

    const restored = await put("projects", "p-1", "alice", {
      record: { id: "p-1", name: "A again" },
      expectedVersion: null,
    });
    expect(restored.status).toBe(201);
    expect(await restored.json()).toEqual({
      record: { id: "p-1", name: "A again" },
      version: 2,
      createdBy: "alice",
    });
    expect((await remove("projects", "p-1", "admin", 2)).status).toBe(204);
    const byAdmin = await put("projects", "p-1", "admin", {
      record: { id: "p-1", name: "admin's" },
      expectedVersion: null,
    });
    expect(byAdmin.status).toBe(201);
    expect(await byAdmin.json()).toMatchObject({
      version: 3,
      createdBy: "admin",
    });
  });
});

describe("project quota", () => {
  it("answers 403 quota_exceeded past the live-project limit of a non-admin, without writing", async () => {
    expect(MAX_PROJECTS_PER_USER).toBe(500);
    await database.db.insert(plannerRecords).values(
      Array.from({ length: MAX_PROJECTS_PER_USER }, (_, index) => ({
        store: "projects",
        id: `bulk-${index}`,
        json: { id: `bulk-${index}` },
        createdBy: "bob",
      })),
    );
    const refused = await put("projects", "one-more", "bob", {
      record: { id: "one-more" },
      expectedVersion: null,
    });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({
      error: "quota_exceeded",
      limit: 500,
    });
    expect(await storedVersion("projects", "one-more")).toBeUndefined();
    // Updates of existing projects and other accounts are unaffected.
    expect(
      (
        await put("projects", "bulk-0", "bob", {
          record: { id: "bulk-0", name: "edited" },
          expectedVersion: 1,
        })
      ).status,
    ).toBe(200);
    await create("projects", "alice-1", "alice");
    await create("projects", "admin-1", "admin");
  });
});

describe("expected actor (cross-tab account switch)", () => {
  it("rejects a write meant for another account without changing anything", async () => {
    await create("projects", "p-1", "bob", { name: "B" });
    const responses = [
      await put("projects", "p-new", "bob", {
        record: { id: "p-new" },
        expectedVersion: null,
        expectedActorId: "alice",
      }),
      await put("projects", "p-1", "bob", {
        record: { id: "p-1", name: "changed" },
        expectedVersion: 1,
        expectedActorId: "alice",
      }),
    ];
    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "actor_mismatch" });
    }
    expect(await storedVersion("projects", "p-new")).toBeUndefined();
    expect(await storedVersion("projects", "p-1")).toMatchObject({
      version: 1,
      json: { id: "p-1", name: "B" },
    });
    const matching = await put("projects", "p-new", "bob", {
      record: { id: "p-new" },
      expectedVersion: null,
      expectedActorId: "bob",
    });
    expect(matching.status).toBe(201);
  });

  it("keeps the Browserplan when another tab switched the session before sync", async () => {
    const source = createBrowserLocalPlannerStorage({
      indexedDb: new IDBFactory(),
      now: () => 10,
    });
    const plan = createProject(
      { id: "local-1", projectNumber: "A's plan" },
      { now: () => 100, createId: (kind) => kind },
    );
    await source.put(PROJECTS_STORE_NAME, plan);
    // This tab still believes Alice is signed in; the shared cookie is Bob's.
    const storage = routedStorage("bob");
    const target = createLocalImportTarget(
      createProjectRepository(storage),
      (store, id) => storage.createdBy(store, id),
      "alice",
    );
    const context = {
      server: ORIGIN,
      user: { id: "alice", username: "alice", role: "user" as const },
    };
    const syncPlan = await planBrowserSync(source, target, context);
    const run = await runBrowserSync(
      source,
      target,
      syncPlan,
      new Set(syncPlan.projects.map((entry) => entry.key)),
      context,
      { publicConfirmed: true, isSessionLive: () => true, now: 900 },
    );
    expect(run.aborted).toBe("unauthenticated");
    expect(run.outcomes.map(({ kind }) => kind)).toEqual(["failed"]);
    expect(run.outcomes[0]?.error).toMatchObject({
      kind: "unauthenticated",
      status: 403,
      errorCode: "actor_mismatch",
    });
    expect(await storedVersion("projects", "local-1")).toBeUndefined();
    expect(await source.get(PROJECTS_STORE_NAME, "local-1")).toEqual(plan);
    expect(await source.getMetadata("local-1")).toMatchObject({ links: [] });
  });
});

describe("Werkskatalog: admin only", () => {
  it("forbids a user to create, update or delete entries", async () => {
    await create("project-resources", "r-1", "admin", { kind: "pallet" });

    const responses = [
      await put("project-resources", "r-2", "alice", {
        record: { id: "r-2" },
        expectedVersion: null,
      }),
      await put("project-resources", "r-1", "alice", {
        record: { id: "r-1", kind: "gripper" },
        expectedVersion: 1,
      }),
      await remove("project-resources", "r-1", "alice", 1),
    ];
    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "forbidden" });
    }
    expect(await storedVersion("project-resources", "r-1")).toMatchObject({
      version: 1,
      json: { id: "r-1", kind: "pallet" },
    });
    expect(await storedVersion("project-resources", "r-2")).toBeUndefined();
  });

  it("lets an admin create, update and delete entries", async () => {
    await create("project-resources", "r-1", "admin", { kind: "pallet" });

    const updated = await put("project-resources", "r-1", "admin", {
      record: { id: "r-1", kind: "gripper" },
      expectedVersion: 1,
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toEqual({
      record: { id: "r-1", kind: "gripper" },
      version: 2,
      createdBy: "admin",
    });
    expect((await remove("project-resources", "r-1", "admin", 2)).status).toBe(
      204,
    );
  });
});

describe("version conflicts (ADR 0006)", () => {
  it("answers 409 with the current version for a stale update or delete", async () => {
    await create("projects", "p-1", "alice", { name: "A" });
    await put("projects", "p-1", "alice", {
      record: { id: "p-1", name: "A2" },
      expectedVersion: 1,
    });

    const stalePut = await put("projects", "p-1", "alice", {
      record: { id: "p-1", name: "stale" },
      expectedVersion: 1,
    });
    const staleDelete = await remove("projects", "p-1", "alice", 1);
    for (const response of [stalePut, staleDelete]) {
      expect(response.status).toBe(409);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({
        error: "version_conflict",
        currentVersion: 2,
      });
    }
    expect(await storedVersion("projects", "p-1")).toMatchObject({
      version: 2,
      json: { id: "p-1", name: "A2" },
    });
  });

  it("answers 409 when creating an existing id, including someone else's", async () => {
    await create("projects", "p-1", "alice");
    for (const as of ["alice", "bob"] as const) {
      const response = await put("projects", "p-1", as, {
        record: { id: "p-1", name: "dup" },
        expectedVersion: null,
      });
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({
        error: "version_conflict",
        currentVersion: 1,
      });
    }
  });

  it("answers 409 with currentVersion null for a record that no longer exists", async () => {
    const update = await put("projects", "gone", "alice", {
      record: { id: "gone" },
      expectedVersion: 3,
    });
    const deleted = await remove("projects", "gone", "alice", 3);
    for (const response of [update, deleted]) {
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({
        error: "version_conflict",
        currentVersion: null,
      });
    }
  });
});

describe("request validation", () => {
  it("accepts JSON only", async () => {
    const response = await put(
      "projects",
      "p-1",
      "alice",
      "record=x",
      "application/x-www-form-urlencoded",
    );
    expect(response.status).toBe(415);
    expect(await response.json()).toEqual({ error: "unsupported_media_type" });
  });

  it("rejects malformed bodies, mismatched ids and invalid records", async () => {
    const cases: [unknown, number, unknown][] = [
      ["{", 400, { error: "invalid_request" }],
      [{ record: { id: "p-1" } }, 400, { error: "invalid_request" }],
      [{ expectedVersion: null }, 400, { error: "invalid_request" }],
      [
        { record: { id: "p-1" }, expectedVersion: 0 },
        400,
        { error: "invalid_request" },
      ],
      [
        { record: { id: "p-1" }, expectedVersion: 1.5 },
        400,
        { error: "invalid_request" },
      ],
      [
        { record: { id: "p-1" }, expectedVersion: 2_147_483_647 },
        400,
        { error: "invalid_request" },
      ],
      [
        { record: { id: "other" }, expectedVersion: null },
        400,
        { error: "id_mismatch" },
      ],
      [
        { record: { name: "x" }, expectedVersion: null },
        400,
        { error: "id_mismatch" },
      ],
      [
        { record: [{ id: "p-1" }], expectedVersion: null },
        400,
        { error: "invalid_record", reason: "not-object" },
      ],
      [
        { record: { id: "p-1", text: "\u0000" }, expectedVersion: null },
        400,
        { error: "invalid_record", reason: "not-json" },
      ],
    ];
    for (const [body, status, answer] of cases) {
      const response = await put("projects", "p-1", "alice", body);
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual(answer);
    }
    expect(await storedVersion("projects", "p-1")).toBeUndefined();
  });

  it("rejects an invalid path id and an invalid delete version", async () => {
    const badId = await put("projects", "a\u0001b", "alice", {
      record: { id: "a\u0001b" },
      expectedVersion: null,
    });
    expect(badId.status).toBe(400);
    expect(await badId.json()).toEqual({ error: "invalid_id" });

    await create("projects", "p-1", "alice");
    for (const version of [
      null,
      "",
      "0",
      "01",
      "1.0",
      "-1",
      "abc",
      "2147483647",
    ]) {
      const response = await remove("projects", "p-1", "alice", version);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_request" });
    }
    expect(await storedVersion("projects", "p-1")).toMatchObject({
      version: 1,
    });
  });

  it("answers 413 for records over the size limit and oversized bodies", async () => {
    const overRecord = await put("projects", "p-1", "alice", {
      record: { id: "p-1", text: "x".repeat(MAX_RECORD_BYTES) },
      expectedVersion: null,
    });
    const overBody = await put("projects", "p-1", "alice", {
      record: { id: "p-1", text: "x".repeat(MAX_RECORD_BODY_BYTES) },
      expectedVersion: null,
    });
    for (const response of [overRecord, overBody]) {
      expect(response.status).toBe(413);
      expect(await response.json()).toEqual({ error: "record_too_large" });
    }
    expect(await storedVersion("projects", "p-1")).toBeUndefined();
  });

  it("checks permissions before reading the body", async () => {
    const response = await put("project-resources", "r-1", "alice", "{");
    expect(response.status).toBe(403);
  });
});

describe("local storage mode", () => {
  it("answers 404 on every records route", async () => {
    setServerDatabaseForTesting(null);

    const responses = await Promise.all([
      listStore("projects"),
      get("projects", "p-1"),
      put("projects", "p-1", "alice", {
        record: { id: "p-1" },
        expectedVersion: null,
      }),
      remove("projects", "p-1", "alice", 1),
      manifest(),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: "server_storage_disabled",
      });
    }
  });
});

it("keeps client storage semantics across deletion and recreation", async () => {
  const storage = routedStorage("alice");
  expect(await storage.put("projects", { id: "p-1", name: "A" })).toBe(1);
  await storage.delete("projects", "p-1", { expectedVersion: 1 });
  expect(await storage.getVersioned("projects", "p-1")).toBeUndefined();
  expect(await storage.list("projects")).toEqual([]);
  expect((await get("projects", "p-1")).status).toBe(404);
  await expect(
    storage.put("projects", { id: "p-1" }, { expectedVersion: 1 }),
  ).rejects.toMatchObject({ actualVersion: null });
  await storage.delete("projects", "p-1");
  expect(await storage.put("projects", { id: "p-1", name: "B" })).toBe(2);
  await expect(
    storage.put(
      "projects",
      { id: "p-1", name: "stale" },
      { expectedVersion: 1 },
    ),
  ).rejects.toBeInstanceOf(RecordVersionConflictError);
  const conflict = await put("projects", "p-1", "alice", {
    record: { id: "p-1" },
    expectedVersion: 1,
  });
  expect(conflict.status).toBe(409);
  expect(await conflict.json()).toEqual({
    error: "version_conflict",
    currentVersion: 2,
  });
  expect(await storage.getVersioned("projects", "p-1")).toEqual({
    record: { id: "p-1", name: "B" },
    version: 2,
  });
});
