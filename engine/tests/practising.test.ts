/**
 * Practising through the engine's own routes: nothing is written until the
 * person begins, a batch is one turn of their agent whose questions are kept
 * one by one and checked, an answer is kept once, more is written only as
 * they answer, and what they change in the practice changes what is asked.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { AgentWork, forgetAgentStatus } from "../src/chat/agent/work";
import { readSkillFile } from "../src/chat/agent/work-skills";
import { PRACTICE_BATCH_JOB, PracticeBatchRunner } from "../src/engines/practice/batch-maker";
import { BATCH_QUESTIONS, VISIT_BATCHES, type PracticeConcept, type PracticeLink, type PracticePayload } from "../src/engines/practice/contract";
import { createAgentPracticeMaker } from "../src/engines/practice/inventory-maker";
import { ownerIdForToken } from "../src/http";
import { AssetStore } from "../src/assets";
import { handleRequest } from "../src/index";
import { createDefaultRegistry } from "../src/studio/default-registry";
import { CLIENT_TOKEN, authed, bodyOf, createTestEngine, FakeExtractor } from "./support/engine-harness";
import { FAKE_CONNECTOR_TOKEN, FAKE_CONNECTOR_URL, FAKE_ENGINE_URL, FakeConnector, type AgentScript, type FakeAgent } from "./support/fake-connector";

const TEXT = ["Speed is the distance covered in a unit of time.", "Acceleration is how quickly speed changes, so speed has to be understood first.", "Unlike speed, velocity also has a direction."].join("\n\n");

const concept = (id: string, name: string, detail: string, more: Partial<PracticeConcept> = {}): PracticeConcept => ({ id, name, detail, group: "Motion", tracks: ["theory"], cites: [{ sourceId: "s", quote: name }], active: true, position: 1, ...more });
const payloadOf = (sourceId: string): PracticePayload => {
  const cites = (quote: string) => [{ sourceId, quote }];
  return {
    schemaVersion: 1,
    title: "Motion",
    about: "Speed and what builds on it.",
    concepts: [concept("c1", "Speed", "Distance in a unit of time.", { cites: cites("the distance covered in a unit of time") }), concept("c2", "Acceleration", "How quickly speed changes.", { cites: cites("how quickly speed changes") }), concept("c3", "Velocity", "Speed with a direction.", { cites: cites("velocity also has a direction") })],
    links: [{ id: "l1", from: "c1", to: "c2", type: "prerequisite-of", reason: "Acceleration is a change in speed.", cites: cites("speed has to be understood first"), active: true } satisfies PracticeLink],
    linkTypes: [{ id: "prerequisite-of", label: "is needed for", directed: true }],
  };
};

const WORDS = ["river", "engine", "garden", "ladder", "window", "marble", "copper", "forest", "anchor", "basket", "candle", "desert", "feather", "harbour", "island", "jacket", "kettle", "lantern", "meadow", "needle", "orchard", "pillow", "quarry", "ribbon", "saddle", "tunnel"];
let asked = 0;
/** A question that passes every check, its prompt unlike any other's. */
function question(target: string, more: Record<string, unknown> = {}) {
  const n = asked++;
  const word = (k: number) => WORDS[(n * 7 + k * 5) % WORDS.length];
  return { target, levelReason: "It asks what the idea is.", kind: "choice", prompt: `Case ${n}: ${word(0)} ${word(1)} ${word(2)} ${word(3)}?`, options: ["The first one", "The other one"], answer: 0, feedback: { correct: "That is what it means.", incorrect: "It means the first one." }, cites: [{ passage: "P1", quote: "the distance covered in a unit of time" }], ...more };
}
const targetsIn = (agent: FakeAgent) => [...agent.body.prompt.matchAll(/^### (t\d+): level (\d)/gm)].map((match) => ({ id: match[1]!, level: Number(match[2]) }));
const writesAll: AgentScript = async (agent) => {
  for (const { id } of targetsIn(agent)) await agent.call("write_question", question(id));
  await agent.call("finish_questions");
  return { ok: true };
};

async function setup(script: AgentScript = writesAll, options: { checksCites?: boolean } = {}) {
  const connector = new FakeConnector(script);
  const work = new AgentWork({ url: FAKE_CONNECTOR_URL, token: FAKE_CONNECTOR_TOKEN, agent: "claude", callbackUrl: FAKE_ENGINE_URL, timeoutMs: 180_000 }, connector.fetch, { pollMs: 20, graceMs: 0, settleMs: 300, maxMissedReads: 2, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 5))) });
  const registry = createDefaultRegistry({ practice: { makers: [createAgentPracticeMaker({ work })] } });
  const engine = createTestEngine({ registry, extractor: new FakeExtractor({ "https://example.org/motion": { text: TEXT } }) });
  const { deps } = engine;
  deps.runners[PRACTICE_BATCH_JOB] = new PracticeBatchRunner({ repos: deps.repos, registry, sources: deps.sources, assets: new AssetStore(engine.bucket), fetch: async () => new Response(null), work, checksCites: async () => options.checksCites === true });
  const ownerId = await ownerIdForToken(CLIENT_TOKEN);
  const project = await deps.repos.projects.create({ ownerId, title: "Physics" });
  const { source } = await deps.sources.add({ ownerId, projectId: project.id, url: "https://example.org/motion" });
  const output = await deps.repos.outputs.create({ ownerId, projectId: project.id, type: "practice", schemaVersion: 1, title: "Motion", payload: payloadOf(source.id), sources: [{ sourceId: source.id }] });
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await handleRequest(authed(`/v1/outputs/${output.id}${path}`, { method, ...(body === undefined ? {} : { body }) }), deps, engine.ctx);
    return { status: response.status, body: await bodyOf(response) };
  };
  const look = async () => (await call("GET", "/practice")).body.practice;
  const next = async (body: Record<string, unknown> = {}) => (await call("POST", "/practice/next", { visit: "v1", ...body })).body.practice;
  const respond = async (id: string, choice: number) => call("POST", "/practice/answer", { question: id, response: { choice } });
  /** Asks, waits for what that started, and asks again: what a player ends up showing. */
  const shown = async (body: Record<string, unknown> = {}) => {
    const first = await next(body);
    await engine.settle();
    return first.state === "making" ? next(body.visit === undefined ? {} : { visit: body.visit }) : first;
  };
  /** Gets the open question right, or wrong. */
  const answer = async (right = true, visit = "v1") => {
    const { question: open } = await shown({ visit });
    engine.clock.advance(1000);
    await respond(open.id, right ? open.question.answer : 1 - open.question.answer);
    return open;
  };
  return { ...engine, connector, project, output, ownerId, call, look, next, respond, shown, answer };
}

