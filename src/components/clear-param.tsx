"use client";

import { useEffect } from "react";

/**
 * Removes a one-time flag such as `?saved=1` from the address bar once the
 * page has shown its message, so a reload, a bookmark or a shared link
 * doesn't announce the save again. The message stays on screen until the
 * user moves on.
 */
export function ClearParam({ name }: { name: string }) {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(name)) return;
    url.searchParams.delete(name);
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, [name]);
  return null;
}
