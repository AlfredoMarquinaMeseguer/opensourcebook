/**
 * This visit to Open Sourcebook, for what the engine does only so much of in
 * one without asking (engine/docs/practice.md, "How questions are written").
 * It lasts while the tab is open, a reload included, and no longer than the
 * day, so a tab that is never closed starts a new one each morning.
 */
import { localDay } from "../plan/days";

const KEY = "opensourcebook.visit";
let here: string | undefined;

export function visitId(now: Date = new Date()): string {
  here ??= kept() ?? Math.random().toString(36).slice(2, 12);
  try {
    window.sessionStorage.setItem(KEY, here);
  } catch {
    // Storage is off: the visit lasts until the page is loaded again.
  }
  return `${localDay(now)}-${here}`;
}

function kept(): string | undefined {
  try {
    return window.sessionStorage.getItem(KEY) ?? undefined;
  } catch {
    return undefined;
  }
}
