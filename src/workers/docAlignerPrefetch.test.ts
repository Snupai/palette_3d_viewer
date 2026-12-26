import { describe, expect, it } from "vitest";
import {
  CAMERA_BUTTON_MEDIA_QUERY,
  PREFETCH_FALLBACK_DELAY_MS,
  PREFETCH_IDLE_TIMEOUT_MS,
  prefetchWhenCameraOffered,
  shouldPrefetchDocAligner,
  whenIdleAfterLoad,
  type IdleScheduler,
} from "~/workers/docAlignerPrefetch";

const camera = { mediaDevices: { getUserMedia: () => undefined } };
const capable = {
  isSecureContext: true,
  navigator: camera,
  Worker: class {},
  OffscreenCanvas: class {},
  createImageBitmap: () => undefined,
};

describe("shouldPrefetchDocAligner", () => {
  it("prefetches on capable browsers with a normal connection", () => {
    expect(shouldPrefetchDocAligner(capable)).toBe(true);
    expect(
      shouldPrefetchDocAligner({
        ...capable,
        navigator: { ...camera, connection: { effectiveType: "3g" } },
      }),
    ).toBe(true);
  });

  it("skips Save-Data and 2G connections", () => {
    for (const connection of [
      { saveData: true, effectiveType: "4g" },
      { effectiveType: "2g" },
      { effectiveType: "slow-2g" },
    ]) {
      expect(
        shouldPrefetchDocAligner({
          ...capable,
          navigator: { ...camera, connection },
        }),
      ).toBe(false);
    }
  });

  it("skips browsers that could not run the model anyway", () => {
    expect(shouldPrefetchDocAligner({ ...capable, Worker: undefined })).toBe(
      false,
    );
    expect(
      shouldPrefetchDocAligner({ ...capable, OffscreenCanvas: undefined }),
    ).toBe(false);
  });

  it("skips browsers without the live camera", () => {
    expect(shouldPrefetchDocAligner({ ...capable, navigator: {} })).toBe(false);
    expect(
      shouldPrefetchDocAligner({ ...capable, isSecureContext: false }),
    ).toBe(false);
  });
});

/** Scheduler whose load event, idle callbacks and timers run on demand. */
function fakeScheduler(
  readyState: string,
  idle: boolean,
): IdleScheduler & {
  fireLoad: () => void;
  flush: () => void;
  waits: string[];
} {
  let loadListener: (() => void) | null = null;
  const queued = new Map<number, () => void>();
  let next = 1;
  const waits: string[] = [];
  const queue = (callback: () => void, label: string) => {
    waits.push(label);
    queued.set(next, callback);
    return next++;
  };
  return {
    document: { readyState },
    addEventListener: (_type, listener) => {
      loadListener = listener;
    },
    removeEventListener: (_type, listener) => {
      if (loadListener === listener) loadListener = null;
    },
    requestIdleCallback: idle
      ? (callback, { timeout }) => queue(callback, `idle ${timeout}`)
      : undefined,
    cancelIdleCallback: (handle) => queued.delete(handle),
    setTimeout: (callback, ms) => queue(callback, `timeout ${ms}`),
    clearTimeout: (handle) => queued.delete(handle),
    fireLoad: () => loadListener?.(),
    flush: () => {
      for (const [handle, callback] of [...queued]) {
        queued.delete(handle);
        callback();
      }
    },
    waits,
  };
}

