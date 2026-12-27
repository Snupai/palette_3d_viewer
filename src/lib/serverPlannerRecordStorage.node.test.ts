// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  DELETE as deleteRecordRoute,
  GET as getRecordRoute,
  PUT as putRecordRoute,
} from "~/app/api/records/[store]/[id]/route";
import { GET as listRecordsRoute } from "~/app/api/records/[store]/route";
import {
  LEGACY_MIGRATIONS_STORE_NAME,
  PALLETS_STORE_NAME,
  PROJECT_QUARANTINE_STORE_NAME,
  PROJECT_RESOURCES_STORE_NAME,
  PROJECTS_STORE_NAME,
} from "~/lib/plannerDatabase";
import { RecordVersionConflictError } from "~/lib/plannerRecordStorage";
import { describePlannerRecordStorageContract } from "~/lib/plannerRecordStorageContract";
import {
  SERVER_STORE_NAMES,
  ServerPlannerRecordStorage,
  ServerStorageError,
} from "~/lib/serverPlannerRecordStorage";
import { createProject } from "~/domain/project/projectFactory";
import {
  CURRENT_PROJECT_SCHEMA_VERSION,
  PREVIOUS_PROJECT_SCHEMA_VERSION,
  PROJECT_SCHEMA_V3_VERSION,
} from "~/domain/project/projectSchema";
import { getPalletTemplate } from "~/domain/project/palletTemplates";
import { createProjectResource } from "~/domain/project/projectResource";
import type { SavedPallet } from "~/lib/palletTypes";
import {
  savedPalletToProject,
  savedPalletToProjectV2,
} from "~/lib/projectAdapters";
import { WorkspaceRepositoryModel } from "~/features/project/workspaceRepositoryModel";
import { exportProjectPackageJson } from "~/lib/projectPackage";
import { ProjectRepository } from "~/lib/projectRepository";
import { parseRobText } from "~/lib/robParser";
import { createSession } from "~/server/auth/accounts";
import type { OpenDatabase } from "~/server/db/database";
import { plannerRecords, users } from "~/server/db/schema";
import { setServerDatabaseForTesting } from "~/server/db/serverDatabase";
import { openMigratedTestDatabase } from "~/server/db/testing";

/**
 * The server client against the real records route handlers and a PGlite
 * database (ADR 0009: no container), wired through an injected `fetch` that
 * dispatches to the handlers in process.
 */

const ORIGIN = "https://palette.werk.local";
const T0 = new Date("2026-01-01T00:00:00Z");
type Account = "admin" | "alice" | "bob";

type Server = { database: OpenDatabase; cookies: Record<Account, string> };

async function openServer(): Promise<Server> {
  const database = await openMigratedTestDatabase();
  await database.db.insert(users).values(
    (["admin", "alice", "bob"] as const).map((id) => ({
      id,
      username: id,
      passwordHash: "x",
      role: id === "admin" ? ("admin" as const) : ("user" as const),
      createdAt: T0,
    })),
  );
  const cookies = {} as Record<Account, string>;
  for (const id of ["admin", "alice", "bob"] as const) {
    const session = await createSession(database.db, id, new Date());
    cookies[id] = `palette_session=${session.token}`;
  }
  return { database, cookies };
}

function urlOf(input: RequestInfo | URL): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;
}

/** In-process `fetch` that routes `/api/records/...` to the handlers. */
function handlerFetch(
  server: Server,
  as: Account | "anonymous",
  calls: string[] = [],
): typeof fetch {
  return async (input, init) => {
    const url = new URL(urlOf(input));
    const method = init?.method ?? "GET";
    calls.push(`${method} ${url.pathname}${url.search}`);
    expect(url.origin).toBe(ORIGIN);
    const headers = new Headers(init?.headers);
    if (as !== "anonymous") headers.set("cookie", server.cookies[as]);
    const request = new Request(url, { method, headers, body: init?.body });
    setServerDatabaseForTesting(server.database.db);
    const segments = url.pathname.split("/").slice(3).map(decodeURIComponent);
    const [store, id] = segments;
    expect(url.pathname.startsWith("/api/records/")).toBe(true);
    if (segments.length === 1 && method === "GET") {
      return listRecordsRoute(request, {
        params: Promise.resolve({ store: store! }),
      });
    }
    expect(segments).toHaveLength(2);
    const context = { params: Promise.resolve({ store: store!, id: id! }) };
    switch (method) {
      case "GET":
        return getRecordRoute(request, context);
      case "PUT":
        return putRecordRoute(request, context);
      case "DELETE":
        return deleteRecordRoute(request, context);
    }
    throw new Error(`Unexpected ${method} ${url.pathname}`);
  };
}

