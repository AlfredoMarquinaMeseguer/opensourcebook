/**
 * A practice's settings: who makes it, and the numbers of how it works,
 * which the person can change once it is made too. What it holds comes from
 * the sources. Each number is a field under a heading (`group`), so a client
 * shows a new one with no change of its own.
 */
import type { SettingField, SettingsResult, ValidationIssue } from "../../studio/types";
import { AGENT_SETTING_KEYS, readAgentFields } from "../agent-fields";
import { parseMakerSetting } from "../makers";
import { BATCH_QUESTIONS, VISIT_BATCHES } from "./contract";

export interface PracticeSettings {
  /** Batches written in one visit before the person is asked whether to go on; 0 is no limit. */
  batchesPerVisit: number;
  /** The maker's id, or "auto" (absent) for the one Open Sourcebook picks (engines/makers.ts). */
  maker?: string;
  /** Who makes it when the person's agent does: "auto" (the default from Settings) or a pick id (engines/agent-fields.ts). */
  agent?: string;
  /** How hard that agent thinks: "auto" or an effort id. */
  effort?: string;
}

export const PRACTICE_DEFAULTS: PracticeSettings = { batchesPerVisit: VISIT_BATCHES.default };

/** What the person sets before it is made, and can change once it is. */
export const PRACTICE_FIELDS: readonly SettingField[] = [
  {
    key: "batchesPerVisit",
    label: "Rounds of questions per visit",
    group: "Study pace",
    help: `A round is up to ${BATCH_QUESTIONS} questions your agent writes, which uses your plan. After this many it stops and asks whether to keep going.`,
    kind: "number",
    min: 0,
    max: VISIT_BATCHES.max,
    step: 1,
    specialValues: [{ value: 0, means: "none", label: "No limit", description: "Your agent keeps writing questions for as long as you answer." }],
  },
];

/** Settings as they are kept, or the defaults when they cannot be read. */
export function practiceSettingsOf(raw: unknown): PracticeSettings {
  const parsed = parsePracticeSettings(raw);
  return parsed.ok ? parsed.settings : { ...PRACTICE_DEFAULTS };
}

/** A made practice's settings with what the person changed: only the fields above, never who made it. */
export function changePracticeSettings(kept: unknown, changes: Record<string, unknown>): SettingsResult<PracticeSettings> {
  const other = Object.keys(changes).filter((key) => !PRACTICE_FIELDS.some((field) => field.key === key));
  if (other.length > 0) return { ok: false, issues: other.map((key) => issue(`$.${key}`, "unknown_key", `"${key}" is not a setting of a made practice`)) };
  return parsePracticeSettings({ ...practiceSettingsOf(kept), ...changes });
}

export function parsePracticeSettings(raw: unknown): SettingsResult<PracticeSettings> {
  const settings: PracticeSettings = { ...PRACTICE_DEFAULTS };
  if (raw === undefined || raw === null) return { ok: true, settings };
  if (typeof raw !== "object" || Array.isArray(raw)) return { ok: false, issues: [issue("$", "type", "Settings must be an object")] };
  const record = raw as Record<string, unknown>;
  const issues: ValidationIssue[] = [];
  for (const key of Object.keys(record)) if (!(key in PRACTICE_DEFAULTS) && key !== "maker" && !AGENT_SETTING_KEYS.includes(key)) issues.push(issue(`$.${key}`, "unknown_key", `Unknown setting "${key}"`));
  const batches = record.batchesPerVisit;
  if (typeof batches === "number" && Number.isInteger(batches) && batches >= 0 && batches <= VISIT_BATCHES.max) settings.batchesPerVisit = batches;
  else if (batches !== undefined) issues.push(issue("$.batchesPerVisit", "range", `Rounds of questions per visit is a whole number from 1 to ${VISIT_BATCHES.max}, or 0 for no limit`));
  const maker = parseMakerSetting(record.maker);
  if (!maker.ok) issues.push(issue("$.maker", "format", maker.message));
  else if (maker.maker) settings.maker = maker.maker;
  Object.assign(settings, readAgentFields(record, issues));
  return issues.length > 0 ? { ok: false, issues } : { ok: true, settings };
}

function issue(path: string, code: string, message: string): ValidationIssue {
  return { path, code, message, severity: "error" };
}
