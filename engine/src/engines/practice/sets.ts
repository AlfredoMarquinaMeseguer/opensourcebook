/**
 * Which concepts go together in a question: the target alone, or with one or
 * two it is linked to. A question over three is about the one in the middle,
 * where both links meet, so every concept here is linked to the target. The
 * writer is given the set and its links, and writes for it.
 */
import type { PracticeConcept, PracticeLink } from "./contract";
import { linkType } from "./graph/link-types";
import type { AnswerEvent, Target, UnitState } from "./progression/rule";

export interface SetParams {
  /** Fewest and most concepts a question uses, by level. A level past the end reads the last. */
  setSizes: Array<[number, number]>;
  /** How many levels behind the target a partner may be. */
  partnerGap: number;
  /** Points a set gets, or loses: for links whose type suits the level, links not asked about yet, partners that also need practice, topics joined, and a set used lately. */
  linkFitBonus: number;
  newLinkBonus: number;
  partnerNeedBonus: number;
  crossGroupBonus: number;
  /** The level from which joining topics counts. */
  crossGroupFrom: number;
  recentSetPenalty: number;
  /** How many of the last questions count as lately. */
  recentSets: number;
}

export const SET_DEFAULTS: SetParams = {
  setSizes: [[1, 1], [1, 2], [1, 2], [2, 3], [2, 3]],
  partnerGap: 1,
  linkFitBonus: 1,
  newLinkBonus: 2,
  partnerNeedBonus: 1,
  crossGroupBonus: 1,
  crossGroupFrom: 4,
  recentSetPenalty: 3,
  recentSets: 10,
};

export interface ConceptSet {
  /** The target first. */
  concepts: string[];
  links: string[];
}

/** What a practice asks about now: its concepts that are on, in order, and the links that count between them. */
export interface Ground {
  concepts: readonly PracticeConcept[];
  links: readonly PracticeLink[];
}

/** The best set for a target. With no partner that fits it is the target alone, so a concept with no links still climbs. */
export function chooseSet(target: Target, ground: Ground, states: readonly UnitState[], answers: readonly AnswerEvent[], params: SetParams): ConceptSet {
  const alone: ConceptSet = { concepts: [target.concept], links: [] };
  const [fewest, most] = params.setSizes[Math.min(target.level, params.setSizes.length) - 1] ?? [1, 1];
  if (most < 2) return alone;
  const stateOf = new Map(states.filter((state) => state.track === target.track).map((state) => [state.concept, state]));
  const own = stateOf.get(target.concept);
  const concepts = new Map(ground.concepts.map((concept) => [concept.id, concept]));
  const touching = ground.links.filter((link) => link.from === target.concept || link.to === target.concept);
  const partners = [...new Set(touching.map((link) => (link.from === target.concept ? link.to : link.from)))].filter((id) => {
    const state = stateOf.get(id);
    return state !== undefined && concepts.get(id)?.tracks.includes(target.track) === true && state.level >= (own?.level ?? target.level) - params.partnerGap;
  });

  const asked = new Set(answers.flatMap((answer) => answer.links));
  const lately = new Set(answers.slice(-params.recentSets).map((answer) => keyOf(answer.concepts)));
  const before = (id: string) => touching.some((link) => link.from === id && linkType(link.type)?.firstBefore);
  const scored = (others: string[]) => {
    const inside = new Set([target.concept, ...others]);
    const links = ground.links.filter((link) => inside.has(link.from) && inside.has(link.to));
    // Averaged, so that three concepts are not better than two only for having more links.
    const each = (points: (link: PracticeLink) => number) => links.reduce((sum, link) => sum + points(link), 0) / Math.max(1, links.length);
    const needs = others.filter((id) => ["climbing", "due"].includes(stateOf.get(id)!.standing)).length / Math.max(1, others.length);
    const joins = target.level >= params.crossGroupFrom && others.some((id) => concepts.get(id)!.group !== concepts.get(target.concept)?.group);
    const score =
      each((link) => (linkType(link.type)?.levels.includes(target.level) ? params.linkFitBonus : 0) + (asked.has(link.id) ? 0 : params.newLinkBonus)) +
      needs * params.partnerNeedBonus +
      (joins ? params.crossGroupBonus : 0) -
      (lately.has(keyOf([...inside])) ? params.recentSetPenalty : 0);
    return { set: { concepts: [target.concept, ...others], links: links.map((link) => link.id) }, score, first: others.filter(before).length };
  };
  const pairs = most < 3 ? [] : partners.flatMap((a, index) => partners.slice(index + 1).map((b) => [a, b]));
  const sets = [...partners.map((id) => [id]), ...pairs].map(scored);
  // Too few is used only when nothing larger fits.
  if (fewest < 2 || sets.length === 0) sets.push(scored([]));
  // On a tie, with what comes before the target, then the smaller, then in the sources' order.
  return sets.sort((a, b) => b.score - a.score || b.first - a.first || a.set.concepts.length - b.set.concepts.length)[0]!.set;
}

/** One key for the same concepts in any order. */
export function keyOf(concepts: readonly string[]): string {
  return [...concepts].sort().join(" ");
}
