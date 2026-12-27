"use client";

import { useEffect } from "react";
import { aiFeaturesEnabled } from "~/lib/aiFeatures";
import { prefetchWhenCameraOffered } from "~/workers/docAlignerPrefetch";

/**
 * Downloads the sheet camera's DocAligner model and runtime in the background
 * once the page has loaded and the browser is idle, so the camera can use
 * them right away. Renders nothing; skipped where the camera is not offered
 * and on Save-Data or 2G.
 */
export function DocAlignerPrefetch() {
  useEffect(() => {
    return prefetchWhenCameraOffered(window, aiFeaturesEnabled, () => {
      // Loaded only now, so the client stays out of the first-load bundle.
      void import("~/workers/docAlignerClient")
        .then(({ sharedDocAligner }) => sharedDocAligner()?.prefetch())
        .catch(() => undefined);
    });
  }, []);
  return null;
}
