// @vitest-environment node
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import journal from "../../../drizzle/meta/_journal.json";
import { readMigrationFiles } from "drizzle-orm/migrator";

import { asc, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  assertDatabaseUrl,
  DEFAULT_MIGRATIONS_FOLDER,
  type OpenDatabase,
  openDatabase,
} from "./database";
import { plannerRecords, users } from "./schema";
import { openMigratedTestDatabase, openTestDatabase } from "./testing";

const opened: OpenDatabase[] = [];

async function track(
  pending: OpenDatabase | Promise<OpenDatabase>,
): Promise<OpenDatabase> {
  const database = await pending;
  opened.push(database);
  return database;
}

/** Rows of a raw query; PGlite wraps them in `{ rows }`. */
async function rows<T>(database: OpenDatabase, query: ReturnType<typeof sql>) {
  const result = (await database.db.execute(query)) as { rows: T[] };
  return result.rows;
}

afterEach(async () => {
  for (const database of opened.splice(0)) await database.close();
});

describe("assertDatabaseUrl", () => {
  it("accepts postgres URLs and rejects anything else", () => {
    expect(
      assertDatabaseUrl(" postgres://palette:palette@127.0.0.1:5432/palette "),
    ).toBe("postgres://palette:palette@127.0.0.1:5432/palette");
    expect(assertDatabaseUrl("postgresql://db/palette")).toBe(
      "postgresql://db/palette",
    );
    for (const url of ["", "/var/lib/palette.db", "mysql://db/palette"]) {
      expect(() => assertDatabaseUrl(url)).toThrow(
        "DATABASE_URL must be a postgres:// or postgresql:// connection URL.",
      );
    }
  });

  it("is applied by openDatabase before any connection is made", () => {
    expect(() => openDatabase("file:palette.db")).toThrow(
      "DATABASE_URL must be a postgres:// or postgresql:// connection URL.",
    );
  });
});

