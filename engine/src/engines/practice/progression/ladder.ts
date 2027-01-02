/**
 * The ladder: one level at a time, from low to high, and harder to go down
 * than up. Two right answers in a row earn a test question one level higher,
 * and only a right answer to that goes up. Every fifth question looks one
 * level below, and a concept goes down only when it is missed there again and
 * again: failing easier material is a gap, failing harder material is not.
 * At the top a concept is right in three sittings spread over days before it
 * counts as learned.
 *
 * The numbers are judgement unless they say otherwise, and a practice keeps
 * the ones it began with.
 */
import type { PracticeTrack } from "../contract";
import { FIVE_LEVELS } from "./levels";
import type { AnswerEvent, ProgressionRule, RuleParams, Target, Unit, UnitState } from "./rule";

export interface LadderParams {
  startLevel: Record<PracticeTrack, number>;
  climbRight: number;
  testQuestion: boolean;
  resetOnWrong: boolean;
  reviewBelowEvery: number;
  dropWrong: number;
  dropWindow: number;
  targetWeight: number;
  secondaryWeight: number;
  partialCredit: number;
  pairedWeight: number;
  choiceWeight: number;
  learnedSittings: number;
  learnedGapsDays: number[];
  learnedStays: boolean;
}

const PARAMS: RuleParams<LadderParams> = {
  startLevel: { default: { theory: 1, exercises: 2 }, about: "The level a concept starts at on each track, and the lowest it goes." },
  climbRight: { default: 2, about: "Right answers in a row, at its level or higher, that earn a test question." },
  testQuestion: { default: true, about: "Whether going up takes a right answer one level higher, or only the right answers in a row." },
  resetOnWrong: { default: true, about: "Whether a wrong answer starts the right answers in a row again." },
  reviewBelowEvery: { default: 5, about: "One question in this many on a concept is a level below its own." },
  dropWrong: { default: 3, about: "Wrong answers below its level that take a concept down one." },
  dropWindow: { default: 5, about: "How many of the last answers below its level are looked at for that." },
  targetWeight: { default: 1, about: "What an answer counts for the concept the question was written for." },
  secondaryWeight: { default: 0.5, about: "What it counts for any other concept in the question." },
  partialCredit: { default: 0.5, about: "How right a partly right answer counts as." },
  pairedWeight: { default: 0.5, about: "What an answer counts for when the question before it helped." },
  choiceWeight: { default: 1, about: "What an answer to a choice counts for, since a choice can be guessed." },
  learnedSittings: { default: 3, about: "Sittings a concept is right in, at the top, before it is learned. Spreading recall over sittings is well supported by studies." },
  learnedGapsDays: { default: [1, 3], about: "Days from one sitting to the next: the first two gaps of the flashcards." },
  learnedStays: { default: true, about: "Whether a learned concept stays learned whatever is answered after." },
};

const DAY = 24 * 60 * 60_000;
/** Misses in a row at one level after which a concept is set aside for longer. */
const FAILING_AFTER = 2;

interface Climb {
  level: number;
  /** Toward the test question. */
  right: number;
  /** How wrong each of the last answers below the level was, by weight. */
  below: number[];
  sittings: number;
  passedAt?: number;
  waitUntil?: number;
  /** Questions written for it that were answered. */
  asked: number;
  missed: { level: number; times: number };
}