function client(fetchImpl: typeof fetch): ServerPlannerRecordStorage {
  return new ServerPlannerRecordStorage({ baseUrl: ORIGIN, fetch: fetchImpl });
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error("Expected the promise to reject.");
    },
    (cause: unknown) => cause,
  );
}

const servers: Server[] = [];
let nextServer = 0;

beforeAll(async () => {
  // Two databases rotated per factory call: every storage starts empty, and
  // the two storages a test may create never share one.
  servers.push(...(await Promise.all([openServer(), openServer()])));
}, 30_000);

afterAll(async () => {
  setServerDatabaseForTesting(undefined);
  await Promise.all(servers.map(({ database }) => database.close()));
});

describePlannerRecordStorageContract(
  async () => {
    const server = servers[nextServer++ % servers.length]!;
    await server.database.db.delete(plannerRecords);
    return client(handlerFetch(server, "admin"));
  },
  {
    label: "ServerPlannerRecordStorage",
    storeNames: SERVER_STORE_NAMES,
    versionsSurviveDelete: true,
  },
);

describe("ServerPlannerRecordStorage", () => {
  async function freshServer(): Promise<Server> {
    const server = servers[0]!;
    await server.database.db.delete(plannerRecords);
    return server;
  }

  it("passes the expected version and maps a stale write to RecordVersionConflictError", async () => {
    const server = await freshServer();
    const calls: string[] = [];
    const alice = client(handlerFetch(server, "alice", calls));
    const otherTab = client(handlerFetch(server, "alice"));

    expect(
      await alice.put(
        PROJECTS_STORE_NAME,
        { id: "p 1", n: 1 },
        { expectedVersion: null },
      ),
    ).toBe(1);
    expect(
      await otherTab.put(
        PROJECTS_STORE_NAME,
        { id: "p 1", n: 2 },
        { expectedVersion: 1 },
      ),
    ).toBe(2);
    const stale = await rejection(
      alice.put(
        PROJECTS_STORE_NAME,
        { id: "p 1", n: 3 },
        { expectedVersion: 1 },
      ),
    );
    const staleDelete = await rejection(
      alice.delete(PROJECTS_STORE_NAME, "p 1", { expectedVersion: 1 }),
    );

    expect(stale).toBeInstanceOf(RecordVersionConflictError);
    expect(stale).toMatchObject({ expectedVersion: 1, actualVersion: 2 });
    expect(staleDelete).toBeInstanceOf(RecordVersionConflictError);
    expect(staleDelete).toMatchObject({ expectedVersion: 1, actualVersion: 2 });
    expect(await alice.getVersioned(PROJECTS_STORE_NAME, "p 1")).toEqual({
      record: { id: "p 1", n: 2 },
      version: 2,
    });
    expect(calls).toEqual([
      "PUT /api/records/projects/p%201",
      "PUT /api/records/projects/p%201",
      "DELETE /api/records/projects/p%201?expectedVersion=1",
      "GET /api/records/projects/p%201",
    ]);
  });

  it("writes without an expected version against the version it just read", async () => {
    const server = await freshServer();
    const calls: string[] = [];
    const storage = client(handlerFetch(server, "alice", calls));

    expect(await storage.put(PROJECTS_STORE_NAME, { id: "p", n: 1 })).toBe(1);
    expect(await storage.put(PROJECTS_STORE_NAME, { id: "p", n: 2 })).toBe(2);
    await storage.delete(PROJECTS_STORE_NAME, "p");

    expect(calls).toEqual([
      "GET /api/records/projects/p",
      "PUT /api/records/projects/p",
      "GET /api/records/projects/p",
      "PUT /api/records/projects/p",
      "GET /api/records/projects/p",
      "DELETE /api/records/projects/p?expectedVersion=2",
    ]);
  });

  it("rejects writes without a session as unauthenticated but serves public reads", async () => {
    const server = await freshServer();
    await client(handlerFetch(server, "alice")).put(PROJECTS_STORE_NAME, {
      id: "p",
    });
    const anonymous = client(handlerFetch(server, "anonymous"));

    expect(await anonymous.list(PROJECTS_STORE_NAME)).toEqual([{ id: "p" }]);
    const cause = await rejection(
      anonymous.put(PROJECTS_STORE_NAME, { id: "p" }, { expectedVersion: 1 }),
    );
    expect(cause).toBeInstanceOf(ServerStorageError);
    expect(cause).toMatchObject({
      name: "ServerStorageError",
      kind: "unauthenticated",
      operation: "put",
      storeName: PROJECTS_STORE_NAME,
      status: 401,
      errorCode: "unauthenticated",
      message:
        'Server storage put on "projects" failed: unauthenticated (HTTP 401, unauthenticated).',
    });
  });

  it("remembers the creator each reader may see from lists, reads and writes", async () => {
    const server = await freshServer();
    const alice = client(handlerFetch(server, "alice"));
    const bob = client(handlerFetch(server, "bob"));
    await alice.put(PROJECTS_STORE_NAME, { id: "a" });
    await bob.put(PROJECTS_STORE_NAME, { id: "b" });
    const anonymous = client(handlerFetch(server, "anonymous"));

    const before = anonymous.createdBy(PROJECTS_STORE_NAME, "a");
    await anonymous.list(PROJECTS_STORE_NAME);
    const listed = ["a", "b", "c"].map((id) =>
      anonymous.createdBy(PROJECTS_STORE_NAME, id),
    );
    await bob.list(PROJECTS_STORE_NAME);
    const listedByBob = ["a", "b", "c"].map((id) =>
      bob.createdBy(PROJECTS_STORE_NAME, id),
    );
    await bob.get(PROJECTS_STORE_NAME, "a");
    await alice.delete(PROJECTS_STORE_NAME, "a");
    await anonymous.get(PROJECTS_STORE_NAME, "a");

    expect(before).toBeUndefined();
    // Anonymous reads carry no account ids; others' ids read as `null`.
    expect(listed).toEqual([undefined, undefined, undefined]);
    expect(listedByBob).toEqual([null, "bob", undefined]);
    expect(alice.createdBy(PROJECTS_STORE_NAME, "a")).toBeUndefined();
    expect(bob.createdBy(PROJECTS_STORE_NAME, "a")).toBeNull();
    expect(bob.createdBy(PROJECTS_STORE_NAME, "b")).toBe("bob");
    expect(anonymous.createdBy(PROJECTS_STORE_NAME, "a")).toBeUndefined();
  });

  it("maps 403 to forbidden for another user's project and a user's Werkskatalog write", async () => {
    const server = await freshServer();
    await client(handlerFetch(server, "alice")).put(PROJECTS_STORE_NAME, {
      id: "p",
    });
    const bob = client(handlerFetch(server, "bob"));

    const project = await rejection(bob.delete(PROJECTS_STORE_NAME, "p"));
    const resource = await rejection(
      bob.put(PROJECT_RESOURCES_STORE_NAME, { id: "r" }),
    );

    expect(
      [project, resource].map((cause) => cause instanceof ServerStorageError),
    ).toEqual([true, true]);
    expect(project).toMatchObject({ kind: "forbidden", status: 403 });
    expect(resource).toMatchObject({ kind: "forbidden", status: 403 });
    expect(await bob.get(PROJECTS_STORE_NAME, "p")).toEqual({ id: "p" });
  });

  it("reports network failures as typed errors instead of falling back", async () => {
    const offline = new TypeError("fetch failed");
    const storage = client(() => Promise.reject(offline));

    for (const operation of [
      storage.list(PROJECTS_STORE_NAME),
      storage.get(PROJECTS_STORE_NAME, "p"),
      storage.put(PROJECTS_STORE_NAME, { id: "p" }, { expectedVersion: null }),
      storage.delete(PROJECTS_STORE_NAME, "p", { expectedVersion: 1 }),
    ]) {
      const cause = await rejection(operation);
      expect(cause).toBeInstanceOf(ServerStorageError);
      expect(cause).toMatchObject({
        kind: "network",
        status: null,
        cause: offline,
      });
    }
  });

  it("maps a server without storage and malformed answers to server errors", async () => {
    setServerDatabaseForTesting(null);
    const disabled = new ServerPlannerRecordStorage({
      baseUrl: ORIGIN,
      fetch: (input) =>
        listRecordsRoute(new Request(urlOf(input)), {
          params: Promise.resolve({ store: PROJECTS_STORE_NAME }),
        }),
    });
    const html = client(async () => new Response("<html>", { status: 200 }));

    expect(await rejection(disabled.list(PROJECTS_STORE_NAME))).toMatchObject({
      kind: "server",
      status: 404,
      errorCode: "server_storage_disabled",
    });
    expect(await rejection(html.get(PROJECTS_STORE_NAME, "p"))).toMatchObject({
      kind: "server",
      status: 200,
    });
  });

  it("keeps no local legacy stores on the server", async () => {
    const calls: string[] = [];
    const storage = client(async (input) => {
      calls.push(urlOf(input));
      throw new Error("unreachable");
    });

    for (const storeName of [
      PALLETS_STORE_NAME,
      PROJECT_QUARANTINE_STORE_NAME,
      LEGACY_MIGRATIONS_STORE_NAME,
    ] as const) {
      expect(await storage.list(storeName)).toEqual([]);
      expect(await storage.get(storeName, "x")).toBeUndefined();
      expect(
        await rejection(storage.put(storeName, { id: "x" })),
      ).toMatchObject({
        kind: "unsupported-store",
        operation: "put",
        storeName,
      });
      expect(await rejection(storage.delete(storeName, "x"))).toMatchObject({
        kind: "unsupported-store",
        operation: "delete",
        storeName,
      });
    }
    expect(calls).toEqual([]);
  });
});

