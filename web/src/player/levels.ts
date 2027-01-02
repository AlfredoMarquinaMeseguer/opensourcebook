import type { CSSProperties } from "react";
import type { Practising } from "../api/types";
import { t } from "../strings";

type Levels = Practising["levels"];
export type Stand = Practising["standings"][number];

const LEVEL_NAMES: Record<string, () => string> = {
  Remember: () => t("practise.remember"),
  Understand: () => t("practise.understand"),
  Apply: () => t("practise.apply"),
  Analyze: () => t("practise.analyze"),
  Evaluate: () => t("practise.evaluate"),
};

/** A level's name, in this language for the names it knows. */
export function levelName(levels: Levels, id: number): string {
  const name = levels.find((level) => level.id === id)?.name ?? "";
  return LEVEL_NAMES[name]?.() ?? name;
}

/** "Level 2: Understand". */
export function levelWords(levels: Levels, id: number): string {
  return t("practise.level", { n: id, name: levelName(levels, id) });
}

/** Where a concept stands past climbing, in a word or two; nothing while it climbs. */
export function standingWords(stand: Stand): string | undefined {
  return stand.standing === "learned" ? t("practise.isLearned") : stand.standing === "due" ? t("practise.isDue") : stand.standing === "reached" ? t("practise.isWaiting") : undefined;
}

/** The theme's colours for a level, from the slot the engine names, for CSS to use. */
export function levelTint(levels: Levels, id: number): CSSProperties {
  const slot = levels.find((level) => level.id === id)?.colorSlot ?? 8;
  return { "--lv-bg": `var(--fmt-${slot}-bg)`, "--lv-fg": `var(--fmt-${slot}-fg)` } as CSSProperties;
}

/** Whole percentages of counts that add up to 100: what rounding down leaves goes to the largest remainders. */
export function shares(counts: readonly number[]): number[] {
  const total = counts.reduce((sum, n) => sum + n, 0);
  if (total === 0) return counts.map(() => 0);
  const exact = counts.map((n) => (n * 100) / total);
  const out = exact.map(Math.floor);
  const byRest = exact.map((value, index) => ({ index, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest);
  for (const { index } of byRest.slice(0, 100 - out.reduce((sum, n) => sum + n, 0))) out[index]! += 1;
  return out;
}
