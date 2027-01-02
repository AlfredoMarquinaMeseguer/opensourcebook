/**
 * How a person moves through a practice (engines/practice): the ladder
 * replayed from a log, sittings spread over days and going on without
 * waiting, which concepts go together, and which question is next.
 */
import { describe, expect, it } from "vitest";
import type { PracticeConcept, PracticeLink } from "../src/engines/practice/contract";
import { ahead, groundOf, pick, PICK_DEFAULTS, standings, wanted, writtenAhead, type BankQuestion, type Course } from "../src/engines/practice/pick";
import { ladder, type LadderParams } from "../src/engines/practice/progression/ladder";
import { DEFAULT_RULE, progressionRule } from "../src/engines/practice/progression/registry";
import { defaultsOf, type AnswerEvent, type PracticeEvent, type UnitState } from "../src/engines/practice/progression/rule";
import { chooseSet, SET_DEFAULTS, type Ground } from "../src/engines/practice/sets";

const DAY = 86_400_000;
const params = defaultsOf(ladder.params);
const unit = { concept: "a", track: "theory" } as const;

let clock = 0;
function answer(level: number, outcome: AnswerEvent["outcome"] = "right", more: Partial<AnswerEvent> = {}): AnswerEvent {
  clock += 1000;
  return { kind: "answer", at: clock, track: "theory", level, target: "a", concepts: [more.target ?? "a"], links: [], questionKind: "choice", outcome, paired: false, ...more };
}
const replay = (events: PracticeEvent[], now = clock, p: LadderParams = params) => ladder.replay(unit, events, p, now);
const times = (n: number, make: () => AnswerEvent) => Array.from({ length: n }, make);
/** Right at every level up to `level`, with each test question. */
const climbTo = (level: number) => Array.from({ length: level - 1 }, (_, index) => [answer(index + 1), answer(index + 1), answer(index + 2)]).flat();

describe("the ladder", () => {
  it("says what each of its numbers does, and is what a new practice follows", () => {
    expect(DEFAULT_RULE.id).toBe("ladder");
    expect(progressionRule("nothing")).toBeUndefined();
    for (const [key, field] of Object.entries(ladder.params)) expect(field.about, key).toMatch(/\.$/);
    expect(ladder.levels.map((level) => level.id)).toEqual([1, 2, 3, 4, 5]);
  });

  it("starts at the track's first level", () => {
    expect(replay([])).toMatchObject({ level: 1, asks: 1, standing: "climbing", test: false });
    expect(ladder.replay({ concept: "a", track: "exercises" }, [], params, 0)).toMatchObject({ level: 2 });
  });

  it("goes up by a test question one level higher, earned by two right in a row", () => {
    expect(replay([answer(1)])).toMatchObject({ level: 1, test: false });
    expect(replay([answer(1), answer(1)])).toMatchObject({ level: 1, test: true, asks: 2 });
    expect(replay([answer(1), answer(1), answer(2)])).toMatchObject({ level: 2, test: false, asks: 2 });
    // A third right one at its own level does not.
    expect(replay(times(3, () => answer(1)))).toMatchObject({ level: 1, test: true });
  });

  it("stays, and earns the test again, when the test is missed or only partly right", () => {
    for (const outcome of ["wrong", "partial"] as const) expect(replay([answer(1), answer(1), answer(2, outcome)])).toMatchObject({ level: 1, test: false, asks: 1 });
    expect(replay([answer(1), answer(1), answer(2, "wrong"), answer(1), answer(1)])).toMatchObject({ asks: 2 });
  });

  it("starts the count again on a wrong answer, and never goes down for one at its own level", () => {
    expect(replay([answer(1), answer(1, "wrong"), answer(1)])).toMatchObject({ test: false });
    expect(replay([...climbTo(3), ...times(6, () => answer(3, "wrong"))])).toMatchObject({ level: 3, failing: true });
  });

  it("counts an answer for less when the concept was not the target, the answer was partial, or the question before it helped", () => {
    const beside = { target: "b", concepts: ["b", "a"] };
    expect(replay(times(3, () => answer(1, "right", beside)))).toMatchObject({ test: false });
    expect(replay(times(4, () => answer(1, "right", beside)))).toMatchObject({ test: true });
    expect(replay([answer(1), answer(1, "partial")])).toMatchObject({ test: false });
    expect(replay([answer(1), answer(1, "right", { paired: true })])).toMatchObject({ test: false });
    // A wrong one takes off what it weighs, and does not start the count again.
    expect(replay([answer(1), answer(1, "wrong", beside), answer(1), answer(1, "right", beside)])).toMatchObject({ test: true });
    // Neither passes a test question.
    expect(replay([answer(1), answer(1), answer(2, "right", beside)])).toMatchObject({ level: 1, test: true });
    expect(replay([answer(1), answer(1), answer(2, "right", { paired: true })])).toMatchObject({ level: 1, test: true });
  });

  it("leaves a learned concept learned whatever is answered after, and asks it at the top", () => {
    clock = 0;
    const log: PracticeEvent[] = [...climbTo(5), answer(5)];
    for (let sitting = 0; sitting < 2; sitting += 1) log.push({ kind: "continue", at: (clock += 1000) }, answer(5));
    const learned = replay(log);
    expect(learned).toMatchObject({ standing: "learned", level: 5, asks: 5 });
    expect(learned.checkAt).toBe(learned.passedAt! + 3 * DAY);
    const missed = [...log, ...times(9, () => answer(4, "wrong")), ...times(9, () => answer(5, "wrong"))];
    expect(replay(missed)).toEqual(learned);
    expect(replay(missed, clock, { ...params, learnedStays: false })).toMatchObject({ level: 4, standing: "climbing" });
  });

  it("gives each level a colour of its own, never the one for a shape nobody knows", () => {
    const slots = ladder.levels.map((level) => level.colorSlot);
    expect(new Set(slots).size).toBe(slots.length);
    expect(slots).not.toContain(8);
  });

  it("leaves out skipped questions, other concepts and the other track", () => {
    const events = [answer(1), answer(1, "skipped"), answer(1, "wrong", { target: "b", concepts: ["b"] }), answer(1, "wrong", { track: "exercises" }), answer(1)];
    expect(replay(events)).toMatchObject({ level: 1, test: true });
  });

  it("looks one level below on every fifth question, but not under the first level", () => {
    expect(replay(climbTo(2))).toMatchObject({ level: 2, asks: 2 });
    expect(replay([...climbTo(2), answer(2)])).toMatchObject({ level: 2, asks: 1, test: false });
    expect(replay(times(4, () => answer(1, "wrong")))).toMatchObject({ asks: 1 });
  });

  it("goes down after three wrong among the last five below its level, and no further than the first", () => {
    const below = (...outcomes: AnswerEvent["outcome"][]) => outcomes.map((outcome) => answer(1, outcome));
    expect(replay([...climbTo(2), ...below("wrong", "right", "wrong")])).toMatchObject({ level: 2 });
    expect(replay([...climbTo(2), ...below("wrong", "right", "wrong", "wrong")])).toMatchObject({ level: 1, asks: 1 });
    expect(replay([...climbTo(2), ...below("wrong", "right", "right", "right", "right", "wrong", "wrong")])).toMatchObject({ level: 2 });
    expect(replay([...climbTo(2), ...below("wrong", "wrong", "wrong", "wrong", "wrong", "wrong")])).toMatchObject({ level: 1 });
  });
});

