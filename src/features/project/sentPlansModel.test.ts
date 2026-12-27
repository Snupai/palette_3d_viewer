import { describe, expect, it } from "vitest";

import {
  loadSentPlans,
  removeSentPlan,
  sendPlanToComputer,
} from "~/features/project/sentPlansModel";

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

describe("sent plans model", () => {
  it("sends only the plan id", async () => {
    const { fetchImpl, calls } = fakeFetch(201);
    expect(await sendPlanToComputer(fetchImpl, "p1")).toEqual({ ok: true });
    expect(calls).toEqual([
      { url: "/api/sent-plans", method: "POST", body: { projectId: "p1" } },
    ]);
  });

  it("tells a lost session, an unsaved plan and other failures apart", async () => {
    expect(await sendPlanToComputer(fakeFetch(401).fetchImpl, "p1")).toEqual({
      ok: false,
      reason: "session-lost",
    });
    expect(await sendPlanToComputer(fakeFetch(404).fetchImpl, "p1")).toEqual({
      ok: false,
      reason: "not-saved",
    });
    expect(await sendPlanToComputer(fakeFetch(500).fetchImpl, "p1")).toEqual({
      ok: false,
      reason: "failed",
    });
    expect(await sendPlanToComputer(failingFetch, "p1")).toEqual({
      ok: false,
      reason: "failed",
    });
  });

  it("loads the list and skips malformed entries", async () => {
    const good = {
      id: "s1",
      projectId: "p1",
      title: "1292-00051",
      createdAt: "2026-12-18T10:00:00.000Z",
    };
    const { fetchImpl } = fakeFetch(200, {
      plans: [good, { id: "s2" }, { ...good, id: "s3", title: null }],
    });
    expect(await loadSentPlans(fetchImpl)).toEqual({
      ok: true,
      plans: [good, { ...good, id: "s3", title: null }],
    });
    expect(await loadSentPlans(fakeFetch(401).fetchImpl)).toEqual({
      ok: false,
      reason: "session-lost",
    });
    expect(await loadSentPlans(failingFetch)).toEqual({
      ok: false,
      reason: "failed",
    });
  });

  it("removes an entry; an already removed one counts as done", async () => {
    const { fetchImpl, calls } = fakeFetch(204, null);
    expect(await removeSentPlan(fetchImpl, "a/b")).toBe(true);
    expect(calls).toEqual([
      { url: "/api/sent-plans/a%2Fb", method: "DELETE", body: undefined },
    ]);
    expect(await removeSentPlan(fakeFetch(404).fetchImpl, "s1")).toBe(true);
    expect(await removeSentPlan(failingFetch, "s1")).toBe(false);
  });
});
