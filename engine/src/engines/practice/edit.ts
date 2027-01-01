/**
 * A practice changed by hand (engine/docs/practice.md, "Changing it by
 * hand"): a concept turned off or on, its name, sentence or topic said
 * better, or the maker's words put back; a link rejected or taken back. The
 * person sends only what they changed, by id; everything else stays as it is
 * kept. Links and the log hold on to a concept's id, so its words can change
 * under them. Nothing they send adds a concept, a link or a cite.
 */
import { normalizeText } from "../../sources/passages";
import type { EditResult } from "../../studio/types";
import { PRACTICE_LIMITS, practiceCitations, type PracticeCite, type PracticeConcept, type PracticePayload } from "./contract";

const WORDS = ["name", "detail", "group"] as const;
type Words = Partial<Record<(typeof WORDS)[number], string>>;
/** What each is called to the person. */
const CALLED = { name: "name", detail: "description", group: "topic" } as const;

export function editPractice(current: PracticePayload, edited: unknown, now: string): EditResult<PracticePayload> {
  if (!isRecord(edited) || (edited.concepts === undefined && edited.links === undefined)) return { ok: false, problems: ["Send the concepts or links to change."] };
  const problems: string[] = [];
  const concepts = changed(current.concepts, edited.concepts, problems);
  const links = switched(current.links, edited.links, problems);
  if (problems.length > 0) return { ok: false, problems };
  const payload: PracticePayload = { ...current, concepts, links, editedAt: now };
  return { ok: true, payload, citations: practiceCitations(payload), title: current.title };
}

function changed(kept: PracticeConcept[], raw: unknown, problems: string[]): PracticeConcept[] {
  const changes = entriesOf(kept, raw, "concept", problems);
  const renamed = new Set<string>();
  const next = kept.map((concept) => {
    const change = changes.get(concept.id);
    if (!change) return concept;
    if (change.active === undefined && change.putBack !== true && WORDS.every((key) => change[key] === undefined)) problems.push(`Say what to change on the concept "${concept.id}".`);
    if (change.active !== undefined && typeof change.active !== "boolean") problems.push(`Say whether the concept "${concept.id}" is on with true or false.`);
    const words = change.putBack === true ? (concept.made ?? {}) : typed(change, kept, problems);
    const result = reworded(typeof change.active === "boolean" ? { ...concept, active: change.active } : concept, words);
    if (result.name !== concept.name) renamed.add(concept.id);
    return result;
  });
  for (const concept of next.filter((entry) => renamed.has(entry.id))) {
    if (next.some((other) => other.id !== concept.id && normalizeText(other.name) === normalizeText(concept.name))) problems.push(`There is already a concept named "${concept.name}".`);
  }
  return next;
}

/** The words a person typed for a concept, each on one line, there and short enough; a topic that exists keeps its spelling. */
function typed(change: Record<string, unknown>, kept: readonly PracticeConcept[], problems: string[]): Words {
  const words: Words = {};
  for (const key of WORDS) {
    const value = change[key];
    if (value === undefined) continue;
    const said = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
    if (!said) problems.push(`Write the ${CALLED[key]}.`);
    else if (said.length > PRACTICE_LIMITS[key]) problems.push(`The ${CALLED[key]} has ${said.length} characters; it holds ${PRACTICE_LIMITS[key]}.`);
    else words[key] = key === "group" ? (kept.find((concept) => normalizeText(concept.group) === normalizeText(said))?.group ?? said) : said;
  }
  return words;
}

/**
 * A concept with new words. What the maker wrote is kept in `made` while it
 * differs, with what was judged of its cites: a verdict on one sentence says
 * nothing of another, so it goes while the sentence is the person's own.
 */
function reworded(concept: PracticeConcept, words: Words): PracticeConcept {
  const { made, ...rest } = concept;
  const original = made ?? { name: concept.name, detail: concept.detail, group: concept.group };
  const next = { ...rest, name: words.name ?? concept.name, detail: words.detail ?? concept.detail, group: words.group ?? concept.group };
  const cites = [...concept.cites, ...(concept.method ?? [])];
  const verdicts = made?.support ?? cites.map((cite) => cite.support ?? null);
  const theirs = next.detail !== original.detail;
  const judged = (list: readonly PracticeCite[], from: number): PracticeCite[] =>
    list.map(({ support: _support, ...cite }, index) => {
      const verdict = theirs ? undefined : verdicts[from + index];
      return verdict ? { ...cite, support: verdict } : cite;
    });
  next.cites = judged(concept.cites, 0);
  if (concept.method) next.method = judged(concept.method, concept.cites.length);
  if (WORDS.every((key) => next[key] === original[key])) return next;
  return { ...next, made: { name: original.name, detail: original.detail, group: original.group, ...(theirs && verdicts.some(Boolean) ? { support: verdicts } : {}) } };
}

function switched<Item extends { id: string; active: boolean }>(kept: Item[], raw: unknown, problems: string[]): Item[] {
  const changes = entriesOf(kept, raw, "link", problems);
  for (const change of changes.values()) if (typeof change.active !== "boolean") problems.push("Each link needs its id and whether it is on.");
  return kept.map((item) => {
    const active = changes.get(item.id)?.active;
    return typeof active === "boolean" ? { ...item, active } : item;
  });
}

/** What was sent, by the id it is for. */
function entriesOf(kept: readonly { id: string }[], raw: unknown, word: string, problems: string[]): Map<string, Record<string, unknown>> {
  const changes = new Map<string, Record<string, unknown>>();
  if (raw === undefined) return changes;
  if (!Array.isArray(raw)) {
    problems.push(`Send the ${word}s as a list.`);
    return changes;
  }
  for (const entry of raw) {
    if (!isRecord(entry) || typeof entry.id !== "string") problems.push(`Each ${word} needs its id.`);
    else if (!kept.some((item) => item.id === entry.id)) problems.push(`There is no ${word} "${entry.id}" here.`);
    else changes.set(entry.id, entry);
  }
  return changes;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
