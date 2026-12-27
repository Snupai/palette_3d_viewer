import { describe, expect, it } from "vitest";

import {
  rawPalletSheetSchema,
  type PalletSheet,
} from "~/domain/sheetExtraction";
import {
  loadSheetDrafts,
  removeSheetDraft,
  sendSheetDraft,
  sheetDraftTitle,
} from "~/features/project/sheetDraftsModel";

const SHEET: PalletSheet = {
  sheetType: null,
  productName: "Testkarton",
  productNumber: "1292-00051",
  cartonId: "UK02459",
  cartonMm: { length: 400, width: 300, height: 200 },
  blockMm: { length: 1200, width: 800, height: 1000 },
  palletMm: { length: 1200, width: 800 },
  loadSpaceHeightMm: null,
  totalHeightMm: null,
  cartonsPerLayer: 8,
  layers: 5,
  cartonsPerPallet: 40,
  unitsPerCarton: null,
  cartonWeightKg: null,
  handwrittenNotes: null,
};

const RAW = rawPalletSheetSchema.parse(SHEET);

type Call = { url: string; method: string; body: unknown };

function fakeFetch(status: number, body: unknown = {}) {
  const calls: Call[] = [];
  const fetchImpl = ((url: string, init: RequestInit = {}) => {
    calls.push({
      url,
      method: init.method ?? "GET",
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
    });
    return Promise.resolve(
      body === null
        ? new Response(null, { status })
        : Response.json(body, { status }),
    );
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const failingFetch = (() =>
  Promise.reject(new TypeError("offline"))) as typeof fetch;

describe("sheet drafts model", () => {
  it("sends only the sheet", async () => {
    const { fetchImpl, calls } = fakeFetch(201);
    expect(await sendSheetDraft(fetchImpl, RAW)).toEqual({ ok: true });
    expect(calls).toEqual([
      { url: "/api/sheet-drafts", method: "POST", body: { sheet: SHEET } },
    ]);
  });

  it("reports a lost session and other failures separately", async () => {
    expect(await sendSheetDraft(fakeFetch(401).fetchImpl, RAW)).toEqual({
      ok: false,
      reason: "session-lost",
    });
    expect(await sendSheetDraft(fakeFetch(500).fetchImpl, RAW)).toEqual({
      ok: false,
      reason: "failed",
    });
    expect(await sendSheetDraft(failingFetch, RAW)).toEqual({
      ok: false,
      reason: "failed",
    });
    expect(await loadSheetDrafts(fakeFetch(401).fetchImpl)).toEqual({
      ok: false,
      reason: "session-lost",
    });
  });

  it("loads drafts and skips malformed entries", async () => {
    const draft = {
      id: "d1",
      sheet: SHEET,
      issues: [],
      createdAt: "2026-12-18T08:30:00.000Z",
    };
    const { fetchImpl } = fakeFetch(200, {
      drafts: [draft, { id: "broken" }],
    });
    expect(await loadSheetDrafts(fetchImpl)).toEqual({
      ok: true,
      drafts: [draft],
    });
  });

  it("treats an already removed draft as removed", async () => {
    const removed = fakeFetch(204, null);
    expect(await removeSheetDraft(removed.fetchImpl, "a/b")).toBe(true);
    expect(removed.calls[0]).toMatchObject({
      url: "/api/sheet-drafts/a%2Fb",
      method: "DELETE",
    });
    expect(await removeSheetDraft(fakeFetch(404).fetchImpl, "x")).toBe(true);
    expect(await removeSheetDraft(fakeFetch(500).fetchImpl, "x")).toBe(false);
  });

  it("titles a draft by product number, then name, then carton id", () => {
    expect(sheetDraftTitle(SHEET)).toBe("1292-00051");
    expect(sheetDraftTitle({ ...SHEET, productNumber: null })).toBe(
      "Testkarton",
    );
    expect(
      sheetDraftTitle({ ...SHEET, productNumber: null, productName: null }),
    ).toBe("UK02459");
  });
});
