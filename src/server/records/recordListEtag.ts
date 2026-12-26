import { createHash } from "node:crypto";

import { and, asc, eq } from "drizzle-orm";

import type { PlannerDatabase } from "../db/database";
import { plannerRecords } from "../db/schema";
import type { StoredRecord } from "./recordRepository";

/**
 * Validators for the record list (`GET /api/records/:store`). Server-only.
 *
 * Every put bumps `version` and tombstones keep it (ADR 0011), so id, version
 * and `updatedAt` identify a payload without reading it.
 */

/**
 * Bump when the list body changes for unchanged rows: a new answer format, or
 * a migration that rewrites `json` without touching `version`/`updatedAt`.
 */
const LIST_ETAG_FORMAT = "record-list-v1";

/** What identifies a record's state without its payload. */
export type RecordRevision = Pick<
  StoredRecord,
  "id" | "version" | "updatedAt" | "createdBy"
>;

/**
 * Revisions of every live record of one store, in the order of `listRecords`
 * (the tag depends on it). The caller has already checked the store name.
 */
export async function listRecordRevisions(
  db: PlannerDatabase,
  store: string,
): Promise<RecordRevision[]> {
  return db
    .select({
      id: plannerRecords.id,
      version: plannerRecords.version,
      updatedAt: plannerRecords.updatedAt,
      createdBy: plannerRecords.createdBy,
    })
    .from(plannerRecords)
    .where(
      and(eq(plannerRecords.store, store), eq(plannerRecords.deleted, false)),
    )
    .orderBy(asc(plannerRecords.id));
}

/**
 * Strong `ETag` of a list answer. `createdBy` is the creator as sent to this
 * reader; `undefined` (field omitted), `null` and an id yield different tags.
 */
export function recordListEtag(
  store: string,
  rows: readonly (Omit<RecordRevision, "createdBy"> & {
    createdBy: string | null | undefined;
  })[],
): string {
  // JSON would write `undefined` as `null`, hence the shorter tuple.
  const entries = rows.map(({ id, version, updatedAt, createdBy }) =>
    createdBy === undefined
      ? [id, version, updatedAt.getTime()]
      : [id, version, updatedAt.getTime(), createdBy],
  );
  const digest = createHash("sha256")
    .update(JSON.stringify([LIST_ETAG_FORMAT, store, entries]))
    .digest("hex");
  return `"${digest}"`;
}

/**
 * Whether an `If-None-Match` value covers `etag`, by weak comparison
 * (RFC 9110, 13.1.2): compressing proxies may turn the tag into `W/"…"`.
 * `*` matches, because a list always exists, even an empty one.
 */
export function ifNoneMatchIncludes(header: string, etag: string): boolean {
  if (header.trim() === "*") return true;
  return header.match(/"[^"]*"/g)?.includes(etag) ?? false;
}