describe("sittings", () => {
  const top = () => [...climbTo(5), answer(5)];

  it("takes three right answers at the top, a day and then three days apart", () => {
    clock = 0;
    const log: PracticeEvent[] = climbTo(5);
    expect(replay(log)).toMatchObject({ level: 5, standing: "climbing" });
    log.push(answer(5));
    const first = clock;
    expect(replay(log)).toMatchObject({ standing: "reached", dueAt: first + DAY, passedAt: first });
    expect(replay(log, first + DAY)).toMatchObject({ standing: "due" });
    clock = first + DAY;
    log.push(answer(5));
    expect(replay(log)).toMatchObject({ standing: "reached", dueAt: clock + 3 * DAY });
    clock += 3 * DAY;
    log.push(answer(5));
    expect(replay(log)).toMatchObject({ standing: "learned" });
    expect(log).toHaveLength(15);
  });

  it("does not take an answer before the wait is over as the next sitting", () => {
    clock = 0;
    expect(replay([...top(), answer(5)])).toMatchObject({ standing: "reached" });
  });

  it("repeats a sitting that was missed", () => {
    clock = 0;
    const log = top();
    clock += DAY;
    log.push(answer(5, "wrong"));
    expect(replay(log)).toMatchObject({ standing: "due" });
    log.push(answer(5));
    expect(replay(log)).toMatchObject({ standing: "reached", dueAt: clock + 3 * DAY });
  });

  it("loses its sittings with its level", () => {
    clock = 0;
    const log = [...top(), ...times(3, () => answer(4, "wrong"))];
    expect(replay(log)).toMatchObject({ level: 4, standing: "climbing" });
    expect(replay(log).passedAt).toBeUndefined();
  });

  it("opens one sitting each time the person goes on without waiting, so two finish in a day", () => {
    clock = 0;
    const log: PracticeEvent[] = top();
    log.push({ kind: "continue", at: ++clock });
    expect(replay(log)).toMatchObject({ standing: "due" });
    log.push(answer(5));
    expect(replay(log)).toMatchObject({ standing: "reached" });
    log.push({ kind: "continue", at: ++clock }, answer(5));
    expect(replay(log)).toMatchObject({ standing: "learned" });
    expect(clock).toBeLessThan(DAY);
    expect(replay(log)).toEqual(replay([...log]));
  });
});

