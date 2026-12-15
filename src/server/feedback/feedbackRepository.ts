import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";

import type { PlannerDatabase } from "~/server/db/database";
import { feedback } from "~/server/db/schema";

export const FEEDBACK_KINDS = ["idea", "problem", "other"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

export const MAX_FEEDBACK_MESSAGE_LENGTH = 4000;
export const MAX_FEEDBACK_CONTACT_LENGTH = 200;
/** Oldest entries beyond this are dropped, so anonymous posts cannot fill the disk. */
export const MAX_STORED_FEEDBACK = 5000;

/** Public submission body (ADR 0013). `website` is a honeypot humans leave empty. */
export const feedbackSubmissionSchema = z.object({
  kind: z.enum(FEEDBACK_KINDS),
  message: z.string().trim().min(1).max(MAX_FEEDBACK_MESSAGE_LENGTH),
  contact: z
    .string()
    .trim()
    .max(MAX_FEEDBACK_CONTACT_LENGTH)
    .optional()
    .transform((value) => (value === undefined || value === "" ? null : value)),
  appVersion: z.string().trim().min(1).max(32),
  locale: z.string().trim().min(1).max(16),
  website: z.string().max(200).optional(),
});
export type FeedbackSubmission = z.output<typeof feedbackSubmissionSchema>;

export type FeedbackEntry = {
  id: string;
  kind: FeedbackKind;
  message: string;
  contact: string | null;
  appVersion: string;
  locale: string;
  createdAt: Date;
};

export async function submitFeedback(
  db: PlannerDatabase,
  input: Omit<FeedbackSubmission, "website">,
  now: Date,
): Promise<FeedbackEntry> {
  const entry: FeedbackEntry = {
    id: randomUUID(),
    kind: input.kind,
    message: input.message,
    contact: input.contact,
    appVersion: input.appVersion,
    locale: input.locale,
    createdAt: now,
  };
  await db.transaction(async (tx) => {
    await tx.insert(feedback).values(entry);
    const overflow = await tx
      .select({ id: feedback.id })
      .from(feedback)
      .orderBy(desc(feedback.createdAt), desc(feedback.id))
      .offset(MAX_STORED_FEEDBACK);
    for (const row of overflow) {
      await tx.delete(feedback).where(eq(feedback.id, row.id));
    }
  });
  return entry;
}

/** Newest first. */
export async function listFeedback(
  db: PlannerDatabase,
): Promise<FeedbackEntry[]> {
  return db
    .select()
    .from(feedback)
    .orderBy(desc(feedback.createdAt), desc(feedback.id));
}

/** Returns whether an entry was deleted. */
export async function deleteFeedback(
  db: PlannerDatabase,
  id: string,
): Promise<boolean> {
  const deleted = await db
    .delete(feedback)
    .where(eq(feedback.id, id))
    .returning({ id: feedback.id });
  return deleted.length > 0;
}
