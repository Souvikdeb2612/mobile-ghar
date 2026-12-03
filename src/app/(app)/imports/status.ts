export const IMPORT_STEPS = ["Upload file", "Match columns", "Review dry run", "Import"];

export const IMPORT_STATUS = {
  uploaded: ["Waiting for dry run", "neutral"],
  checked: ["Dry run done", "teal"],
  importing: ["Importing…", "warning"],
  done: ["Imported", "success"],
  failed: ["Failed", "danger"],
  cancelled: ["Cancelled", "neutral"],
} as const;
