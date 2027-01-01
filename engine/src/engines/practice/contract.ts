/**
 * The practice payload (engine/docs/practice.md is the contract): the
 * inventory of what the sources teach, as concepts and the links between
 * them. Every concept and every link rests on passages, quoted word for
 * word. It is fixed once it is made; the person can turn a concept off and
 * on, say it in better words, and reject a link and take that back.
 */
import type { CiteSupport } from "../../chat/cite-support";
import { MAX_CITE_SPOT } from "../../sources/passages";
import type { Citation, SourceLocator } from "../../studio/types";

export const PRACTICE_SCHEMA_VERSION = 1;

/** The most an inventory holds. Past one of these the writer is told; nothing is dropped. How many there are comes from the sources. */
export const PRACTICE_LIMITS = {
  title: 200,
  about: 400,
  concepts: 250,
  links: 500,
  name: 80,
  detail: 400,
  group: 60,
  reason: 400,
  cites: 4,
  quote: MAX_CITE_SPOT,
} as const;

/**
 * The share of links of the fallback type above which an inventory says too
 * little about how its concepts connect. The writer is told; it refuses nothing.
 */
export const MAX_RELATED_SHARE = 0.25;

/** What its questions may hold beyond a quiz's: three concepts and the links between them need more passages than one idea does. */
export const PRACTICE_QUESTION_LIMITS = { cites: 5, reason: 300 } as const;

/** How many questions one turn of the person's agent writes. */
export const BATCH_QUESTIONS = 12;

/** How many batches are written in one visit before the person is asked whether to go on, when they set no other number; 0 is no limit. */
export const VISIT_BATCHES = { default: 3, max: 20 } as const;

/** Theory is asked of every concept; exercises only of one the sources teach a method for. */
export type PracticeTrack = "theory" | "exercises";

export interface PracticeCite {
  sourceId: string;
  chunkId?: string;
  locator?: SourceLocator;
  quote: string;
  /** Whether the passage supports what it is cited for, in the person's agent's judgement, when they turned on checking cites. */
  support?: CiteSupport;
}

export interface PracticeConcept {
  id: string;
  name: string;
  /** What it is, in a sentence. */
  detail: string;
  /** The topic it belongs to. */
  group: string;
  tracks: PracticeTrack[];
  cites: PracticeCite[];
  /** The passages that teach the method; there exactly when `tracks` has exercises. */
  method?: PracticeCite[];
  /** False once the person turned it off. */
  active: boolean;
  /** Its place in the order the sources teach it, from 1. */
  position: number;
  /** What the maker wrote, there exactly while the person's words differ, so they can go back to it. */
  made?: {
    name: string;
    detail: string;
    group: string;
    /** What was judged of `cites` then `method` against the maker's `detail`, while the person's differs. */
    support?: Array<CiteSupport | null>;
  };
}

export interface PracticeLink {
  id: string;
  from: string;
  to: string;
  /** A type in `linkTypes`. */
  type: string;
  /** Why the two are connected, in a sentence, from the sources. */
  reason: string;
  cites: PracticeCite[];
  /** False once the person rejected it. It also counts as off while a concept at either end is. */
  active: boolean;
}

/** How a type of link in this inventory reads, kept with it so a client needs no list of its own. */
export interface PracticeLinkType {
  id: string;
  label: string;
  directed: boolean;
}

export interface PracticePayload {
  schemaVersion: number;
  title: string;
  about: string;
  /** In the order the sources teach them. */
  concepts: PracticeConcept[];
  links: PracticeLink[];
  /** The types its links use. */
  linkTypes: PracticeLinkType[];
  /** When the person last turned something off or on. */
  editedAt?: string;
}

/** The citations as an output keeps them, each anchored at its concept or link. */
export function practiceCitations(inventory: Pick<PracticePayload, "concepts" | "links">): Citation[] {
  const at = (cites: readonly PracticeCite[], anchor: string): Citation[] =>
    cites.map((cite) => ({ sourceId: cite.sourceId, ...(cite.chunkId ? { chunkId: cite.chunkId } : {}), ...(cite.locator ? { locator: cite.locator } : {}), quote: cite.quote, anchor }));
  return [
    ...inventory.concepts.flatMap((concept, index) => [...at(concept.cites, `concepts[${index}]`), ...at(concept.method ?? [], `concepts[${index}].method`)]),
    ...inventory.links.flatMap((link, index) => at(link.cites, `links[${index}]`)),
  ];
}
