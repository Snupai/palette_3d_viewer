import type { changelogDe } from "../de/changelog";

export const changelogEn = {
  "changelog.title": "Versions",
  "changelog.link": "Versions",
  "changelog.linkTitle": "Version history (current v{version})",
  "changelog.intro":
    "What changed in each version of the pallet planner, newest first.",
  "changelog.backToPlanner": "Back to the planner",
  "changelog.current": "Current",
  "changelog.kind.new": "New",
  "changelog.kind.improved": "Improved",
  "changelog.kind.fixed": "Fixed",
} as const satisfies Record<keyof typeof changelogDe, string>;