describe("list revalidation", () => {
  type Answer = { status?: number; etag?: string; body?: unknown };

  /** Storage whose requests stay open until the test answers them. */
  function manualClient() {
    const requests: {
      ifNoneMatch: string | null;
      answer: (answer: Answer) => void;
      fail: (cause: Error) => void;
    }[] = [];
    const storage = client(
      (_input, init) =>
        new Promise((resolveResponse, reject) => {
          requests.push({
            ifNoneMatch: new Headers(init?.headers).get("if-none-match"),
            answer: ({ status = 200, etag, body }) =>
              resolveResponse(
                new Response(status === 304 ? null : JSON.stringify(body), {
                  status,
                  headers: etag ? { etag } : {},
                }),
              ),
            fail: reject,
          });
        }),
    );
    const list = () => storage.list(PROJECTS_STORE_NAME);
    /** One list call, answered at once. */
    const answered = (answer: Answer) => {
      const result = list();
      requests.at(-1)!.answer(answer);
      return result;
    };
    return { storage, requests, list, answered };
  }

  const entry = (id: string, createdBy: string | null) => ({
    record: { id },
    version: 1,
    createdBy,
  });
  const A = { etag: '"A"', body: { records: [entry("a", "alice")] } };
  const B = { etag: 'W/"B"', body: { records: [entry("b", null)] } };

  it("downloads an unchanged list once and a changed one again", async () => {
    const server = servers[0]!;
    await server.database.db.delete(plannerRecords);
    const statuses: number[] = [];
    const routed = handlerFetch(server, "alice");
    const alice = client(async (input, init) => {
      const response = await routed(input, init);
      statuses.push(response.status);
      return response;
    });
    const bob = client(handlerFetch(server, "bob"));
    await bob.put(PROJECTS_STORE_NAME, { id: "b", n: 1 });

    const first = await alice.list(PROJECTS_STORE_NAME);
    const second = await alice.list(PROJECTS_STORE_NAME);
    await bob.put(PROJECTS_STORE_NAME, { id: "b", n: 2 });
    const third = await alice.list(PROJECTS_STORE_NAME);
    await alice.list(PROJECT_RESOURCES_STORE_NAME);

    expect(statuses).toEqual([200, 304, 200, 200]);
    expect(first).toEqual([{ id: "b", n: 1 }]);
    expect(second).toEqual([{ id: "b", n: 1 }]);
    expect(second).not.toBe(first);
    expect(third).toEqual([{ id: "b", n: 2 }]);
  });

  it("replays exactly the listed creators on 304", async () => {
    const { storage, requests, answered } = manualClient();
    await answered(A);
    const put = storage.put(
      PROJECTS_STORE_NAME,
      { id: "a" },
      { expectedVersion: 1 },
    );
    requests.at(-1)!.answer({ body: entry("a", null) });
    await put;
    const read = storage.get(PROJECTS_STORE_NAME, "b");
    requests.at(-1)!.answer({ body: entry("b", "bob") });
    await read;

    await answered({ status: 304 });

    expect(storage.createdBy(PROJECTS_STORE_NAME, "a")).toBe("alice");
    expect(storage.createdBy(PROJECTS_STORE_NAME, "b")).toBeUndefined();
  });

  it("answers overlapping requests from the list each one revalidated", async () => {
    const { storage, requests, list, answered } = manualClient();
    await answered(A);

    const slow = list();
    const fast = list();
    requests[2]!.answer(B);
    expect(await fast).toEqual([{ id: "b" }]);
    // The cache holds B now, but this 304 confirms the tag of A.
    requests[1]!.answer({ status: 304 });
    expect(await slow).toEqual([{ id: "a" }]);
    expect(storage.createdBy(PROJECTS_STORE_NAME, "a")).toBe("alice");
    expect(storage.createdBy(PROJECTS_STORE_NAME, "b")).toBeUndefined();

    expect(await answered({ status: 304 })).toEqual([{ id: "b" }]);
    expect(requests.map(({ ifNoneMatch }) => ifNoneMatch)).toEqual([
      null,
      '"A"',
      '"A"',
      'W/"B"',
    ]);
  });

  it("never answers a failed request from the cache (ADR 0002)", async () => {
    const { requests, list, answered } = manualClient();
    await answered(A);

    const offline = list();
    requests.at(-1)!.fail(new TypeError("fetch failed"));
    expect(await rejection(offline)).toMatchObject({ kind: "network" });
    for (const [status, kind] of [
      [401, "unauthenticated"],
      [500, "server"],
      [503, "server"],
    ] as const) {
      expect(
        await rejection(answered({ status, body: { error: "x" } })),
      ).toMatchObject({ kind, status, errorCode: "x" });
    }
  });

  it("drops the cache for a server without tags and rejects an unasked 304", async () => {
    const { requests, answered } = manualClient();
    await answered(A);
    expect(await answered({ body: B.body })).toEqual([{ id: "b" }]);

    expect(await rejection(answered({ status: 304 }))).toMatchObject({
      name: "ServerStorageError",
      kind: "server",
      operation: "list",
      status: 304,
    });
    expect(requests.map(({ ifNoneMatch }) => ifNoneMatch)).toEqual([
      null,
      '"A"',
      null,
    ]);
  });

  it("shares no object between cached records and what ProjectRepository hands out", async () => {
    const rawText = readFileSync(
      resolve(process.cwd(), "src/lib/__fixtures__/anonymized-plan-lf.rob"),
      "utf8",
    );
    const saved: SavedPallet = {
      schemaVersion: 1,
      id: "rob",
      name: "plan.rob",
      createdAt: 7,
      data: parseRobText(rawText),
      rawText,
      originalRawText: rawText,
    };
    const current = savedPalletToProject(saved);
    const withLabelOffsets = {
      ...current,
      solutions: current.solutions.map((solution) => ({
        ...solution,
        robotCycles: solution.robotCycles.map(
          ({ placeApproachDirection: { dx, dy }, ...cycle }) => ({
            ...cycle,
            labelOffset: { x: dx, y: dy },
          }),
        ),
      })),
    };
    const projects = [
      { ...savedPalletToProjectV2(saved), id: "v2" },
      {
        ...withLabelOffsets,
        id: "v3",
        schemaVersion: PROJECT_SCHEMA_V3_VERSION,
      },
      {
        ...createProject({ id: "v3-new", projectNumber: "P" }),
        schemaVersion: PROJECT_SCHEMA_V3_VERSION,
        grippers: [],
        palletStations: [],
        selectedGripperId: null,
        selectedPalletStationId: null,
      },
      {
        ...withLabelOffsets,
        id: "v4",
        schemaVersion: PREVIOUS_PROJECT_SCHEMA_VERSION,
      },
      { ...current, id: "v5" },
      { id: "x-broken", schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION },
    ];
    const resources = [
      createProjectResource({
        kind: "pallet",
        value: getPalletTemplate("euro"),
      }),
      ...current.grippers.map((value) =>
        createProjectResource({ kind: "gripper", value }),
      ),
      ...current.palletStations.map((value) =>
        createProjectResource({ kind: "pallet-station", value }),
      ),
    ];
    const { storage, requests } = manualClient();
    const lists = (store: "projects" | "project-resources", answer: Answer) => {
      const result = storage.list(store);
      requests.at(-1)!.answer(answer);
      return result;
    };
    const body = (records: { id: string }[]) => ({
      records: records.map((record) => ({ record, version: 1 })),
    });
    await lists("projects", { etag: '"P"', body: body(projects) });
    await lists("project-resources", { etag: '"R"', body: body(resources) });
    // On 304 these are the cached records themselves.
    const cached = objectsIn([
      ...(await lists("projects", { status: 304 })),
      ...(await lists("project-resources", { status: 304 })),
    ]);

    const repository = new ProjectRepository(storage);
    const listedProjects = repository.listProjects();
    requests.at(-1)!.answer({ status: 304 });
    const listedResources = repository.listResources();
    requests.at(-1)!.answer({ status: 304 });
    const handedOut = [await listedProjects, await listedResources] as const;

    expect(handedOut[0].projects.map(({ id }) => id).sort()).toEqual([
      "v2",
      "v3",
      "v3-new",
      "v4",
      "v5",
    ]);
    expect(handedOut[1].resources).toHaveLength(resources.length);
    expect(
      [...objectsIn(handedOut)].filter((value) => cached.has(value)),
    ).toEqual([]);
  });
});