describe("whenIdleAfterLoad", () => {
  it("waits for an idle moment on a loaded page", () => {
    const scope = fakeScheduler("complete", true);
    let runs = 0;
    whenIdleAfterLoad(scope, () => runs++);
    expect([runs, scope.waits]).toEqual([
      0,
      [`idle ${PREFETCH_IDLE_TIMEOUT_MS}`],
    ]);
    scope.flush();
    expect(runs).toBe(1);
  });

  it("waits for the load event first", () => {
    const scope = fakeScheduler("interactive", true);
    let runs = 0;
    whenIdleAfterLoad(scope, () => runs++);
    scope.flush();
    expect([runs, scope.waits]).toEqual([0, []]);
    scope.fireLoad();
    scope.flush();
    expect(runs).toBe(1);
  });

  it("uses a delay where requestIdleCallback is missing (Safari)", () => {
    const scope = fakeScheduler("complete", false);
    let runs = 0;
    whenIdleAfterLoad(scope, () => runs++);
    expect(scope.waits).toEqual([`timeout ${PREFETCH_FALLBACK_DELAY_MS}`]);
    scope.flush();
    expect(runs).toBe(1);
  });

  it("never runs once cancelled, before or after load", () => {
    for (const readyState of ["loading", "complete"]) {
      const scope = fakeScheduler(readyState, true);
      let runs = 0;
      const cancel = whenIdleAfterLoad(scope, () => runs++);
      cancel();
      scope.fireLoad();
      scope.flush();
      expect(runs).toBe(0);
    }
  });
});

/** Capable browser on a loaded page whose viewport can change width. */
function fakeViewport(narrow: boolean) {
  const listeners = new Set<() => void>();
  const queries: string[] = [];
  const media = {
    matches: narrow,
    addEventListener: (_type: "change", listener: () => void) => {
      listeners.add(listener);
    },
    removeEventListener: (_type: "change", listener: () => void) => {
      listeners.delete(listener);
    },
  };
  return {
    ...capable,
    ...fakeScheduler("complete", true),
    matchMedia: (query: string) => {
      queries.push(query);
      return media;
    },
    queries,
    listeners,
    resize: (nextNarrow: boolean) => {
      media.matches = nextNarrow;
      for (const listener of [...listeners]) listener();
    },
  };
}

describe("prefetchWhenCameraOffered", () => {
  it("prefetches once on a narrow viewport", () => {
    const scope = fakeViewport(true);
    let runs = 0;
    prefetchWhenCameraOffered(scope, true, () => runs++);
    expect([runs, scope.queries]).toEqual([0, [CAMERA_BUTTON_MEDIA_QUERY]]);
    scope.flush();
    scope.resize(false);
    scope.resize(true);
    scope.flush();
    expect([runs, scope.listeners.size]).toEqual([1, 0]);
  });

  it("waits on a wide viewport until it becomes narrow", () => {
    const scope = fakeViewport(false);
    let runs = 0;
    prefetchWhenCameraOffered(scope, true, () => runs++);
    scope.flush();
    expect([runs, scope.waits, scope.listeners.size]).toEqual([0, [], 1]);
    scope.resize(true);
    expect(scope.listeners.size).toBe(0);
    scope.flush();
    expect(runs).toBe(1);
  });

  it("goes back to waiting when the viewport widens before the idle moment", () => {
    const scope = fakeViewport(true);
    let runs = 0;
    prefetchWhenCameraOffered(scope, true, () => runs++);
    scope.resize(false);
    scope.flush();
    expect([runs, scope.listeners.size]).toEqual([0, 1]);
    scope.resize(true);
    scope.flush();
    expect(runs).toBe(1);
  });

  it("never prefetches or listens without AI features, camera or matchMedia", () => {
    for (const narrow of [true, false]) {
      const scope = fakeViewport(narrow);
      let runs = 0;
      prefetchWhenCameraOffered(scope, false, () => runs++);
      prefetchWhenCameraOffered(
        { ...scope, navigator: {} },
        true,
        () => runs++,
      );
      prefetchWhenCameraOffered(
        { ...scope, matchMedia: undefined },
        true,
        () => runs++,
      );
      scope.resize(true);
      scope.flush();
      expect([runs, scope.waits, scope.listeners.size]).toEqual([0, [], 0]);
    }
  });

  it("cleans up when cancelled, before and after the viewport turns narrow", () => {
    for (const narrowFirst of [true, false]) {
      const scope = fakeViewport(false);
      let runs = 0;
      const cancel = prefetchWhenCameraOffered(scope, true, () => runs++);
      if (narrowFirst) scope.resize(true);
      cancel();
      scope.resize(true);
      scope.flush();
      expect([runs, scope.listeners.size]).toEqual([0, 0]);
    }
  });
});
