/**
 * A practice changed by hand (engine/docs/practice.md, "Changing it by
 * hand"): a concept turned off or on, a link rejected or taken back. The
 * person sends the ones they changed, `{ concepts: [{ id, active }], links:
 * [{ id, active }] }`; everything else stays as it is kept. Nothing they
 * send adds a concept, a link, a word or a cite.
 */
import type { EditResult } from "../../studio/types";
import { practiceCitations, type PracticePayload } from "./contract";

export function editPractice(current: PracticePayload, edited: unknown, now: string): EditResult<PracticePayload> {
  if (!isRecord(edited) || (edited.concepts === undefined && edited.links === undefined)) return { ok: false, problems: ["Send the concepts or links to turn off or on."] };
  const problems: string[] = [];
  const concepts = switched(current.concepts, edited.concepts, "concept", problems);
  const links = switched(current.links, edited.links, "link", problems);
  if (problems.length > 0) return { ok: false, problems };
  const payload: PracticePayload = { ...current, concepts, links, editedAt: now };
  return { ok: true, payload, citations: practiceCitations(payload), title: current.title };
}

function switched<Item extends { id: string; active: boolean }>(kept: Item[], raw: unknown, word: string, problems: string[]): Item[] {
  if (raw === undefined) return kept;
  if (!Array.isArray(raw)) {
    problems.push(`Send the ${word}s as a list.`);
    return kept;
  }
  const active = new Map<string, boolean>();
  for (const entry of raw) {
    if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.active !== "boolean") problems.push(`Each ${word} needs its id and whether it is on.`);
    else if (!kept.some((item) => item.id === entry.id)) problems.push(`There is no ${word} "${entry.id}" here.`);
    else active.set(entry.id, entry.active);
  }
  return kept.map((item) => (active.has(item.id) ? { ...item, active: active.get(item.id)! } : item));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
