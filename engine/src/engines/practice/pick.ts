/**
 * What is asked next, and what should be written for after that. Both read
 * the same log through the practice's rule, and both are pure: the caller
 * keeps what was picked, so every client shows the same question.
 */
import { linkIsOn } from "./graph/graph";
import type { PracticePayload, PracticeTrack } from "./contract";
import type { AnswerEvent, PracticeEvent, ProgressionRule, Target, UnitState } from "./progression/rule";
import { chooseSet, keyOf, SET_DEFAULTS, type ConceptSet, type Ground, type SetParams } from "./sets";
import { ASKED_TRACKS } from "./tracks";

export interface PickParams extends SetParams {
  /** The share of the concepts asked about before one comes back. */
  coolShare: number;
  /** How many times longer a concept that keeps being missed stays away. */
  coolFailFactor: number;
}

export const PICK_DEFAULTS: PickParams = { ...SET_DEFAULTS, coolShare: 0.3, coolFailFactor: 2 };

/** What picking needs to know of a written question nobody has answered. */
export interface BankQuestion {
  id: string;
  track: PracticeTrack;
  level: number;
  target: string;
  concepts: readonly string[];
  links: readonly string[];
  kind: string;
}

/** A practice as picking reads it. */
export interface Course {
  ground: Ground;
  rule: ProgressionRule;
  ruleParams: Record<string, unknown>;
  pickParams: PickParams;
  /** Every concept is learned and the person kept going: those are asked too. */
  keptGoing?: boolean;
}

export type WrittenFor = Target & ConceptSet;

/** The concepts that are on and the links that count. */
export function groundOf(practice: Pick<PracticePayload, "concepts" | "links">): Ground {
  return { concepts: practice.concepts.filter((concept) => concept.active), links: practice.links.filter((link) => linkIsOn(link, practice.concepts)) };
}

/** Where every concept that is on stands, on each track it is asked on, in the sources' order. */
export function standings(course: Course, events: readonly PracticeEvent[], now: number): UnitState[] {
  const touching = new Map<string, PracticeEvent[]>(course.ground.concepts.map((concept) => [concept.id, []]));
  for (const event of events) {
    if (event.kind === "continue") for (const list of touching.values()) list.push(event);
    else for (const concept of new Set(event.concepts)) touching.get(concept)?.push(event);
  }
  return ASKED_TRACKS.flatMap(({ id: track }) =>
    course.ground.concepts.filter((concept) => concept.tracks.includes(track)).map((concept) => course.rule.replay({ concept: concept.id, track }, touching.get(concept.id)!, course.ruleParams, now)),
  );
}

/**
 * What the rule wants, with the concepts asked about a moment ago at the end,
 * the one that has waited longest first: put off, never ruled out, so there
 * is always something to ask while anything is wanted. Once the person kept
 * going after the end, the learned ones, the one asked longest ago first.
 */
export function wanted(course: Course, states: readonly UnitState[], answers: readonly AnswerEvent[]): Target[] {
  const { coolShare, coolFailFactor } = course.pickParams;
  const rest = Math.min(course.ground.concepts.length - 1, Math.ceil(coolShare * course.ground.concepts.length));
  const since = new Map<string, number>();
  answers.forEach((answer, index) => since.set(answer.target, answers.length - 1 - index));
  const failing = new Set(states.filter((state) => state.failing).map((state) => `${state.track} ${state.concept}`));
  const cooling = (target: Target) => (since.get(target.concept) ?? Infinity) < rest * (failing.has(`${target.track} ${target.concept}`) ? coolFailFactor : 1);
  const targets = course.rule.wants(states);
  if (targets.length === 0 && course.keptGoing) {
    const lastAsked = new Map(answers.map((answer, index) => [answer.target, index]));
    const last = (state: UnitState) => lastAsked.get(state.concept) ?? -1;
    return states.filter((state) => state.standing === "learned").sort((a, b) => last(a) - last(b)).map(({ concept, track, asks }) => ({ concept, track, level: asks }));
  }
  return [...targets.filter((target) => !cooling(target)), ...targets.filter(cooling).sort((a, b) => since.get(b.concept)! - since.get(a.concept)!)];
}

