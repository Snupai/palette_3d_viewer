import { liveCameraSupported } from "~/features/project/documentCameraModel";

/**
 * When to prefetch the DocAligner model: only where the live sheet camera is
 * offered, after the page has loaded and the browser is idle, never on
 * Save-Data or very slow connections. A skipped prefetch only means that the
 * camera downloads the files itself when it opens. Main-thread work is limited
 * to scheduling and starting the worker; the downloads run in the worker at
 * low priority.
 */

type Connection = { saveData?: boolean; effectiveType?: string };

export type PrefetchEnvironment = {
  isSecureContext?: boolean;
  navigator?: {
    connection?: Connection;
    mediaDevices?: { getUserMedia?: unknown };
  };
  Worker?: unknown;
  OffscreenCanvas?: unknown;
  createImageBitmap?: unknown;
};

/** Connections on which ≈ 12 MB in the background would hurt. */
const SLOW_CONNECTIONS = new Set(["slow-2g", "2g"]);

export function shouldPrefetchDocAligner(scope: PrefetchEnvironment): boolean {
  if (
    !liveCameraSupported(scope) ||
    typeof scope.Worker !== "function" ||
    typeof scope.OffscreenCanvas !== "function" ||
    typeof scope.createImageBitmap !== "function"
  ) {
    return false;
  }
  const connection = scope.navigator?.connection;
  if (connection?.saveData) return false;
  if (
    connection?.effectiveType &&
    SLOW_CONNECTIONS.has(connection.effectiveType)
  ) {
    return false;
  }
  return true;
}

export type IdleScheduler = {
  document: { readyState: string };
  addEventListener: (
    type: "load",
    listener: () => void,
    options: { once: true },
  ) => void;
  removeEventListener: (type: "load", listener: () => void) => void;
  requestIdleCallback?: (
    callback: () => void,
    options: { timeout: number },
  ) => number;
  cancelIdleCallback?: (handle: number) => void;
  setTimeout: (callback: () => void, ms: number) => number;
  clearTimeout: (handle: number) => void;
};

/** Longest wait for an idle moment once the page has loaded. */
export const PREFETCH_IDLE_TIMEOUT_MS = 10_000;
/** Where `requestIdleCallback` is missing (Safari): this long after load. */
export const PREFETCH_FALLBACK_DELAY_MS = 3_000;

/**
 * Runs `task` once the page has loaded and the browser is idle. Returns a
 * cancel function.
 */
export function whenIdleAfterLoad(
  scope: IdleScheduler,
  task: () => void,
): () => void {
  let cancelled = false;
  let cancelWait: (() => void) | null = null;
  const run = () => {
    if (!cancelled) task();
  };
  const afterLoad = () => {
    if (cancelled) return;
    if (scope.requestIdleCallback) {
      const handle = scope.requestIdleCallback(run, {
        timeout: PREFETCH_IDLE_TIMEOUT_MS,
      });
      cancelWait = () => scope.cancelIdleCallback?.(handle);
    } else {
      const handle = scope.setTimeout(run, PREFETCH_FALLBACK_DELAY_MS);
      cancelWait = () => scope.clearTimeout(handle);
    }
  };
  if (scope.document.readyState === "complete") {
    afterLoad();
  } else {
    scope.addEventListener("load", afterLoad, { once: true });
    cancelWait = () => scope.removeEventListener("load", afterLoad);
  }
  return () => {
    cancelled = true;
    cancelWait?.();
  };
}

/**
 * Viewports that show the camera button: the exact complement of Tailwind's
 * `md:hidden` on it (see SheetPhotoImport).
 */
export const CAMERA_BUTTON_MEDIA_QUERY = "(width < 48rem)";

type ViewportQuery = {
  readonly matches: boolean;
  addEventListener: (type: "change", listener: () => void) => void;
  removeEventListener: (type: "change", listener: () => void) => void;
};

export type PrefetchScope = PrefetchEnvironment &
  IdleScheduler & { matchMedia?: (query: string) => ViewportQuery };

/**
 * Runs `prefetch` at most once, at an idle moment while the camera button is
 * on screen. On a wider viewport it waits until a resize or rotation makes it
 * narrow enough. Returns a cancel function.
 */
export function prefetchWhenCameraOffered(
  scope: PrefetchScope,
  aiFeaturesEnabled: boolean,
  prefetch: () => void,
): () => void {
  const viewport = aiFeaturesEnabled
    ? scope.matchMedia?.(CAMERA_BUTTON_MEDIA_QUERY)
    : undefined;
  if (!viewport) return () => undefined;

  let cancelWait: (() => void) | null = null;
  const wait = () => {
    cancelWait = null;
    if (!shouldPrefetchDocAligner(scope)) return;
    if (viewport.matches) {
      cancelWait = whenIdleAfterLoad(scope, () => {
        // Widened again before the idle moment: back to waiting.
        if (viewport.matches) prefetch();
        else wait();
      });
      return;
    }
    const onChange = () => {
      if (!viewport.matches) return;
      viewport.removeEventListener("change", onChange);
      wait();
    };
    viewport.addEventListener("change", onChange);
    cancelWait = () => viewport.removeEventListener("change", onChange);
  };
  wait();
  return () => cancelWait?.();
}