describe("migrations", () => {
  it("create planner_records with the ADR 0004 columns", async () => {
    const database = await track(openMigratedTestDatabase());

    const columns = await rows(
      database,
      sql`SELECT column_name AS name, data_type AS type, is_nullable AS nullable, column_default AS "default"
          FROM information_schema.columns
          WHERE table_name = 'planner_records'
          ORDER BY ordinal_position`,
    );
    expect(columns).toEqual([
      { name: "store", type: "text", nullable: "NO", default: null },
      { name: "id", type: "text", nullable: "NO", default: null },
      { name: "json", type: "jsonb", nullable: "NO", default: null },
      { name: "version", type: "integer", nullable: "NO", default: "1" },
      { name: "created_by", type: "text", nullable: "YES", default: null },
      {
        name: "created_at",
        type: "timestamp with time zone",
        nullable: "NO",
        default: "now()",
      },
      {
        name: "updated_at",
        type: "timestamp with time zone",
        nullable: "NO",
        default: "now()",
      },
      { name: "deleted", type: "boolean", nullable: "NO", default: "false" },
    ]);

    const primaryKey = await rows(
      database,
      sql`SELECT a.attname AS column
          FROM pg_index i
          JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, position) ON true
          JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
          WHERE i.indrelid = 'planner_records'::regclass AND i.indisprimary
          ORDER BY k.position`,
    );
    expect(primaryKey).toEqual([{ column: "store" }, { column: "id" }]);
  });

  it("preserves existing records when adding tombstones", async () => {
    const database = await track(openTestDatabase());
    const migrations = readMigrationFiles({
      migrationsFolder: DEFAULT_MIGRATIONS_FOLDER,
    });
    const tombstoneIndex = migrations.findIndex((migration) =>
      migration.sql.some((statement) =>
        statement.includes('ADD COLUMN "deleted"'),
      ),
    );
    expect(tombstoneIndex).toBe(2);
    for (const migration of migrations.slice(0, tombstoneIndex)) {
      for (const statement of migration.sql)
        await database.db.execute(sql.raw(statement));
    }
    await database.db
      .execute(sql`INSERT INTO users (id, username, password_hash, role)
      VALUES ('owner', 'owner', 'unused', 'user')`);
    await database.db.execute(sql`INSERT INTO planner_records
      (store, id, json, version, created_by, created_at, updated_at)
      VALUES ('projects', 'existing', '{"id":"existing","name":"A"}', 7, 'owner',
        '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z')`);
    for (const migration of migrations.slice(tombstoneIndex)) {
      for (const statement of migration.sql)
        await database.db.execute(sql.raw(statement));
    }
    expect(await database.db.select().from(plannerRecords)).toEqual([
      {
        store: "projects",
        id: "existing",
        json: { id: "existing", name: "A" },
        version: 7,
        createdBy: "owner",
        deleted: false,
        createdAt: new Date("2026-01-01T00:00:00Z"),
        updatedAt: new Date("2026-01-02T00:00:00Z"),
      },
    ]);
  });

  it("upgrades an installation already migrated through feedback", async () => {
    const database = await track(openTestDatabase());
    const folder = mkdtempSync(join(tmpdir(), "planner-upgrade-"));
    try {
      const entries = journal.entries.slice(0, 4);
      expect(entries[3]?.tag).toBe("0003_feedback");
      mkdirSync(join(folder, "meta"));
      writeFileSync(
        join(folder, "meta/_journal.json"),
        JSON.stringify({ ...journal, entries }),
      );
      for (const { tag } of entries)
        copyFileSync(
          join(DEFAULT_MIGRATIONS_FOLDER, tag + ".sql"),
          join(folder, tag + ".sql"),
        );
      await database.migrate(folder);
      await database.db.execute(
        sql`INSERT INTO feedback (id,kind,message,app_version,locale) VALUES ('old','idea','keep','1','de')`,
      );
      await database.migrate();
      expect(await rows(database, sql`SELECT message FROM feedback`)).toEqual([
        { message: "keep" },
      ]);
      expect(await rows(database, sql`SELECT * FROM plan_finals`)).toEqual([]);
      expect(await rows(database, sql`SELECT * FROM hmi_devices`)).toEqual([]);
      expect(await rows(database, sql`SELECT * FROM hmi_proposals`)).toEqual(
        [],
      );
      expect(await rows(database, sql`SELECT * FROM sent_plans`)).toEqual([]);
      expect(await rows(database, sql`SELECT * FROM sheet_drafts`)).toEqual([]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("are idempotent and recorded once", async () => {
    const database = await track(openTestDatabase());
    await database.migrate();
    await database.migrate();

    const applied = await rows(
      database,
      sql`SELECT COUNT(*)::int AS count FROM drizzle.__drizzle_migrations`,
    );
    expect(applied).toEqual([{ count: 8 }]);
  });
});

describe("planner_records", () => {
  // One migrated PGlite for this block (each boot costs ~2 s); emptied
  // between tests so every case starts from the migrated, empty table.
  let shared: OpenDatabase;
  beforeAll(async () => {
    shared = await openMigratedTestDatabase();
  });
  afterEach(async () => {
    await shared.db.execute(
      sql`TRUNCATE hmi_proposals, hmi_devices, plan_finals, planner_records`,
    );
  });
  afterAll(async () => {
    await shared.close();
  });
  it("round-trips jsonb records and fills version and timestamps", async () => {
    const { db } = shared;
    // created_by references users.id (#28).
    await db.insert(users).values({
      id: "user-7",
      username: "user-7",
      passwordHash: "$argon2id$unused",
      role: "user",
    });
    const json = {
      id: "p-1",
      name: "Halle 3",
      layers: [1, 2],
      nested: { a: null },
    };
    await db.insert(plannerRecords).values({
      store: "projects",
      id: "p-1",
      json,
      createdBy: "user-7",
      createdAt: new Date("2026-11-04T08:00:00.000Z"),
      updatedAt: new Date("2026-11-04T08:00:00.500Z"),
    });

    const stored = await db
      .select()
      .from(plannerRecords)
      .where(eq(plannerRecords.store, "projects"));
    expect(stored).toEqual([
      {
        store: "projects",
        id: "p-1",
        json,
        deleted: false,
        version: 1,
        createdBy: "user-7",
        createdAt: new Date("2026-11-04T08:00:00.000Z"),
        updatedAt: new Date("2026-11-04T08:00:00.500Z"),
      },
    ]);

    await db
      .insert(plannerRecords)
      .values({ store: "pallets", id: "d", json: {} });
    const [defaults] = await db
      .select({
        version: plannerRecords.version,
        createdBy: plannerRecords.createdBy,
        sameStamp: sql<boolean>`${plannerRecords.createdAt} = ${plannerRecords.updatedAt}`,
      })
      .from(plannerRecords)
      .where(eq(plannerRecords.store, "pallets"));
    expect(defaults).toEqual({ version: 1, createdBy: null, sameStamp: true });
  });

  it("allows the same id in different stores but not twice in one store", async () => {
    const { db } = shared;
    const row = { id: "shared", json: {} };
    await db.insert(plannerRecords).values({ ...row, store: "projects" });
    await db.insert(plannerRecords).values({ ...row, store: "pallets" });

    await expect(
      db.insert(plannerRecords).values({ ...row, store: "projects" }),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({
        message:
          'duplicate key value violates unique constraint "planner_records_store_id_pk"',
      }) as unknown,
    });
    const keys = await db
      .select({ store: plannerRecords.store, id: plannerRecords.id })
      .from(plannerRecords)
      .orderBy(asc(plannerRecords.store));
    expect(keys).toEqual([
      { store: "pallets", id: "shared" },
      { store: "projects", id: "shared" },
    ]);
  });

  it("rejects non-object JSON and non-positive versions", async () => {
    const { db } = shared;
    const row = { store: "projects", id: "p" };

    await expect(
      db
        .insert(plannerRecords)
        .values({ ...row, json: [1, 2] as unknown as Record<string, unknown> }),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({
        message:
          'new row for relation "planner_records" violates check constraint "planner_records_json_object"',
      }) as unknown,
    });
    await expect(
      db.insert(plannerRecords).values({ ...row, json: {}, version: 0 }),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({
        message:
          'new row for relation "planner_records" violates check constraint "planner_records_version_positive"',
      }) as unknown,
    });
  });
});
