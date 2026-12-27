// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createUser } from "~/server/auth/accounts";
import type { OpenDatabase } from "~/server/db/database";
import { sessions, sheetDrafts, users } from "~/server/db/schema";
import { setServerDatabaseForTesting } from "~/server/db/serverDatabase";
import { openMigratedTestDatabase } from "~/server/db/testing";
import {
  addSheetDraft,
  listSheetDrafts,
  sheetDraftSubmissionSchema,
} from "~/server/sheetDrafts/sheetDraftRepository";

import { POST as login } from "../auth/login/route";
import { DELETE as deleteDraft } from "./[id]/route";
import { GET as listDrafts, POST as sendDraft } from "./route";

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
  await database.db.delete(sheetDrafts);
});

/** As the model read it: the UK carton code glued onto the product number. */
const SHEET = {
  productName: "Testkarton",
  productNumber: "1292-00051 UK02459",
  cartonMm: { length: 400, width: 300, height: 200 },
  blockMm: { length: 1200, width: 800, height: 1000 },
  palletMm: { length: 1200, width: 800 },
  cartonsPerLayer: 8,
  layers: 5,
  cartonsPerPallet: 40,
};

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

type ApiDraft = {
  id: string;
  sheet: Record<string, unknown>;
  issues: unknown[];
  createdAt: string;
};

async function list(cookie: Login): Promise<ApiDraft[]> {
  const response = await listDrafts(
    request("/api/sheet-drafts", "GET", cookie),
  );
  expect(response.status).toBe(200);
  return ((await response.json()) as { drafts: ApiDraft[] }).drafts;
}

async function userId(username: string): Promise<string> {
  const rows = await database.db.select().from(users);
  return rows.find((row) => row.username === username)!.id;
}

describe("/api/sheet-drafts", () => {
  it("rejects a stale tab after the session cookie switches accounts", async () => {
    const original = await signIn("planer");
    const other = await signIn("lager");
    const stale = { ...original, cookie: other.cookie };
    expect(
      (
        await sendDraft(
          request("/api/sheet-drafts", "POST", stale, { sheet: SHEET }),
        )
      ).status,
    ).toBe(401);
    expect(
      (await listDrafts(request("/api/sheet-drafts", "GET", stale))).status,
    ).toBe(401);
    expect(await list(other)).toEqual([]);
  });

  it("needs a session and server mode", async () => {
    expect(
      (await listDrafts(request("/api/sheet-drafts", "GET", null))).status,
    ).toBe(401);
    expect(
      (
        await sendDraft(
          request("/api/sheet-drafts", "POST", null, { sheet: SHEET }),
        )
      ).status,
    ).toBe(401);
    setServerDatabaseForTesting(null);
    expect(
      (await listDrafts(request("/api/sheet-drafts", "GET", null))).status,
    ).toBe(404);
  });

  it("keeps a sent sheet for its sender only, validated again", async () => {
    const phone = await signIn("planer");
    const sent = await sendDraft(
      request("/api/sheet-drafts", "POST", phone, { sheet: SHEET }),
    );
    expect(sent.status).toBe(201);

    // The computer signs in as the same user and sees it.
    const computer = await signIn("planer");
    const drafts = await list(computer);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]!.sheet).toMatchObject({
      productNumber: "1292-00051",
      cartonId: "UK02459",
      cartonMm: { length: 400, width: 300, height: 200 },
      cartonsPerLayer: 8,
      layers: 5,
    });
    expect(drafts[0]!.issues).toEqual([]);

    expect(await list(await signIn("lager"))).toEqual([]);
  });

  it("preserves validation warnings when the computer reads a corrected sheet", async () => {
    const phone = await signIn("planer");
    const sheet = {
      ...SHEET,
      productNumber: "incomplete",
      palletMm: { length: 100000, width: 800 },
    };
    const sent = await sendDraft(
      request("/api/sheet-drafts", "POST", phone, { sheet }),
    );
    const { draft } = (await sent.json()) as { draft: ApiDraft };
    const [read] = await list(phone);
    expect(read!.issues).toEqual(draft.issues);
    expect(read!.issues).toMatchObject([
      { field: "palletMm" },
      { field: "productNumber" },
    ]);
    expect(read!.sheet.productNumber).toBeNull();
  });

  it("rejects bodies without a sheet object", async () => {
    const cookie = await signIn("planer");
    const statuses = [];
    for (const body of [{}, { sheet: "1292-00051" }, { sheet: null }]) {
      statuses.push(
        (await sendDraft(request("/api/sheet-drafts", "POST", cookie, body)))
          .status,
      );
    }
    expect(statuses).toEqual([400, 400, 400]);
    expect(await database.db.select().from(sheetDrafts)).toHaveLength(0);
  });

  it("deletes only the user's own draft", async () => {
    const owner = await signIn("planer");
    await sendDraft(
      request("/api/sheet-drafts", "POST", owner, { sheet: SHEET }),
    );
    const [draft] = await list(owner);
    const path = `/api/sheet-drafts/${draft!.id}`;
    const context = { params: Promise.resolve({ id: draft!.id }) };

    const other = await signIn("lager");
    expect(
      (await deleteDraft(request(path, "DELETE", other), context)).status,
    ).toBe(404);
    expect(
      (await deleteDraft(request(path, "DELETE", owner), context)).status,
    ).toBe(204);
    expect(await list(owner)).toEqual([]);
  });
});

describe("sheet draft retention", () => {
  const input = sheetDraftSubmissionSchema.parse({ sheet: SHEET });

  it("keeps the newest 20 per user", async () => {
    const id = await userId("planer");
    const start = Date.parse("2026-03-01T08:00:00Z");
    await Promise.all(
      Array.from({ length: 21 }, (_, index) =>
        addSheetDraft(database.db, id, input, new Date(start + index * 1000)),
      ),
    );
    const drafts = await listSheetDrafts(
      database.db,
      id,
      new Date(start + 60_000),
    );
    expect(drafts).toHaveLength(20);
    expect(drafts[0]!.createdAt.toISOString()).toBe("2026-03-01T08:00:20.000Z");
    expect(drafts[19]!.createdAt.toISOString()).toBe(
      "2026-03-01T08:00:01.000Z",
    );
  });

  it("drops drafts older than 7 days", async () => {
    const id = await userId("planer");
    await addSheetDraft(
      database.db,
      id,
      input,
      new Date("2026-03-01T08:00:00Z"),
    );
    await addSheetDraft(
      database.db,
      id,
      input,
      new Date("2026-03-05T08:00:00Z"),
    );
    const drafts = await listSheetDrafts(
      database.db,
      id,
      new Date("2026-03-08T09:00:00Z"),
    );
    expect(drafts.map(({ createdAt }) => createdAt.toISOString())).toEqual([
      "2026-03-05T08:00:00.000Z",
    ]);
    expect(await database.db.select().from(sheetDrafts)).toHaveLength(1);
  });
});