function concept(id: string, group = "One", more: Partial<PracticeConcept> = {}): PracticeConcept {
  return { id, name: id.toUpperCase(), detail: `What ${id} is.`, group, tracks: ["theory"], cites: [], active: true, position: 1, ...more };
}
function link(id: string, from: string, to: string, type = "causes", active = true): PracticeLink {
  return { id, from, to, type, reason: "", cites: [], active };
}
function course(concepts: PracticeConcept[], links: PracticeLink[] = []): Course {
  return { ground: groundOf({ concepts, links }), rule: DEFAULT_RULE, ruleParams: params as unknown as Record<string, unknown>, pickParams: PICK_DEFAULTS };
}
const state = (id: string, level: number, standing: UnitState["standing"] = "climbing"): UnitState => ({ concept: id, track: "theory", level, standing, asks: level, test: false, failing: false });

describe("which concepts go together", () => {
  const choose = (level: number, ground: Ground, states: UnitState[], answers: AnswerEvent[] = []) => chooseSet({ concept: "a", track: "theory", level }, ground, states, answers, SET_DEFAULTS);
  const chain = groundOf({ concepts: ["a", "b", "c"].map((id) => concept(id)), links: [link("l1", "b", "a"), link("l2", "a", "c")] });

  it("is one concept at the first level, and a chain round the target is enough for three", () => {
    expect(choose(1, chain, ["a", "b", "c"].map((id) => state(id, 1)))).toEqual({ concepts: ["a"], links: [] });
    const sets = new Set<string>();
    const answers: AnswerEvent[] = [];
    for (let asked = 0; asked < 3; asked += 1) {
      const set = choose(4, chain, ["a", "b", "c"].map((id) => state(id, 4)), answers);
      sets.add([...set.concepts].sort().join(""));
      answers.push(answer(4, "right", set));
    }
    expect(sets).toEqual(new Set(["ab", "ac", "abc"]));
  });

  it("leaves a concept with no links on its own at every level, so it still climbs", () => {
    const ground = groundOf({ concepts: [concept("a")], links: [] });
    for (const level of [1, 2, 3, 4, 5]) expect(choose(level, ground, [state("a", level)])).toEqual({ concepts: ["a"], links: [] });
  });

  it("drops a partner too far behind, a rejected link and a concept turned off", () => {
    expect(choose(4, chain, [state("a", 4), state("b", 3), state("c", 2)]).concepts).toEqual(["a", "b"]);
    const rejected = groundOf({ concepts: [concept("a"), concept("b"), concept("c", "One", { active: false })], links: [link("l1", "b", "a", "causes", false), link("l2", "a", "c")] });
    expect(choose(4, rejected, [state("a", 4), state("b", 4)])).toEqual({ concepts: ["a"], links: [] });
  });

  it("prefers a link not asked about, one that suits the level, and another topic from the fourth level", () => {
    const states = ["a", "b", "c"].map((id) => state(id, 4));
    const before = Array.from({ length: 11 }, () => answer(4, "right", { target: "z", concepts: ["z"] }));
    expect(choose(3, chain, states, [answer(3, "right", { concepts: ["a", "b"], links: ["l1"] }), ...before]).concepts).toEqual(["a", "c"]);
    const types = groundOf({ concepts: ["a", "b", "c"].map((id) => concept(id)), links: [link("l1", "a", "b", "related"), link("l2", "a", "c", "causes")] });
    expect(choose(3, types, states).concepts).toEqual(["a", "c"]);
    const topics = groundOf({ concepts: [concept("a"), concept("b"), concept("c", "Two")], links: [link("l1", "a", "b"), link("l2", "a", "c")] });
    expect(choose(4, topics, states).concepts).toEqual(["a", "c"]);
  });

  it("takes what comes first on a tie", () => {
    const ground = groundOf({ concepts: ["a", "b", "c"].map((id) => concept(id)), links: [link("l1", "a", "b", "prerequisite-of"), link("l2", "c", "a", "prerequisite-of")] });
    expect(choose(3, ground, ["a", "b", "c"].map((id) => state(id, 3))).concepts).toEqual(["a", "c"]);
  });
});