export const ladder: ProgressionRule<LadderParams> = {
  id: "ladder",
  about: "One level at a time. Two right answers in a row bring a harder question, and getting that right moves the concept up. At the top it is asked again after a day and after three more, and then it is learned.",
  levels: FIVE_LEVELS,
  params: PARAMS,
  replay(unit, events, params, now) {
    const start = params.startLevel[unit.track];
    const top = FIVE_LEVELS.at(-1)!.id;
    const at: Climb = { level: start, right: 0, below: [], sittings: 0, asked: 0, missed: { level: 0, times: 0 } };
    for (const event of events) {
      if (event.kind === "continue") {
        if (at.waitUntil !== undefined && at.waitUntil > event.at) at.waitUntil = event.at;
      } else if (event.track === unit.track && event.outcome !== "skipped" && event.concepts.includes(unit.concept)) answered(at, event, unit, params, start, top);
    }
    return stateOf(unit, at, params, now, start, top);
  },
  wants(states) {
    const order = (state: UnitState) => (state.standing === "due" ? 0 : 1);
    return states
      .map((state, place) => ({ state, place }))
      .filter(({ state }) => state.standing === "due" || state.standing === "climbing")
      .sort((a, b) => order(a.state) - order(b.state) || (a.state.standing === "due" ? a.state.dueAt! - b.state.dueAt! : a.state.level - b.state.level || Number(b.state.test) - Number(a.state.test)) || a.place - b.place)
      .map(({ state }): Target => ({ concept: state.concept, track: state.track, level: state.asks }));
  },
};

function answered(at: Climb, event: AnswerEvent, unit: Unit, params: LadderParams, start: number, top: number): void {
  if (params.learnedStays && at.sittings >= params.learnedSittings) return;
  const isTarget = event.target === unit.concept;
  const weight = (isTarget ? params.targetWeight : params.secondaryWeight) * (event.paired ? params.pairedWeight : 1) * (event.questionKind === "choice" ? params.choiceWeight : 1);
  const credit = event.outcome === "right" ? 1 : event.outcome === "partial" ? params.partialCredit : 0;
  // Only this can take a concept up, or through a sitting.
  const full = credit === 1 && isTarget && !event.paired;
  if (isTarget) {
    at.asked += 1;
    at.missed = credit === 1 ? { level: event.level, times: 0 } : { level: event.level, times: at.missed.level === event.level ? at.missed.times + 1 : 1 };
  }

  if (event.level < at.level) {
    at.below = [...at.below, weight * (1 - credit)].slice(-params.dropWindow);
    if (at.level > start && at.below.reduce((sum, wrong) => sum + wrong, 0) >= params.dropWrong) move(at, at.level - 1);
    return;
  }
  if (at.level === top) {
    const open = at.sittings < params.learnedSittings && (at.waitUntil === undefined || event.at >= at.waitUntil);
    if (!full || !open) return;
    at.sittings += 1;
    at.passedAt = event.at;
    const gaps = params.learnedGapsDays;
    at.waitUntil = event.at + (gaps[Math.min(at.sittings, gaps.length) - 1] ?? 1) * DAY;
    return;
  }
  const isTest = params.testQuestion && isTarget && at.right >= params.climbRight && event.level > at.level;
  if (isTest) {
    if (full) move(at, at.level + 1);
    else if (credit < 1) at.right = 0;
    return;
  }
  if (credit === 0) at.right = isTarget && params.resetOnWrong ? 0 : Math.max(0, at.right - weight);
  else at.right += weight * credit;
  if (!params.testQuestion && at.right >= params.climbRight) move(at, at.level + 1);
}

/** Up or down a level: what was counted on the old one starts again. */
function move(at: Climb, level: number): void {
  at.level = level;
  at.right = 0;
  at.below = [];
  at.sittings = 0;
  delete at.passedAt;
  delete at.waitUntil;
}

function stateOf(unit: Unit, at: Climb, params: LadderParams, now: number, start: number, top: number): UnitState {
  const standing = at.sittings === 0 ? "climbing" : at.sittings >= params.learnedSittings ? "learned" : now >= at.waitUntil! ? "due" : "reached";
  const looksBelow = standing !== "learned" && at.level > start && (at.asked + 1) % params.reviewBelowEvery === 0;
  const test = !looksBelow && params.testQuestion && at.level < top && at.right >= params.climbRight;
  return {
    ...unit,
    level: at.level,
    standing,
    asks: looksBelow ? at.level - 1 : test ? at.level + 1 : at.level,
    test,
    failing: at.missed.times >= FAILING_AFTER,
    ...(standing === "reached" || standing === "due" ? { dueAt: at.waitUntil! } : {}),
    ...(at.passedAt !== undefined ? { passedAt: at.passedAt } : {}),
    ...(standing === "learned" ? { checkAt: at.waitUntil! } : {}),
  };
}