/** Every object and array reachable from `root`, by identity. */
function objectsIn(root: unknown): Set<object> {
  const found = new Set<object>();
  const pending: unknown[] = [root];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value !== "object" || value === null || found.has(value)) {
      continue;
    }
    found.add(value);
    pending.push(...(Object.values(value) as unknown[]));
  }
  return found;
}

describe("ProjectRepository on the server storage", () => {
  async function adminRepository(calls: string[] = []) {
    const server = servers[0]!;
    await server.database.db.delete(plannerRecords);
    const storage = client(handlerFetch(server, "admin", calls));
    return { storage, repository: new ProjectRepository(storage) };
  }

  it("does not overwrite a catalog insert racing a skip import", async () => {
    const { repository: other } = await adminRepository();
    const resource = createProjectResource({
      kind: "pallet",
      value: getPalletTemplate("euro"),
    });
    const calls: string[] = [];
    const dispatch = handlerFetch(servers[0]!, "admin", calls);
    const storage = client(async (input, init) => {
      const response = await dispatch(input, init);
      if (calls.length === 1)
        await other.saveResource({
          ...resource,
          name: "Other writer",
          value: { ...resource.value, name: "Other writer" },
        });
      return response;
    });
    const model = new WorkspaceRepositoryModel(
      "server",
      new ProjectRepository(storage),
      null,
    );
    const raw = exportProjectPackageJson({
      projects: [],
      resources: [resource],
    });
    const imported = await model.importPackage(raw, "server", {}, true);
    expect(imported.skippedResources).toBe(1);
    expect(imported.resources).toEqual([]);
    expect(imported.diagnostics.map(({ code }) => code)).toEqual([
      "resource-conflict-skipped",
    ]);
    const path = `/api/records/project-resources/${encodeURIComponent(resource.id)}`;
    expect(calls).toEqual([`GET ${path}`, `PUT ${path}`]);
    expect((await other.getResource(resource.id)).resource?.name).toBe(
      "Other writer",
    );
  });

  it("does not publish legacy browser pallets automatically (ADR 0007)", async () => {
    const rawText = readFileSync(
      resolve(
        process.cwd(),
        "src",
        "lib",
        "__fixtures__",
        "anonymized-plan-lf.rob",
      ),
      "utf8",
    );
    const legacy: SavedPallet = {
      schemaVersion: 1,
      id: "saved-rob",
      name: "legacy-product.rob",
      createdAt: 55,
      data: parseRobText(rawText),
      rawText,
      originalRawText: rawText,
    };
    const calls: string[] = [];
    const { storage, repository } = await adminRepository(calls);

    const result = await repository.migrateSavedPalletStore({
      conflictPolicy: "skip",
      legacyLocalStorageJson: JSON.stringify([legacy]),
    });

    expect(result).toEqual({
      projects: [],
      migratedCount: 0,
      skippedCount: 0,
      diagnostics: [],
      sourceDeleted: false,
    });
    expect(calls).toEqual([]);
    expect(await storage.list(PROJECTS_STORE_NAME)).toEqual([]);
  });

  it("upgrades old-format projects in memory for read-only viewers without writing them back", async () => {
    const server = servers[0]!;
    await server.database.db.delete(plannerRecords);
    const rawText = readFileSync(
      resolve(
        process.cwd(),
        "src",
        "lib",
        "__fixtures__",
        "anonymized-plan-lf.rob",
      ),
      "utf8",
    );
    const oldFormat = savedPalletToProjectV2({
      schemaVersion: 1,
      id: "old-plan",
      name: "old.rob",
      createdAt: 7,
      data: parseRobText(rawText),
      rawText,
      originalRawText: rawText,
    });
    await client(handlerFetch(server, "alice")).put(
      PROJECTS_STORE_NAME,
      oldFormat,
    );

    const reads = [];
    const calls: string[] = [];
    for (const as of ["anonymous", "bob"] as const) {
      const repository = new ProjectRepository(
        client(handlerFetch(server, as, calls)),
      );
      const listed = await repository.listProjects();
      const opened = await repository.getProject("old-plan");
      reads.push([
        listed.projects.map(({ id, schemaVersion }) => [id, schemaVersion]),
        listed.diagnostics,
        opened.project?.schemaVersion,
      ]);
    }

    expect(reads).toEqual(
      Array(2).fill([
        [["old-plan", CURRENT_PROJECT_SCHEMA_VERSION]],
        [],
        CURRENT_PROJECT_SCHEMA_VERSION,
      ]),
    );
    expect(calls.filter((call) => !call.startsWith("GET "))).toEqual([]);
    expect(
      await client(handlerFetch(server, "anonymous")).getVersioned(
        PROJECTS_STORE_NAME,
        "old-plan",
      ),
    ).toEqual({ record: oldFormat, version: 1 });
  });

  it("skips domain-invalid server records with diagnostics and keeps them on the server", async () => {
    const { storage, repository } = await adminRepository();
    const valid = createProject({ id: "valid", projectNumber: "P-1" });
    await repository.saveProject(valid);
    const pallet = createProjectResource({
      kind: "pallet",
      value: getPalletTemplate("euro"),
    });
    await repository.saveResource(pallet);
    await storage.put(PROJECTS_STORE_NAME, { id: "broken", schemaVersion: 99 });
    await storage.put(PROJECT_RESOURCES_STORE_NAME, { id: "bad-resource" });

    const projects = await repository.listProjects();
    const resources = await repository.listResources();
    const single = await repository.getProject("broken");

    expect(projects.projects.map(({ id }) => id)).toEqual(["valid"]);
    expect([
      ...new Set(projects.diagnostics.map(({ recordId }) => recordId)),
    ]).toEqual(["broken"]);
    expect(resources.resources.map(({ id }) => id)).toEqual([pallet.id]);
    expect([
      ...new Set(resources.diagnostics.map(({ recordId }) => recordId)),
    ]).toEqual(["bad-resource"]);
    expect(single.project).toBeNull();
    expect(single.diagnostics).toEqual(projects.diagnostics);
    expect(await storage.get(PROJECTS_STORE_NAME, "broken")).toEqual({
      id: "broken",
      schemaVersion: 99,
    });
    expect(
      await storage.get(PROJECT_RESOURCES_STORE_NAME, "bad-resource"),
    ).toEqual({
      id: "bad-resource",
    });
  });
});