beforeEach(() => {
  forgetAgentStatus();
  asked = 0;
});

describe("practising", () => {
  it("writes nothing until the person begins, then one batch, and keeps the question picked until it is answered", async () => {
    const t = await setup();
    expect(await t.look()).toMatchObject({ state: "new", standings: [{ concept: "c1", level: 1, standing: "climbing" }, {}, {}] });
    expect(t.connector.bodies).toHaveLength(0);

    expect(await t.next()).toMatchObject({ state: "making", making: { written: 0, of: BATCH_QUESTIONS } });
    await t.settle();
    const first = await t.next();
    expect(first).toMatchObject({ state: "ask", question: { target: "c1", level: 1, concepts: ["c1"], track: "theory", question: { kind: "choice", topic: "Speed" } } });
    expect((await t.next()).question.id).toBe(first.question.id);
    expect((await t.look()).question.id).toBe(first.question.id);
    expect(t.connector.bodies).toHaveLength(1);
  });

  it("tells the writer the level's test, the concepts, their links and what was asked before", async () => {
    const t = await setup();
    await t.shown();
    const prompt = t.connector.bodies[0]!.prompt;
    expect(prompt).toContain("- 1 Remember: a request for what the idea is");
    expect(prompt).toContain('On c1 "Speed": Distance in a unit of time. (P1: "the distance covered in a unit of time")');
    expect(prompt).toMatch(/level 2[\s\S]*Link l1: "Speed" is needed for "Acceleration"\. Acceleration is a change in speed\./);
    expect(t.connector.bodies[0]!.systemPrompt).toContain("practice/references/questions.md");
    expect(readSkillFile("practice/references/questions.md")).toMatch(/Remember/);
    for (let n = 0; n < BATCH_QUESTIONS; n += 1) await t.answer();
    await t.shown();
    expect(t.connector.bodies.at(-1)!.prompt).toMatch(/Already asked, so ask something else:\n- \(level 1\) Case \d/);
  });

  it("shows the first question while the rest are being written", async () => {
    let goOn: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (goOn = resolve));
    const t = await setup(async (agent) => {
      await agent.call("write_question", question("t1"));
      await held;
      return writesAll({ ...agent, body: { ...agent.body, prompt: agent.body.prompt.replace(/^### t1:/m, "") } });
    });
    await t.next();
    await expect.poll(async () => (await t.next()).state).toBe("ask");
    expect((await t.deps.repos.practice.questions(t.output.id)).length).toBe(1);
    goOn();
    await t.settle();
    expect((await t.deps.repos.practice.questions(t.output.id)).length).toBe(BATCH_QUESTIONS);
  });

  it("turns back a question that is outside its target, calculates, cites badly or repeats another", async () => {
    const answers: Record<string, string> = {};
    const t = await setup(async (agent) => {
      const send = async (key: string, input: Record<string, unknown>) => void (answers[key] = (await agent.call("write_question", input)).text);
      await send("nowhere", question("t99"));
      await send("outside", question("t1", { concepts: ["c1", "c3"] }));
      await send("calculates", question("t1", { expression: "1 + 1" }));
      await send("kind", question("t1", { kind: "worked" }));
      await send("quote", question("t1", { cites: [{ passage: "P1", quote: "not in there at all" }] }));
      await send("cites", question("t1", { cites: Array.from({ length: 6 }, () => ({ passage: "P1", quote: "the distance covered" })) }));
      await send("reason", question("t1", { levelReason: " " }));
      const good = question("t1", { cites: Array.from({ length: 5 }, () => ({ passage: "P1", quote: "the distance covered" })) });
      await send("good", good);
      await send("twice", question("t1"));
      await send("repeats", { ...good, target: targetsIn(agent)[3]!.id });
      answers.left = (await agent.call("finish_questions")).text;
      answers.again = (await agent.call("finish_questions")).text;
      return { ok: true };
    });
    await t.shown();
    expect(answers.nowhere).toContain("say which target it is for");
    expect(answers.outside).toContain("c3 is not in t1");
    expect(answers.calculates).toContain("without calculating");
    expect(answers.kind).toContain('"worked" is not allowed');
    expect(answers.quote).toContain("not word for word");
    expect(answers.cites).toContain("at most 5 passages");
    expect(answers.reason).toContain("levelReason");
    expect(answers.good).toContain("Kept for t1");
    expect(answers.twice).toContain("has its question already");
    expect(answers.repeats).toContain("asks the same as");
    expect(answers.left).toContain("No question yet for t2");
    expect(answers.again).toContain("End your turn now");
    expect(await t.deps.repos.practice.questions(t.output.id)).toHaveLength(1);
  });

  it("keeps an answer once, grades it, and does not ask that question again", async () => {
    const t = await setup();
    const open = (await t.shown()).question;
    expect((await t.call("POST", "/practice/answer", { question: open.id })).status).toBe(400);
    expect((await t.call("POST", "/practice/answer", { question: open.id, response: { nothing: 1 } })).status).toBe(400);
    expect((await t.call("POST", "/practice/answer", { question: "other", skip: true })).status).toBe(404);
    expect((await t.respond(open.id, open.question.answer)).body).toEqual({ answer: { question: open.id, outcome: "right", earned: 1 } });
    expect((await t.respond(open.id, 1 - open.question.answer)).body.answer.outcome).toBe("right");
    const then = (await t.next()).question;
    expect(then.id).not.toBe(open.id);
    expect((await t.call("POST", "/practice/answer", { question: then.id, skip: true })).body.answer.outcome).toBe("skipped");
    expect((await t.next()).question.id).not.toBe(then.id);
  });

  it("climbs to the top, waits for the next day or goes on without it, and ends", async () => {
    const t = await setup();
    let days = 0;
    let went = 0;
    for (let n = 0; n < 200; n += 1) {
      const view = await t.shown();
      if (view.state === "learned") break;
      if (view.state === "full") {
        await t.shown({ more: true });
        continue;
      }
      if (view.state === "waiting") {
        expect(Date.parse(view.dueAt)).toBeGreaterThan(t.clock.now());
        // The first wait is sat out, the second is not.
        if (days === 0) t.clock.advance(Date.parse(view.dueAt) - t.clock.now() + 3_600_000);
        else {
          went += 1;
          expect((await t.call("POST", "/practice/continue", { visit: "v1" })).body.practice.state).not.toBe("waiting");
        }
        days += 1;
        continue;
      }
      expect(view.state).toBe("ask");
      await t.answer();
    }
    const end = await t.look();
    expect(end.state).toBe("learned");
    expect(end.standings.every((entry: { standing: string; level: number }) => entry.standing === "learned" && entry.level === 5)).toBe(true);
    expect(went).toBeGreaterThan(0);
    // Every question is its own: none was asked twice.
    const answers = await t.deps.repos.practice.answers(t.output.id);
    expect(new Set(answers.map((answer) => answer.questionId)).size).toBe(answers.length);
  });

  it("keeps going after the end: learned concepts in turn at the top, a miss changes nothing, and a new one brings the end back", async () => {
    const t = await setup();
    await t.call("PUT", "/practice/settings", { batchesPerVisit: 0 });
    await t.call("PUT", "/payload", { concepts: [{ id: "c3", active: false }] });
    const go = async () => (await t.call("POST", "/practice/continue", { visit: "v1" })).body.practice;
    const toTheEnd = async () => {
      for (let n = 0; n < 120; n += 1) {
        const view = await t.shown();
        if (view.state === "learned") return view;
        if (view.state === "waiting") await go();
        else await t.answer();
      }
      throw new Error("It never ended.");
    };
    const end = await toTheEnd();
    const answers = await t.deps.repos.practice.answers(t.output.id);
    expect(end.summary).toMatchObject({ answered: answers.length, skips: 2, startedAt: answers[0]!.answeredAt });
    expect(Date.parse(end.summary.checkAt)).toBeGreaterThan(t.clock.now());
    expect((await t.look()).state).toBe("learned");

    await go();
    await t.settle();
    const asked: string[] = [];
    for (let n = 0; n < 6; n += 1) {
      const open = await t.answer(false);
      expect(open.level).toBe(5);
      asked.push(open.target);
    }
    expect(asked.slice(0, 4).sort()).toEqual(["c1", "c1", "c2", "c2"]);
    expect(asked[0]).not.toBe(asked[1]);
    const after = await t.look();
    expect(after.state).not.toBe("learned");
    expect(after.standings.every((entry: { standing: string }) => entry.standing === "learned")).toBe(true);

    await t.call("PUT", "/payload", { concepts: [{ id: "c3", active: true }] });
    expect((await toTheEnd()).state).toBe("learned");
  });

  it("holds to the visit's cap after the end too", async () => {
    const t = await setup();
    await t.call("PUT", "/payload", { concepts: [{ id: "c2", active: false }, { id: "c3", active: false }] });
    for (let n = 0; n < 60; n += 1) {
      const view = await t.shown();
      if (view.state === "learned") break;
      if (view.state === "waiting") await t.call("POST", "/practice/continue", { visit: "v1" });
      else if (view.state === "full") await t.shown({ more: true });
      else await t.answer();
    }
    await t.call("POST", "/practice/continue", { visit: "v2" });
    await t.settle();
    const before = t.connector.bodies.length;
    expect((await practiseOn(t, "v2")).state).toBe("full");
    expect(t.connector.bodies.length - before).toBeLessThanOrEqual(VISIT_BATCHES.default);
  });

  it("does nothing when going on with nothing waiting", async () => {
    const t = await setup();
    await t.shown();
    expect((await t.call("POST", "/practice/continue", { visit: "v1" })).status).toBe(200);
    expect(await t.deps.repos.practice.skips(t.output.id)).toEqual([]);
  });

  it("asks nothing on a concept that is off or was said differently since, or on a rejected link, until that is taken back", async () => {
    const t = await setup();
    const open = (await t.shown()).question;
    const edit = (body: unknown) => t.call("PUT", "/payload", body);
    await edit({ concepts: [{ id: "c1", active: false }] });
    const other = await t.look();
    expect(other.standings.map((entry: { concept: string }) => entry.concept)).toEqual(["c2", "c3"]);
    expect((await t.next()).question.target).not.toBe("c1");
    await edit({ concepts: [{ id: "c1", active: true, detail: "How fast a thing goes." }] });
    const all = await t.deps.repos.practice.questions(t.output.id);
    for (let n = 0; n < 4; n += 1) expect(all.find((entry) => entry.id === open.id)!.details.c1).not.toBe("How fast a thing goes.");
    await edit({ concepts: [{ id: "c2", active: false }, { id: "c3", active: false }] });
    // Nothing written says what Speed is now, so new ones are.
    const before = t.connector.bodies.length;
    await t.next({ make: true });
    await t.settle();
    expect(t.connector.bodies.length).toBe(before + 1);
    expect(t.connector.bodies.at(-1)!.prompt).toContain("How fast a thing goes.");
    await edit({ concepts: [{ id: "c1", active: false }] });
    expect(await t.look()).toMatchObject({ state: "empty" });
  });

  /** Answers until something else than a question shows, and says what. */
  const practiseOn = async (t: Awaited<ReturnType<typeof setup>>, visit = "v1") => {
    for (let n = 0; n < 200; n += 1) {
      const view = await t.shown({ visit });
      if (view.state !== "ask") return view;
      // Wrong every time, so the day never ends and only what is written can.
      await t.answer(false, visit);
    }
    throw new Error("It never stopped asking.");
  };

  it("writes the next batch before the last one runs out, sooner when writing is slow", async () => {
    const answersBefore = async (batchMs: number) => {
      let advance: (ms: number) => void = () => undefined;
      const t = await setup(async (agent) => {
        advance(batchMs);
        return writesAll(agent);
      });
      advance = (ms) => t.clock.advance(ms);
      let answered = 0;
      for (; t.connector.bodies.length < 2; answered += 1) {
        // Never a wait: each time there is a question at once.
        if (answered > 0) expect((await t.next()).state).toBe("ask");
        await t.settle();
        if (t.connector.bodies.length < 2) await t.answer();
      }
      return answered - 1;
    };
    // An answer a second: a quick batch starts with one left, one of five seconds with six.
    expect(await answersBefore(0)).toBe(BATCH_QUESTIONS - 1);
    expect(await answersBefore(5_000)).toBe(BATCH_QUESTIONS - 6);
  });

  it("stops after a visit's batches, goes on when told to, and does not ask again in that visit", async () => {
    const t = await setup();
    expect((await practiseOn(t)).state).toBe("full");
    expect(t.connector.bodies).toHaveLength(VISIT_BATCHES.default);
    // Asking again writes nothing; only the person's word does.
    expect((await t.next()).state).toBe("full");
    await t.settle();
    expect(t.connector.bodies).toHaveLength(VISIT_BATCHES.default);

    expect((await t.shown({ more: true })).state).toBe("ask");
    for (let n = 0; n < 6 * BATCH_QUESTIONS; n += 1) {
      expect((await t.shown()).state).toBe("ask");
      await t.answer(false);
    }
    expect(t.connector.bodies.length).toBeGreaterThan(VISIT_BATCHES.default + 2);
  });

  it("stops after as many batches as the person set, and follows a change in the middle of a visit", async () => {
    const t = await setup();
    const set = (batchesPerVisit: unknown) => t.call("PUT", "/practice/settings", { batchesPerVisit });
    expect((await set(1)).body.output.settings).toEqual({ batchesPerVisit: 1 });
    expect((await practiseOn(t)).state).toBe("full");
    expect(t.connector.bodies).toHaveLength(1);
    // Raised, it goes on by itself; lowered under what was written, it stops once that is used up.
    await set(3);
    expect((await t.shown()).state).toBe("ask");
    expect(t.connector.bodies).toHaveLength(2);
    await set(1);
    expect((await practiseOn(t)).state).toBe("full");
    expect(t.connector.bodies).toHaveLength(2);
    // Kept going: no limit for the rest of the visit, whatever is set after.
    await t.shown({ more: true });
    await set(2);
    for (let n = 0; n < 3 * BATCH_QUESTIONS; n += 1) await t.answer(false);
    expect(t.connector.bodies.length).toBeGreaterThan(4);
    expect((await practiseOn(t, "v2")).state).toBe("full");
  });

  it("never stops with no limit set", async () => {
    const t = await setup();
    await t.call("PUT", "/practice/settings", { batchesPerVisit: 0 });
    for (let n = 0; n < 6 * BATCH_QUESTIONS; n += 1) await t.answer(false);
    expect(t.connector.bodies.length).toBeGreaterThan(VISIT_BATCHES.default + 1);
  });

  it("changes only its own settings, keeps the rest, and refuses what it cannot be set to", async () => {
    const t = await setup();
    await t.deps.repos.outputs.setSettings(t.output.id, { agent: "agent:claude", effort: "high" });
    for (const body of [{ batchesPerVisit: 21 }, { batchesPerVisit: -1 }, { batchesPerVisit: 1.5 }, { batchesPerVisit: "3" }, { agent: "agent:codex" }, { other: 1 }]) expect((await t.call("PUT", "/practice/settings", body)).status).toBe(400);
    expect((await t.deps.repos.outputs.get(t.output.id))!.settings).toEqual({ agent: "agent:claude", effort: "high" });
    expect((await t.call("PUT", "/practice/settings", { batchesPerVisit: 20 })).body.output.settings).toEqual({ agent: "agent:claude", effort: "high", batchesPerVisit: 20 });
    const quiz = await t.deps.repos.outputs.create({ ownerId: t.ownerId, type: "quiz", schemaVersion: 1, title: "Q", payload: {} });
    const theirs = await t.deps.repos.outputs.create({ ownerId: "someone", type: "practice", schemaVersion: 1, title: "P", payload: payloadOf("s") });
    const put = async (id: string) => (await handleRequest(authed(`/v1/outputs/${id}/practice/settings`, { method: "PUT", body: { batchesPerVisit: 2 } }), t.deps, t.ctx)).status;
    expect([await put(quiz.id), await put(theirs.id)]).toEqual([409, 404]);
  });

  it("counts again from nothing in another visit", async () => {
    const t = await setup();
    await practiseOn(t);
    expect((await practiseOn(t, "v2")).state).toBe("full");
    expect(t.connector.bodies).toHaveLength(2 * VISIT_BATCHES.default);
  });

  it("does not count trying again after a batch that failed, and needs to know the visit", async () => {
    const t = await setup(async () => ({ ok: true }));
    expect((await t.shown()).state).toBe("stuck");
    t.connector.setScript(writesAll);
    await t.shown({ make: true });
    expect((await practiseOn(t)).state).toBe("full");
    expect(t.connector.bodies).toHaveLength(1 + VISIT_BATCHES.default);
    for (const visit of [undefined, "", 7, "v".repeat(101)]) for (const path of ["next", "continue"]) expect((await t.call("POST", `/practice/${path}`, { visit })).status).toBe(400);
  });

  it("says why when none could be written, and tries again only when asked", async () => {
    const t = await setup(async () => ({ ok: true }));
    const view = await t.shown();
    expect(view.state).toBe("stuck");
    expect(view.problem).toMatch(/practice/);
    await t.next();
    await t.settle();
    expect(t.connector.bodies).toHaveLength(1);
    t.connector.setScript(writesAll);
    expect((await t.shown({ make: true })).state).toBe("ask");
    expect(t.connector.bodies).toHaveLength(2);
  });

  it("does not ask the agent again after every answer for a question it left out", async () => {
    // It never writes above the first level, however often it is asked.
    const t = await setup(async (agent) => {
      for (const { id, level } of targetsIn(agent)) if (level === 1) await agent.call("write_question", question(id));
      await agent.call("finish_questions");
      await agent.call("finish_questions");
      return { ok: true };
    });
    let answered = 0;
    for (; answered < 20; answered += 1) {
      if ((await t.shown()).state !== "ask") break;
      await t.answer(answered % 2 === 0);
    }
    expect(t.connector.bodies.length).toBeLessThanOrEqual(1 + answered);
    expect(answered).toBeGreaterThan(3);
  });

  it("keeps what was written when a turn is cut short, and carries on from there", async () => {
    const t = await setup(async (agent) => {
      await agent.call("write_question", question("t1"));
      return { ok: false, problem: "agentLimit" };
    });
    await t.next();
    await t.settle();
    expect(await t.next()).toMatchObject({ state: "ask", question: { target: "c1" } });
    const batch = (await t.deps.repos.practice.lastBatch(t.output.id))!;
    const job = (await t.deps.jobs.get(batch.jobId!))!;
    expect(job.status).toBe("waiting");
    t.connector.setScript(writesAll);
    t.clock.advance(8 * 86_400_000);
    await t.deliver(job.id);
    expect((await t.deps.jobs.get(job.id))!.status).toBe("done");
    expect(targetsIn({ body: t.connector.bodies[1]! } as FakeAgent).map((target) => target.id)).not.toContain("t1");
    expect(await t.deps.repos.practice.questions(t.output.id)).toHaveLength(BATCH_QUESTIONS);
  });

  it("keeps the numbers it began with", async () => {
    const t = await setup();
    await t.shown();
    const kept = (await t.deps.repos.practice.get(t.output.id))!;
    expect(kept).toMatchObject({ rule: "ladder", params: { rule: { climbRight: 2 }, pick: { coolShare: 0.3 } } });
    await t.deps.repos.practice.begin(t.output.id, "other", { rule: { climbRight: 9 } });
    expect(await t.deps.repos.practice.get(t.output.id)).toEqual(kept);
    // With one right answer enough, the same log stands higher.
    await t.db.prepare("UPDATE practices SET params_json = ?").bind(JSON.stringify({ rule: { ...kept.params.rule, testQuestion: false, climbRight: 1 } })).run();
    await t.answer();
    expect((await t.look()).standings[0]).toMatchObject({ level: 2 });
  });

  it("is a practice's alone, and its person's", async () => {
    const t = await setup();
    const quiz = await t.deps.repos.outputs.create({ ownerId: t.ownerId, type: "quiz", schemaVersion: 1, title: "Q", payload: {} });
    const theirs = await t.deps.repos.outputs.create({ ownerId: "someone", type: "practice", schemaVersion: 1, title: "P", payload: payloadOf("s") });
    const get = async (id: string) => (await handleRequest(authed(`/v1/outputs/${id}/practice`), t.deps, t.ctx)).status;
    expect([await get(quiz.id), await get(theirs.id)]).toEqual([409, 404]);
  });

  it("goes with its project into a backup's rows, and with its output when that is deleted", async () => {
    const t = await setup();
    await t.answer();
    const rows = await t.deps.repos.projectRows.rowsOf(t.project.id);
    expect([rows.practices!.length, rows.practice_batches!.length, rows.practice_questions!.length, rows.practice_answers!.length]).toEqual([1, 1, BATCH_QUESTIONS, 1]);
    await t.deps.repos.outputs.deleteByProject(t.project.id);
    const gone = await t.deps.repos.projectRows.rowsOf(t.project.id);
    expect(gone.practice_questions).toEqual([]);
    expect(await t.deps.repos.practice.get(t.output.id)).toBeUndefined();
    expect(await t.deps.repos.practice.questions(t.output.id)).toEqual([]);
  });
});