export interface Picked {
  question?: BankQuestion;
  /** The first thing wanted has a question written for it; false asks for more to be written. */
  exact: boolean;
}

/**
 * The next question from those written. When none was written for what is
 * wanted first, the nearest stands in: the same concept with others, then a
 * level lower, then a linked concept at that level; then the next thing wanted.
 */
export function pick(course: Course, bank: readonly BankQuestion[], states: readonly UnitState[], events: readonly PracticeEvent[]): Picked {
  const answers = answersOf(events);
  const targets = wanted(course, states, answers);
  const used = new Map(answers.map((answer, index) => [answer.questionKind, index]));
  const lastUsed = (kind: string) => used.get(kind) ?? -1;
  const ofLeastUsedKind = (questions: BankQuestion[]) => questions.sort((a, b) => lastUsed(a.kind) - lastUsed(b.kind))[0];
  for (const [index, target] of targets.entries()) {
    const set = chooseSet(target, course.ground, states, answers, course.pickParams);
    const exact = ofLeastUsedKind(bank.filter((question) => isFor(question, { ...target, ...set })));
    if (exact) return { question: exact, exact: index === 0 };
    const onTrack = bank.filter((question) => question.track === target.track);
    const own = onTrack.filter((question) => question.target === target.concept);
    const beside = new Set(course.ground.links.flatMap((link) => (link.from === target.concept ? [link.to] : link.to === target.concept ? [link.from] : [])));
    const nearest =
      ofLeastUsedKind(own.filter((question) => question.level === target.level)) ??
      ofLeastUsedKind(own.filter((question) => question.level === target.level - 1)) ??
      ofLeastUsedKind(onTrack.filter((question) => beside.has(question.target) && question.level === target.level && targets.some((other) => other.concept === question.target)));
    if (nearest) return { question: nearest, exact: false };
  }
  return { exact: targets.length === 0 };
}

/**
 * What the person will meet if they get each one right, with the question
 * written for it when there is one. When that runs out for the day it goes on
 * into the next sitting, and ends there.
 */
function* meets(course: Course, bank: readonly BankQuestion[], events: readonly PracticeEvent[], now: number): Generator<{ target: WrittenFor; question?: BankQuestion }> {
  const log = [...events];
  const left = [...bank];
  let waited = false;
  for (;;) {
    const states = standings(course, log, now);
    const answers = answersOf(log);
    const first = wanted(course, states, answers)[0];
    if (!first) {
      if (waited) return;
      waited = true;
      log.push({ kind: "continue", at: now });
      continue;
    }
    const target = { ...first, ...chooseSet(first, course.ground, states, answers, course.pickParams) };
    const written = left.findIndex((question) => isFor(question, target));
    const question = written >= 0 ? left.splice(written, 1)[0] : undefined;
    yield { target, ...(question ? { question } : {}) };
    log.push({ kind: "answer", at: now, track: target.track, level: target.level, target: target.concept, concepts: target.concepts, links: target.links, questionKind: question?.kind ?? "", outcome: "right", paired: false });
  }
}

/**
 * What to write next: what the person will meet, less what is written
 * already, so the next day, or going on without waiting, starts with
 * questions ready.
 */
export function ahead(course: Course, bank: readonly BankQuestion[], events: readonly PracticeEvent[], now: number, size: number): WrittenFor[] {
  const out: WrittenFor[] = [];
  if (size <= 0) return out;
  for (const { target, question } of meets(course, bank, events, now)) {
    if (!question) out.push(target);
    if (out.length >= size) break;
  }
  return out;
}

/** How many questions the person will meet before one that is not written; Infinity when all of them are. */
export function writtenAhead(course: Course, bank: readonly BankQuestion[], events: readonly PracticeEvent[], now: number): number {
  let count = 0;
  for (const { question } of meets(course, bank, events, now)) {
    if (!question) return count;
    count += 1;
  }
  return Infinity;
}

function isFor(question: BankQuestion, wantedFor: WrittenFor): boolean {
  return question.track === wantedFor.track && question.target === wantedFor.concept && question.level === wantedFor.level && keyOf(question.concepts) === keyOf(wantedFor.concepts);
}

export function answersOf(events: readonly PracticeEvent[]): AnswerEvent[] {
  return events.filter((event): event is AnswerEvent => event.kind === "answer");
}
