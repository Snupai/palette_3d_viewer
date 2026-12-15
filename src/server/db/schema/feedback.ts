import { sql } from "drizzle-orm";
import { check, index, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Anonymous feedback and feature requests (ADR 0013). Anyone may submit
 * without signing in; only admins read or delete. No IP address or session
 * is stored — `contact` is whatever the sender chose to leave, if anything.
 */
export const feedback = pgTable(
  "feedback",
  {
    id: text("id").primaryKey(),
    kind: text("kind", { enum: ["idea", "problem", "other"] }).notNull(),
    message: text("message").notNull(),
    contact: text("contact"),
    /** App version and UI language at submission, for triage. */
    appVersion: text("app_version").notNull(),
    locale: text("locale").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "feedback_kind_valid",
      sql`${table.kind} IN ('idea', 'problem', 'other')`,
    ),
    index("feedback_created_at_idx").on(table.createdAt),
  ],
);

export type FeedbackRow = typeof feedback.$inferSelect;
