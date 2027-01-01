/** The rules a practice can follow. Each practice keeps the one it began with, by id, with its numbers. */
import { ladder } from "./ladder";
import type { ProgressionRule } from "./rule";

// A rule reads only its own numbers, which are kept as JSON beside its id.
const RULES: readonly ProgressionRule[] = [ladder as unknown as ProgressionRule];

/** What a new practice follows. */
export const DEFAULT_RULE = RULES[0]!;

export function progressionRule(id: string): ProgressionRule | undefined {
  return RULES.find((rule) => rule.id === id);
}
