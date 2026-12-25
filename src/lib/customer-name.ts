/** Tally bills can have a mobile number and no buyer name (SPEC §3.2). The name is added later. */
export const NAME_NOT_ADDED = "Name not added";

/** A customer's name for the screen. */
export const customerLabel = (name: string | null | undefined): string => name || NAME_NOT_ADDED;
