/** A practice's settings: only who makes it. What it holds comes from the sources. */
import type { SettingsResult, ValidationIssue } from "../../studio/types";
import { AGENT_SETTING_KEYS, readAgentFields } from "../agent-fields";
import { parseMakerSetting } from "../makers";

export interface PracticeSettings {
  /** The maker's id, or "auto" (absent) for the one Open Sourcebook picks (engines/makers.ts). */
  maker?: string;
  /** Who makes it when the person's agent does: "auto" (the default from Settings) or a pick id (engines/agent-fields.ts). */
  agent?: string;
  /** How hard that agent thinks: "auto" or an effort id. */
  effort?: string;
}

export function parsePracticeSettings(raw: unknown): SettingsResult<PracticeSettings> {
  const settings: PracticeSettings = {};
  if (raw === undefined || raw === null) return { ok: true, settings };
  if (typeof raw !== "object" || Array.isArray(raw)) return { ok: false, issues: [issue("$", "type", "Settings must be an object")] };
  const record = raw as Record<string, unknown>;
  const issues: ValidationIssue[] = [];
  for (const key of Object.keys(record)) if (key !== "maker" && !AGENT_SETTING_KEYS.includes(key)) issues.push(issue(`$.${key}`, "unknown_key", `Unknown setting "${key}"`));
  const maker = parseMakerSetting(record.maker);
  if (!maker.ok) issues.push(issue("$.maker", "format", maker.message));
  else if (maker.maker) settings.maker = maker.maker;
  Object.assign(settings, readAgentFields(record, issues));
  return issues.length > 0 ? { ok: false, issues } : { ok: true, settings };
}

function issue(path: string, code: string, message: string): ValidationIssue {
  return { path, code, message, severity: "error" };
}
