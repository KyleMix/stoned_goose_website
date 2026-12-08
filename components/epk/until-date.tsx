"use client";

import { useEffect, useState, type ReactNode } from "react";
import { isBeforeSiteDate } from "@/lib/dates";

/**
 * Renders its children until `date` (YYYY-MM-DD, Pacific), then nothing.
 *
 * This is a static export: the HTML is whatever the build saw. So the check
 * runs twice. The server pass decides what the exported HTML holds, and the
 * browser checks again after hydration, so a page built in December stops
 * saying "Work begins January 1" on January 1 without a rebuild.
 *
 * `shownAtBuild` is the server's answer, passed down so the first client
 * render matches the HTML exactly (no hydration mismatch); the effect then
 * corrects it. Server components compute it with isBeforeSiteDate(date).
 * Inside a client-only view that never rendered on the server, omit it.
 */
export function UntilDate({
  date,
  shownAtBuild,
  children,
}: {
  date: string;
  shownAtBuild?: boolean;
  children: ReactNode;
}) {
  const [visible, setVisible] = useState(
    () => shownAtBuild ?? isBeforeSiteDate(date),
  );

  useEffect(() => {
    setVisible(isBeforeSiteDate(date));
  }, [date]);

  return visible ? <>{children}</> : null;
}
