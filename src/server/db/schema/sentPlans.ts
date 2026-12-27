import {
  uniqueIndex,
  index,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

import { users } from "./users";

/**
 * Finished plans a user sent from one device to their own account, so the
 * computer can download the `.rob` (ADR 0014, "Vom Handy"). Only a pointer to
 * the stored plan (`planner_records`, store `projects`); the plan itself
 * stays where it is. Rows expire and belong to exactly one user.
 */
export const sentPlans = pgTable(
  "sent_plans",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** `planner_records.id` of a record in the `projects` store. */
    projectId: text("project_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("sent_plans_user_project_idx").on(
      table.userId,
      table.projectId,
    ),
    index("sent_plans_user_created_idx").on(table.userId, table.createdAt),
  ],
);

export type SentPlanRow = typeof sentPlans.$inferSelect;
