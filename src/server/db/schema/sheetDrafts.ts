import { index, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

import { users } from "./users";

/**
 * Pallet sheets read on one device and waiting for their owner on another
 * (ADR 0014, "Vom Handy"). Only the read values are kept, never the photo;
 * rows expire and belong to exactly one user, so deleting the user removes
 * them.
 */
export const sheetDrafts = pgTable(
  "sheet_drafts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Parsed sheet fields before validation, so corrections retain their warnings. */
    sheet: jsonb("sheet").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("sheet_drafts_user_created_idx").on(table.userId, table.createdAt),
  ],
);

export type SheetDraftRow = typeof sheetDrafts.$inferSelect;
