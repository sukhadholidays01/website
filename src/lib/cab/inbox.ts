import type { CabStatus } from "./types";

// Presentation groups only: never persisted as a second lead lifecycle.
export const inboxGroups = {
  ALL: { label: "All requests", statuses: [] },
  NEW: { label: "Needs quotation", statuses: ["REQUESTED"] },
  RESPONSE: { label: "Awaiting customer", statuses: ["QUOTED"] },
  ACCEPTED: { label: "Accepted", statuses: ["ACCEPTED"] },
  CONVERTED: { label: "Confirmed / active", statuses: ["CONFIRMED", "ASSIGNED", "IN_PROGRESS"] },
  CLOSED: { label: "Closed", statuses: ["COMPLETED", "CANCELLED"] },
} satisfies Record<string, { label: string; statuses: CabStatus[] }>;
export type InboxGroup = keyof typeof inboxGroups;
export const inboxStatuses: CabStatus[] = ["REQUESTED", "QUOTED", "ACCEPTED", "CONFIRMED", "ASSIGNED", "IN_PROGRESS", "COMPLETED", "CANCELLED"];
