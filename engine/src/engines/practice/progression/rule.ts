/**
 * How a person moves through a practice, as one rule behind one interface
 * (engine/docs/practice.md, "Progress"). A rule turns the log of what
 * happened into where each concept stands, and says what should be asked
 * next. It keeps nothing: where a concept stands is replayed from the log
 * every time, so a rule can be swapped, a concept turned off and on again,
 * and a new number tried, all on the same log. A new rule is one file here
 * and one line in registry.ts.
 */
import type { QuestionOutcome } from "../../quiz/schema";
import type { PracticeTrack } from "../contract";

/** A concept on one track: what has progress of its own. */
export interface Unit {
  concept: string;
  track: PracticeTrack;
}

/** One level of a rule, with the test a writer and a reader can both hold a question to. */
export interface PracticeLevel {
  id: number;
  name: string;
  /** The theme's colour slot it is drawn in, as a format names its own. Its number and name always go with it. */
  colorSlot: number;
  /** What a question at this level has in it. */
  contains: string;
  /** What shows it is not at this level. */
  unless: string;
}

/** A question answered, or skipped. */
export interface AnswerEvent {
  kind: "answer";
  at: number;
  track: PracticeTrack;
  /** The level it was written for. */
  level: number;
  /** The concept it was written for. */
  target: string;
  /** Every concept it uses, the target too. */
  concepts: readonly string[];
  links: readonly string[];
  questionKind: string;
  outcome: QuestionOutcome;
  /** Asked right after a question whose answer helps with this one. */
  paired: boolean;
}

/** The person chose not to wait for the next day. */
export interface SkipWaitEvent {
  kind: "continue";
  at: number;
}

export type PracticeEvent = AnswerEvent | SkipWaitEvent;

/**
 * `climbing`: on its way up. `reached`: right at the top, and waiting for its
 * next sitting. `due`: that wait is over. `learned`: right in every sitting.
 */
export type Standing = "climbing" | "reached" | "due" | "learned";

export interface UnitState extends Unit {
  level: number;
  standing: Standing;
  /** The level its next question should be at. */
  asks: number;
  /** Its next question is the one that can take it up a level. */
  test: boolean;
  /** It keeps being missed at the same level. */
  failing: boolean;
  /** When it is next due; there while `reached` or `due`. */
  dueAt?: number;
  /** When its last sitting was passed. */
  passedAt?: number;
  /** Once learned: a good day to check it again. Nothing waits for it. */
  checkAt?: number;
}

/** What the person should meet next: a concept on a track, at a level. */
export interface Target extends Unit {
  level: number;
}

/** A number a rule uses: where it starts, and what it does in a sentence. */
export type RuleParams<P> = { readonly [K in keyof P]: { default: P[K]; about: string } };

export interface ProgressionRule<P = Record<string, unknown>> {
  readonly id: string;
  /** In plain words, for whoever reads the list. */
  readonly about: string;
  readonly levels: readonly PracticeLevel[];
  readonly params: RuleParams<P>;
  /** Where a unit stands at `now`, from the events that touch it, oldest first. */
  replay(unit: Unit, events: readonly PracticeEvent[], params: P, now: number): UnitState;
  /** What to ask next, best first. What is waiting or learned is left out. */
  wants(states: readonly UnitState[]): Target[];
}

/** A rule's numbers as they start. */
export function defaultsOf<P>(params: RuleParams<P>): P {
  return Object.fromEntries(Object.entries(params).map(([key, field]) => [key, (field as { default: unknown }).default])) as P;
}
