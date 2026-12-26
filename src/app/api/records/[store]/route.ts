import { getServerDatabase } from "~/server/db/serverDatabase";
import {
  ifNoneMatchIncludes,
  listRecordRevisions,
  recordListEtag,
  type RecordRevision,
} from "~/server/records/recordListEtag";
import { listRecords } from "~/server/records/recordRepository";

import { jsonNoStore, serverStorageDisabled } from "../../auth/responses";
import {
  recordReader,
  rejectionResponse,
  toApiRecord,
  unknownStore,
  visibleCreator,
  writePolicyFor,
} from "../recordApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `GET /api/records/:store` — every record of the store, ordered by id, as
 * `{ records: [{ record, version, createdBy? }] }`. Public (ADR 0003): no
 * session needed, and never filtered by creator; `createdBy` is projected
 * per reader (`toApiRecord`).
 *
 * Answers carry an `ETag` of exactly that projection. A matching
 * `If-None-Match` is answered with 304 without reading any payload.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ store: string }> },
): Promise<Response> {
  const db = getServerDatabase();
  if (!db) return serverStorageDisabled();
  const { store } = await context.params;
  if (!writePolicyFor(store)) return unknownStore();

  const reader = await recordReader(request, db);
  const etagOf = (rows: readonly RecordRevision[]) =>
    recordListEtag(
      store,
      rows.map((row) => ({
        ...row,
        createdBy: visibleCreator(row.createdBy, reader),
      })),
    );

  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch !== null) {
    const etag = etagOf(await listRecordRevisions(db, store));
    if (ifNoneMatchIncludes(ifNoneMatch, etag)) {
      return new Response(null, {
        status: 304,
        headers: { "cache-control": "no-store", etag },
      });
    }
  }

  const result = await listRecords(db, store);
  if (!result.ok) return rejectionResponse(result);
  const response = jsonNoStore({
    records: result.records.map((stored) => toApiRecord(stored, reader)),
  });
  // From the rows just sent, not from the revisions read above: a write in
  // between must not label this body with another state's tag.
  response.headers.set("etag", etagOf(result.records));
  return response;
}