describe("what is asked next", () => {
  const five = ["a", "b", "c", "d", "e"].map((id) => concept(id));
  const question = (id: string, target: string, level = 1, more: Partial<BankQuestion> = {}): BankQuestion => ({ id, track: "theory", level, target, concepts: [target], links: [], kind: "choice", ...more });
  const next = (on: Course, bank: BankQuestion[], events: PracticeEvent[] = []) => pick(on, bank, standings(on, events, clock), events);

  it("takes what is due, then the lowest level, then a test question, then the sources' order", () => {
    const states = [state("a", 2), state("b", 1), { ...state("c", 1), test: true, asks: 2 }, { ...state("d", 5, "due"), dueAt: 1 }, state("e", 5, "reached"), state("f", 5, "learned")];
    expect(ladder.wants(states).map((target) => [target.concept, target.level])).toEqual([["d", 5], ["c", 2], ["b", 1], ["a", 2]]);
  });

  it("puts off a concept just asked about, longer when it keeps being missed, and never blocks", () => {
    const on = course([...five, ...["f", "g", "h", "i", "j"].map((id) => concept(id))]);
    const order = (events: PracticeEvent[]) => wanted(on, standings(on, events, clock), events as AnswerEvent[]).map((target) => target.concept);
    const other = (id: string) => answer(1, "right", { target: id });
    expect(order([answer(1)])[0]).toBe("b");
    // Three of ten concepts later it is back, and at the front, since it stands first in the sources.
    expect(order([answer(1), other("b"), other("c")]).at(-3)).toBe("a");
    expect(order([answer(1), other("b"), other("c"), other("d")])[0]).toBe("a");
    expect(order([answer(1, "wrong"), answer(1, "wrong"), other("b"), other("c"), other("d")])[0]).toBe("e");
    const alone = course([concept("a")]);
    expect(wanted(alone, standings(alone, [answer(1)], clock), [answer(1)])).toHaveLength(1);
  });

  it("gives the question written for it, of the kind used least lately", () => {
    const on = course(five);
    const bank = [question("q1", "a"), question("q2", "a", 1, { kind: "match" }), question("q3", "b")];
    expect(next(on, bank)).toMatchObject({ exact: true, question: { id: "q1" } });
    expect(next(on, bank.slice(0, 2), [answer(1, "right", { target: "e" })])).toMatchObject({ exact: true, question: { id: "q2" } });
  });

  it("falls back to the nearest, and says more should be written", () => {
    const on = course(five, [link("l1", "a", "b")]);
    const at3 = climbTo(3);
    const states = (events: PracticeEvent[]) => ["a", "b"].map((id) => standings(on, events, clock).find((entry) => entry.concept === id)!);
    // Another set of the same concept and level, then a level lower, then a linked concept.
    const only = (bank: BankQuestion[], events: PracticeEvent[]) => pick({ ...on, ground: groundOf({ concepts: five.slice(0, 2), links: [link("l1", "a", "b")] }) }, bank, states(events), events);
    const both = [...at3, ...at3.map((event) => ({ ...event, target: "b", concepts: ["b"] }))];
    expect(only([question("low", "a", 2), question("own", "a", 3)], both)).toMatchObject({ exact: false, question: { id: "own" } });
    expect(only([question("low", "a", 2), question("linked", "b", 3, { concepts: ["b"] })], both)).toMatchObject({ exact: false, question: { id: "low" } });
    expect(only([question("linked", "b", 3, { concepts: ["b"] })], both)).toMatchObject({ exact: false, question: { id: "linked" } });
    expect(next(on, [])).toEqual({ exact: false });
  });

  it("counts the questions written before one that is not, and sees when none is missing", () => {
    const on = course(five);
    expect(writtenAhead(on, [], [], clock)).toBe(0);
    expect(writtenAhead(on, [question("q1", "a"), question("q2", "b"), question("q3", "d")], [], clock)).toBe(2);
    const one = course([concept("a")]);
    clock = 0;
    expect(writtenAhead(one, [question("q1", "a", 5)], [...climbTo(5), answer(5)], clock)).toBe(Infinity);
  });

  it("writes ahead for what comes if each is right, less what is written, and into the next sitting", () => {
    const on = course(five);
    expect(ahead(on, [], [], clock, 7).map((target) => `${target.concept}${target.level}`)).toEqual(["a1", "b1", "c1", "a1", "b1", "c1", "a2"]);
    expect(ahead(on, [question("q1", "a")], [], clock, 5).map((target) => `${target.concept}${target.level}`)).toEqual(["b1", "c1", "a1", "b1", "c1"]);
    const one = course([concept("a")]);
    clock = 0;
    const reached = [...climbTo(5), answer(5)];
    // Waiting for its second sitting: one question for it, and no further than that.
    expect(ahead(one, [], reached, clock, 12).map((target) => target.level)).toEqual([5]);
    // From the start: the whole climb, with a look below on the fifth, tenth and fifteenth, and the two sittings a person could reach.
    const levels = ahead(one, [], [], clock, 40).map((target) => target.level);
    expect(levels.slice(0, 7)).toEqual([1, 1, 2, 2, 1, 2, 3]);
    expect(Math.max(...levels)).toBe(5);
  });
});
