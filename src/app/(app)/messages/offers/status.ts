/** How each offer status reads, and its badge tone. */
export const OFFER_STATUS = {
  draft: ["Draft", "neutral"],
  queued: ["Queued", "neutral"],
  sending: ["Sending", "teal"],
  done: ["Finished", "success"],
  cancelled: ["Cancelled", "danger"],
} as const;
