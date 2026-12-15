import { notFound } from "next/navigation";

import { FeedbackScreen } from "~/features/feedback/FeedbackScreen";
import { configuredStorageMode } from "~/lib/storageMode";

/**
 * `/feedback` — anonymous feedback and feature requests (ADR 0013). Local
 * storage mode has no server database to keep them in, so the page is 404.
 */
export default function FeedbackPage() {
  if (configuredStorageMode !== "server") notFound();
  return (
    <main className="fable-app">
      <FeedbackScreen />
    </main>
  );
}
