/**
 * Practice, the sixth shape (engines/practice, engine/docs/practice.md): it
 * registers and says why it cannot be made with no agent; the person's
 * agent writes the concepts and links through tools that answer (a bad
 * quote, a twin, a link to nothing, a loop, a limit); what was written
 * outlives a turn cut short; a spot of it is said in words; and the person
 * turns concepts off and rejects links through the one route any format
 * changed by hand shares.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { AssetStore } from "../src/assets";
import { forgetAgentStatus, AgentWork } from "../src/chat/agent/work";
import { practiceAnchor } from "../src/engines/practice/anchor";
import { MAX_RELATED_SHARE, PRACTICE_LIMITS, type PracticeConcept, type PracticeLink, type PracticePayload } from "../src/engines/practice/contract";
import { createPracticeDefinition } from "../src/engines/practice/definition";
import { editPractice } from "../src/engines/practice/edit";
import { linkIsOn, loopWith, sameLink } from "../src/engines/practice/graph/graph";
import { linkType, linkTypes } from "../src/engines/practice/graph/link-types";
import { checkConcept, checkInventory, checkLink, createAgentPracticeMaker, type CheckWork } from "../src/engines/practice/inventory-maker";
import { baseWords, linkedGroups, nameNotes, repeatedTerms, reviewInventory, topicsWithoutTheirIdea } from "../src/engines/practice/review";
import { parsePracticeSettings, PRACTICE_DEFAULTS, type PracticeSettings } from "../src/engines/practice/settings";
import { ownerIdForToken } from "../src/http";
import { handleRequest } from "../src/index";
import { InMemoryUsageSink } from "../src/providers/usage";
import { buildPassages } from "../src/sources/passages";
import { createDefaultRegistry } from "../src/studio/default-registry";
import { FormatRegistry, runEngine } from "../src/studio/registry";
import type { EngineCheckpoint, EngineContext, JsonValue, NodeSource } from "../src/studio/types";
import type { SourceEnvelope } from "../src/types";
import { CLIENT_TOKEN, authed, bodyOf, createTestEngine } from "./support/engine-harness";
import { FAKE_CONNECTOR_TOKEN, FAKE_CONNECTOR_URL, FAKE_ENGINE_URL, FakeConnector } from "./support/fake-connector";
import { FakeR2Bucket } from "./support/fake-r2";

const P1 = "Speed is the distance covered in a unit of time. To find the speed, divide the distance by the time taken.";
const P2 = "Acceleration is how quickly speed changes. Since it is a change in speed, speed has to be understood first.";
const P3 = "Unlike speed, velocity also has a direction.";

function source(id = "src-1", title = "Motion notes", texts = [P1, P2, P3]): NodeSource {
  let at = 0;
  const chunks = texts.map((text, index) => {
    const chunk = { id: `${id}-chunk-${index + 1}`, ord: index, text, locator: { charStart: at, charEnd: at + text.length } };
    at += text.length + 2;
    return chunk;
  });
  const text = texts.join("\n\n");
  const envelope: SourceEnvelope = { originalText: text, kind: "text", title, text, references: [], metadata: {}, accessLevel: "full", depthCap: "light", limitations: [], fetchedAt: "2026-12-31T09:00:00.000Z" };
  return { sourceId: id, title, envelope, chunks };
}

function memoryCheckpoint(): EngineCheckpoint {
  const entries = new Map<string, JsonValue>();
  return { get: (key) => entries.get(key), put: async (key, value) => void entries.set(key, JSON.parse(JSON.stringify(value)) as JsonValue) };
}

function agentWork(connector: FakeConnector): AgentWork {
  return new AgentWork({ url: FAKE_CONNECTOR_URL, token: FAKE_CONNECTOR_TOKEN, agent: "claude", callbackUrl: FAKE_ENGINE_URL, timeoutMs: 180_000 }, connector.fetch, {
    pollMs: 20,
    graceMs: 0,
    settleMs: 300,
    maxMissedReads: 2,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 5))),
  });
}

function definition(connector: FakeConnector) {
  return createPracticeDefinition({ makers: [createAgentPracticeMaker({ work: agentWork(connector) })] });
}

function context(sources = [source()], checkpoint = memoryCheckpoint()): EngineContext<PracticeSettings> {
  return {
    jobId: "job-practice-1",
    node: { id: "node-1", type: "practice", title: "Motion", prompt: "", settings: PRACTICE_DEFAULTS },
    sources,
    assumes: [],
    inputs: [],
    services: { assets: new AssetStore(new FakeR2Bucket()), usage: new InMemoryUsageSink(), fetch: async () => new Response(null), now: () => "2026-12-31T09:00:00.000Z", checkpoint, progress: () => undefined },
  };
}

const speed = { name: "Speed", detail: "The distance covered in a unit of time.", group: "Motion", cites: [{ passage: "P1", quote: "the distance covered in a unit of time" }], method: [{ passage: "P1", quote: "divide the distance by the time taken" }] };
const acceleration = { name: "Acceleration", detail: "How quickly speed changes.", group: "Motion", cites: [{ passage: "P2", quote: "Acceleration is how quickly speed changes" }] };
const velocity = { name: "Velocity", detail: "Speed with a direction.", group: "motion", cites: [{ passage: "P3", quote: "velocity also has a direction" }] };
const needs = { from: "Speed", to: "Acceleration", type: "prerequisite-of", reason: "Acceleration is a change in speed.", cites: [{ passage: "P2", quote: "speed has to be understood first" }] };
const contrast = { from: "Speed", to: "Velocity", type: "contrasts-with", reason: "Velocity has a direction and speed does not.", cites: [{ passage: "P3", quote: "Unlike speed, velocity also has a direction" }] };

const passages = buildPassages([source()]);
const checks: CheckWork = { passages, byLabel: new Map(passages.map((passage) => [passage.label, passage])) };

function kept(input: Record<string, unknown>, id: string, others: Omit<PracticeConcept, "position">[] = []) {
  const checked = checkConcept(input, checks, others);
  if ("problems" in checked) throw new Error(checked.problems.join("\n"));
  return { ...checked.concept, id };
}
const problemsOf = (checked: object): string => ("problems" in checked ? (checked.problems as string[]).join("\n") : "");

beforeEach(() => forgetAgentStatus());

describe("the practice shape in the registry", () => {
  it("registers last, with its own words", () => {
    const registry = createDefaultRegistry({ practice: { makers: [createAgentPracticeMaker({ work: agentWork(new FakeConnector(async () => ({ ok: true }))) })] } });
    expect(registry.views().at(-1)).toMatchObject({ id: "practice", label: "practice", plural: "practices", colorSlot: 6, icon: "layers" });
    expect(registry.descriptor("practice")!.settings.map((field) => field.key)).toEqual(["batchesPerVisit", "agent"]);
    expect(registry.descriptor("practice")).toMatchObject({ defaults: { batchesPerVisit: 3 }, settings: [{ group: "Study pace" }, {}] });
  });

  it("is not ready, and says why, when no agent is connected", () => {
    const registry = createDefaultRegistry();
    expect(registry.ready()).not.toContain("practice");
    expect(registry.problem("practice")).toMatch(/your own agent/);
  });

  it("takes who makes it and how many rounds a visit has as settings", () => {
    expect(parsePracticeSettings(undefined)).toEqual({ ok: true, settings: { batchesPerVisit: 3 } });
    expect(parsePracticeSettings({ agent: "agent:codex:gpt-5", effort: "high" })).toEqual({ ok: true, settings: { batchesPerVisit: 3, agent: "agent:codex:gpt-5", effort: "high" } });
    for (const batchesPerVisit of [0, 1, 20]) expect(parsePracticeSettings({ batchesPerVisit })).toEqual({ ok: true, settings: { batchesPerVisit } });
    for (const batchesPerVisit of [-1, 21, 1.5, "3", null]) expect(parsePracticeSettings({ batchesPerVisit })).toMatchObject({ ok: false, issues: [{ path: "$.batchesPerVisit" }] });
    expect(parsePracticeSettings({ concepts: 12 })).toMatchObject({ ok: false, issues: [{ code: "unknown_key" }] });
  });
});

describe("the types of link", () => {
  it("each say how they read, when they fit and which levels they suit", () => {
    expect(new Set(linkTypes().map((type) => type.id)).size).toBe(linkTypes().length);
    for (const type of linkTypes()) {
      expect(type.label && type.when && type.asks, type.id).toBeTruthy();
      expect(type.levels.length, type.id).toBeGreaterThan(0);
      expect(type.levels.every((level) => level >= 2 && level <= 5), type.id).toBe(true);
    }
    expect(linkType("nothing")).toBeUndefined();
  });

  it("finds the same link again, either way round only when the type has no direction", () => {
    expect(sameLink({ from: "a", to: "b", type: "contrasts-with" }, { from: "b", to: "a", type: "contrasts-with" })).toBe(true);
    expect(sameLink({ from: "a", to: "b", type: "causes" }, { from: "b", to: "a", type: "causes" })).toBe(false);
    expect(sameLink({ from: "a", to: "b", type: "causes" }, { from: "a", to: "b", type: "part-of" })).toBe(false);
  });

  it("finds a loop however long, following only links of the same type", () => {
    const chain = [{ from: "a", to: "b", type: "prerequisite-of" }, { from: "b", to: "c", type: "prerequisite-of" }];
    expect(loopWith({ from: "c", to: "a", type: "prerequisite-of" }, chain)).toEqual(["c", "a", "b", "c"]);
    expect(loopWith({ from: "a", to: "c", type: "prerequisite-of" }, chain)).toBeUndefined();
    expect(loopWith({ from: "c", to: "a", type: "causes" }, chain)).toBeUndefined();
  });
});

describe("what the checks refuse", () => {
  const concepts = [kept(speed, "c1"), kept(acceleration, "c2"), kept(velocity, "c3")];
  const link = (input: Record<string, unknown>, others: PracticeLink[] = []) => checkLink(input, checks, concepts, others);
  const first = link(needs) as { link: PracticeLink };

  it("a quote that is not in the passage, on a concept, a method or a link", () => {
    const wrong = [{ passage: "P1", quote: "speed is a vector" }];
    expect(problemsOf(checkConcept({ ...speed, cites: wrong }, checks, []))).toContain("cites[0].quote: not word for word in P1");
    expect(problemsOf(checkConcept({ ...speed, method: wrong }, checks, []))).toContain("method[0].quote: not word for word in P1");
    expect(problemsOf(link({ ...needs, cites: wrong }))).toContain("not word for word in P1");
    expect(problemsOf(checkConcept({ ...speed, cites: [{ passage: "P9", quote: "x" }] }, checks, []))).toContain("its passages are P1–P3");
    expect(problemsOf(link({ ...needs, cites: [] }))).toContain("name the passages it rests on");
  });

  it("the same concept twice, whatever its capitals", () => {
    expect(problemsOf(checkConcept({ ...speed, name: "SPEED" }, checks, concepts))).toContain('"Speed" is already here as c1');
  });

  it("a link to nothing, to itself, of no known type, or already there", () => {
    expect(problemsOf(link({ ...needs, to: "Momentum" }))).toContain('there is no concept "Momentum"');
    expect(problemsOf(link({ ...needs, to: "c1" }))).toContain("not linked to itself");
    expect(problemsOf(link({ ...needs, type: "follows" }))).toContain("is not a type of link; they are prerequisite-of");
    expect(problemsOf(link(needs, [{ ...first.link, id: "l1" }]))).toContain('l1 already says "Speed" is needed for "Acceleration"');
  });

  it("a loop of what comes before what, naming it", () => {
    expect(problemsOf(link({ ...needs, from: "c2", to: "c1" }, [{ ...first.link, id: "l1" }]))).toContain('"Acceleration" is needed for "Speed" is needed for "Acceleration"');
  });

  it("words the reader could not follow, and words too long", () => {
    expect(problemsOf(checkConcept({ ...speed, detail: "As P1 says, distance over time." }, checks, []))).toContain("the reader never sees passages");
    expect(problemsOf(checkConcept({ ...speed, name: "x".repeat(PRACTICE_LIMITS.name + 1) }, checks, []))).toContain("81 characters is more than it holds (80)");
  });

  it("tells, without refusing, what the sources do not contain", () => {
    const checked = checkConcept({ ...speed, detail: "Distance in a unit of time, such as 340 metres in a second." }, checks, []);
    expect("notes" in checked && checked.notes.join()).toContain("do not contain 340");
  });

  it("gives exercises only to a concept whose method is cited, and keeps one spelling of a group", () => {
    expect(concepts.map((concept) => concept.tracks)).toEqual([["theory", "exercises"], ["theory"], ["theory"]]);
    expect(kept(velocity, "c3", concepts.slice(0, 2)).group).toBe("Motion");
  });

  it("checks a whole inventory again as it was kept", () => {
    expect(checkInventory(checks, { title: "Motion", concepts, links: [{ ...first.link, id: "l1" }] })).toEqual([]);
    expect(checkInventory(checks, { title: "", concepts: [], links: [] }).map((issue) => issue.path)).toEqual(["title", "concepts"]);
  });
});

describe("an inventory made by the person's agent", () => {
  it("is written through tools that answer, kept in the sources' order, with a cite on everything", async () => {
    const answers: Record<string, { text: string; isError?: boolean }> = {};
    const connector = new FakeConnector(async (agent) => {
      expect((await agent.call("read_skill", { path: "practice" })).text).toContain("What a concept is");
      answers.early = await agent.call("finish_inventory", { title: "Motion", about: "Speed and what builds on it." });
      answers.mixed = await agent.call("write_concepts", { concepts: [acceleration, { ...speed, cites: [] }] });
      answers.none = await agent.call("write_concepts", { concepts: [{ ...speed, cites: [] }] });
      await agent.call("write_concepts", { concepts: [speed, velocity] });
      answers.links = await agent.call("link_concepts", { links: [needs, contrast, { ...contrast, from: "Velocity", to: "Speed" }] });
      answers.changed = await agent.call("write_concepts", { concepts: [{ ...velocity, id: "c3", detail: "Speed in a given direction." }] });
      answers.read = await agent.call("read_inventory", {});
      await agent.call("finish_inventory", { title: "Motion", about: "Speed and what builds on it." });
      answers.finish = await agent.call("finish_inventory", { title: "Motion", about: "Speed and what builds on it." });
      return { ok: true };
    });
    const result = await runEngine(definition(connector), context());

    expect(answers.early).toMatchObject({ isError: true });
    expect(answers.early!.text).toContain("there are no concepts yet");
    // What is good in a list is kept, and the rest comes back with why.
    expect(answers.mixed!.isError).toBeFalsy();
    expect(answers.mixed!.text).toContain("- c1: Acceleration");
    expect(answers.mixed!.text).toContain("concepts[1] (Speed): cites: name the passages");
    expect(answers.none!.isError).toBe(true);
    expect(answers.links!.text).toContain('l1: "Speed" is needed for "Acceleration"');
    expect(answers.links!.text).toContain('links[2]: l2 already says "Velocity" contrasts with "Speed"');
    expect(answers.read!.text).toContain("3 concepts and 2 links.");
    expect(answers.read!.text).toContain('Method: P1: "To find the speed, divide the distance by the time taken."');
    expect(answers.finish!.text).toContain("The inventory is finished and kept");

    expect(result.report.valid).toBe(true);
    const practice = result.output.payload;
    expect(practice.concepts.map((concept) => [concept.position, concept.name, concept.id, concept.active])).toEqual([[1, "Speed", "c2", true], [2, "Acceleration", "c1", true], [3, "Velocity", "c3", true]]);
    expect(practice.concepts[2]!.detail).toBe("Speed in a given direction.");
    expect(practice.links.map((link) => [link.from, link.type, link.to])).toEqual([["c2", "prerequisite-of", "c1"], ["c2", "contrasts-with", "c3"]]);
    expect(practice.linkTypes).toEqual([{ id: "prerequisite-of", label: "is needed for", directed: true }, { id: "contrasts-with", label: "contrasts with", directed: false }]);
    expect(result.output.citations.map((cite) => cite.anchor)).toEqual(["concepts[0]", "concepts[0].method", "concepts[1]", "concepts[2]", "links[0]", "links[1]"]);
    const made = definition(connector);
    expect(made.describeMade!(practice, PRACTICE_DEFAULTS)).toEqual(["3 concepts", "2 links"]);
    expect(made.size!(practice)).toEqual({ count: 3, unit: "concepts" });
    expect(made.glimpse!(practice)).toEqual({ text: "Speed, Acceleration, Velocity" });
  });

  it("says what is not covered, not linked and too vague when it is read back", async () => {
    let read = "";
    const connector = new FakeConnector(async (agent) => {
      await agent.call("write_concepts", { concepts: [speed, acceleration, velocity] });
      await agent.call("link_concepts", { links: [{ ...needs, type: "related" }] });
      read = (await agent.call("read_inventory")).text;
      return { ok: true };
    });
    await runEngine(definition(connector), context([source(), source("src-2", "Forces notes", ["A force is a push or a pull."])])).catch(() => undefined);
    expect(read).toContain('No concept cites: "Forces notes".');
    expect(read).toContain("With no link: c3.");
    expect(1).toBeGreaterThan(MAX_RELATED_SHARE);
    expect(read).toContain('1 of 1 links are "related", which says least');
  });

  it("removes a concept with its links", async () => {
    let removed = "";
    let missing: { isError?: boolean } = {};
    const connector = new FakeConnector(async (agent) => {
      await agent.call("write_concepts", { concepts: [speed, acceleration] });
      await agent.call("link_concepts", { links: [needs] });
      removed = (await agent.call("remove_from_inventory", { id: "c2" })).text;
      missing = await agent.call("remove_from_inventory", { id: "c2" });
      await agent.call("finish_inventory", { title: "Motion", about: "Speed." });
      await agent.call("finish_inventory", { title: "Motion", about: "Speed." });
      return { ok: true };
    });
    const result = await runEngine(definition(connector), context());
    expect(removed).toBe("Removed, with its links l1. The inventory has 1 concept and 0 links.");
    expect(missing.isError).toBe(true);
    expect(result.output.payload.links).toEqual([]);
  });

  it("refuses what is past a limit with a message, and drops nothing", async () => {
    const many = Array.from({ length: PRACTICE_LIMITS.concepts + 1 }, (_, index) => ({ ...speed, name: `Idea number ${index + 1}` }));
    let answer = "";
    const connector = new FakeConnector(async (agent) => {
      answer = (await agent.call("write_concepts", { concepts: many })).text;
      // What may be missing is said a part at a time, and never twice.
      for (let asks = 0; asks < 20 && (await agent.call("finish_inventory", { title: "Motion", about: "Many ideas." })).isError; asks++);
      return { ok: true };
    });
    const result = await runEngine(definition(connector), context());
    expect(answer).toContain(`concepts[${PRACTICE_LIMITS.concepts}] (Idea number ${PRACTICE_LIMITS.concepts + 1}): the inventory has ${PRACTICE_LIMITS.concepts} concepts, the most it holds`);
    expect(result.output.payload.concepts).toHaveLength(PRACTICE_LIMITS.concepts);
  });

  it("is not kept when the agent stops half way, and the next try carries on from what was written", async () => {
    const checkpoint = memoryCheckpoint();
    const stops = new FakeConnector(async (agent) => {
      await agent.call("write_concepts", { concepts: [speed] });
      return { ok: true };
    });
    await expect(runEngine(definition(stops), context([source()], checkpoint))).rejects.toThrow(/without finishing the concepts/);
    let read = "";
    const goesOn = new FakeConnector(async (agent) => {
      read = (await agent.call("read_inventory")).text;
      await agent.call("finish_inventory", { title: "Motion", about: "Speed." });
      await agent.call("finish_inventory", { title: "Motion", about: "Speed." });
      return { ok: true };
    });
    const result = await runEngine(definition(goesOn), context([source()], checkpoint));
    expect(read).toContain("c1 · Speed");
    expect(result.output.payload.concepts).toHaveLength(1);
  });
});

describe("what an inventory may be missing", () => {
  const concept = (id: string, name: string, group = "Motion", detail = "What it is.") => ({ id, name, group, detail });

  it("is a base idea that others only mention or join to something", () => {
    const concepts = [concept("c1", "Speed and distance"), concept("c2", "Average speed"), concept("c3", "Acceleration", "Motion", "How quickly speeds change.")];
    expect(baseWords(concepts)).toEqual([{ word: "speed", concepts: 3 }]);
    expect(baseWords([...concepts, concept("c4", "Speed")])).toEqual([]);
  });

  it("is the idea a topic is named after, whatever its plural and accents", () => {
    const concepts = [concept("c1", "Ohm's law", "Résistances"), concept("c2", "Volt", "Unit (SI)")];
    expect(topicsWithoutTheirIdea(concepts)).toEqual([{ group: "Résistances", words: ["résistances"] }, { group: "Unit (SI)", words: ["unit"] }]);
    expect(topicsWithoutTheirIdea([...concepts, concept("c3", "Resistance (R)", "Résistances"), concept("c4", "Unit", "Unit (SI)")])).toEqual([]);
  });

  it("is a term the sources keep using, such as the other half of a pair", () => {
    const texts = ["Average speed is one thing.", "Instant speed is another.", "The instant speed, again.", "Instant speeds vary.", "An instant speed: now.", "Instant speed at last.", "Four words here only, four words here only."].map((text) => ({ text }));
    expect(repeatedTerms([{ name: "Average speed" }], texts)).toEqual([{ term: "instant speed", passages: 4 }]);
    expect(repeatedTerms([{ name: "Average speed" }, { name: "Instant speed" }], texts)).toEqual([]);
    expect(repeatedTerms([{ name: "Mass" }], texts)).toEqual([]);
  });

  it("is a link for a concept with none, with where the sources name it beside another", () => {
    const concepts = [concept("c1", "Speed"), concept("c2", "Acceleration"), concept("c3", "Velocity")];
    const found = reviewInventory({ concepts, links: [{ from: "c1", to: "c2" }] }, passages);
    expect(found.filter((finding) => finding.kind === "alone").map((finding) => finding.text)).toEqual(['c3 "Velocity": in one sentence with c1 "Speed" (P3)']);
    expect(reviewInventory({ concepts, links: [{ from: "c1", to: "c2" }] }, passages, found.map((finding) => finding.key))).toEqual([]);
  });

  it("is what joins separate groups of links", () => {
    const concepts = ["A", "B", "C", "D", "E", "F"].map((name, index) => concept(`c${index + 1}`, name));
    const links = [{ from: "c1", to: "c2" }, { from: "c4", to: "c3" }, { from: "c4", to: "c5" }];
    expect(linkedGroups(concepts, links).map((group) => group.map((entry) => entry.id))).toEqual([["c3", "c4", "c5"], ["c1", "c2"]]);
    expect(reviewInventory({ concepts, links }, []).find((finding) => finding.kind === "groups")!.text).toContain('3 around c4 "D"');
  });

  it("is a shorter name, or two concepts where one joins two", () => {
    expect(nameNotes("Average speed (v)")).toEqual([]);
    expect(nameNotes("How to work out the speed").join()).toContain("has 6 words");
    expect(nameNotes("Speed and distance").join()).toContain("joins several things");
    const checked = checkConcept({ ...speed, name: "Speed and distance" }, checks, []);
    expect("notes" in checked && checked.notes.join()).toContain("joins several things");
  });

  it("is said before it is finished, once, and the agent decides", async () => {
    const answers: { text: string; isError?: boolean }[] = [];
    const finish = { title: "Motion", about: "Speed." };
    const connector = new FakeConnector(async (agent) => {
      await agent.call("write_concepts", { concepts: [acceleration, velocity] });
      answers.push(await agent.call("finish_inventory", finish));
      await agent.call("write_concepts", { concepts: [speed] });
      await agent.call("link_concepts", { links: [needs, contrast] });
      answers.push(await agent.call("finish_inventory", finish));
      return { ok: true };
    });
    const result = await runEngine(definition(connector), context());
    expect(answers[0]!.isError).toBe(true);
    expect(answers[0]!.text).toContain('"Motion" (motion)');
    expect(answers[0]!.text).toContain("These concepts have no link");
    expect(answers[1]!.text).toContain("The inventory is finished and kept");
    expect(result.output.payload.concepts.map((entry) => entry.name)).toContain("Speed");
  });

  it("can be seen in a long inventory, which is read back as names and then a topic at a time", async () => {
    const many = Array.from({ length: 200 }, (_, index) => ({ ...velocity, name: `Idea ${index + 1}`, group: index < 100 ? "First" : "Second" }));
    const reads: { text: string; isError?: boolean }[] = [];
    const connector = new FakeConnector(async (agent) => {
      await agent.call("write_concepts", { concepts: many });
      for (const input of [{}, { group: "second" }, { group: "Third" }]) reads.push(await agent.call("read_inventory", input));
      return { ok: true };
    });
    await runEngine(definition(connector), context()).catch(() => undefined);
    expect(reads[0]!.text.length).toBeLessThan(16_000);
    expect(reads[0]!.text).toContain("- c200 · Idea 200");
    expect(reads[0]!.text).not.toContain("Cites:");
    expect(reads[1]!.text).toContain("- c101 · Idea 101: Speed with a direction.\n  Cites: P3");
    expect(reads[1]!.text).not.toContain("- c1 ·");
    expect(reads[2]).toMatchObject({ isError: true });
  });
});

function made(): PracticePayload {
  const concepts = [kept(speed, "c1"), kept(acceleration, "c2"), kept(velocity, "c3")].map((concept, index) => ({ ...concept, position: index + 1 }));
  const link = (input: Record<string, unknown>, id: string) => ({ ...(checkLink(input, checks, concepts, []) as { link: PracticeLink }).link, id });
  return { schemaVersion: 1, title: "Motion", about: "Speed and what builds on it.", concepts, links: [link(needs, "l1"), link(contrast, "l2")], linkTypes: [{ id: "prerequisite-of", label: "is needed for", directed: true }, { id: "contrasts-with", label: "contrasts with", directed: false }] };
}

describe("a practice changed by hand", () => {
  it("turns off only what was sent, and a link counts as off with either concept", () => {
    const practice = made();
    const answer = editPractice(practice, { concepts: [{ id: "c2", active: false }] }, "2026-12-31T10:00:00.000Z");
    if (!answer.ok) throw new Error(answer.problems.join());
    expect(answer.payload.concepts.map((concept) => concept.active)).toEqual([true, false, true]);
    expect(answer.payload.links.map((link) => [link.active, linkIsOn(link, answer.payload.concepts)])).toEqual([[true, false], [true, true]]);
    expect(answer.payload.editedAt).toBe("2026-12-31T10:00:00.000Z");
    const back = editPractice(answer.payload, { concepts: [{ id: "c2", active: true }] }, "t");
    expect(back.ok && back.payload.concepts).toEqual(practice.concepts);
  });

  it("gives a concept the person's words, and its links go with it", () => {
    const practice = made();
    const answer = editPractice(practice, { concepts: [{ id: "c1", name: " Average\n speed ", group: "MOTION", cites: [], tracks: [] }] }, "t");
    if (!answer.ok) throw new Error(answer.problems.join());
    expect(answer.payload.concepts[0]).toEqual({ ...practice.concepts[0], name: "Average speed", made: { name: "Speed", detail: "The distance covered in a unit of time.", group: "Motion" } });
    expect(answer.payload.links).toEqual(practice.links);
    expect(practiceAnchor(answer.payload, { link: "l1" })!.label).toContain("Average speed is needed for");
    expect(practiceAnchor(answer.payload, { concept: "c1" })!.facts[0]).toContain('the maker wrote, in the group "Motion": "Speed: ');
    // Changed again, it still goes back to the maker's words; typing those back does the same.
    const again = editPractice(answer.payload, { concepts: [{ id: "c1", name: "Pace", group: "Rates" }] }, "t");
    expect(again.ok && again.payload.concepts[0]!.made!.name).toBe("Speed");
    for (const change of [{ putBack: true }, { name: "Speed", group: "Motion" }]) {
      const back = editPractice((again as { payload: PracticePayload }).payload, { concepts: [{ id: "c1", ...change }] }, "t");
      expect(back.ok && back.payload.concepts).toEqual(practice.concepts);
    }
  });

  it("drops what was judged of a sentence while it is the person's own, and not for a new name", () => {
    const practice = made();
    practice.concepts[0]!.cites[0]!.support = { verdict: "supports" };
    practice.concepts[0]!.method![0]!.support = { verdict: "partly", reason: "No unit is given." };
    const renamed = editPractice(practice, { concepts: [{ id: "c1", name: "Pace" }] }, "t");
    expect(renamed.ok && renamed.payload.concepts[0]!.cites[0]!.support).toEqual({ verdict: "supports" });
    const reworded = editPractice(practice, { concepts: [{ id: "c1", detail: "How fast a thing goes." }] }, "t");
    if (!reworded.ok) throw new Error(reworded.problems.join());
    expect([...reworded.payload.concepts[0]!.cites, ...reworded.payload.concepts[0]!.method!].every((cite) => cite.support === undefined)).toBe(true);
    const back = editPractice(reworded.payload, { concepts: [{ id: "c1", putBack: true }] }, "t");
    expect(back.ok && back.payload.concepts).toEqual(practice.concepts);
  });

  it("refuses words that are empty, too long or another concept's name, and keeps nothing of them", () => {
    const refused = (change: Record<string, unknown>) => {
      const answer = editPractice(made(), { concepts: [{ id: "c1", ...change }] }, "t");
      return answer.ok ? [] : answer.problems;
    };
    expect(refused({ name: "  " })).toEqual(["Write the name."]);
    expect(refused({ detail: "x".repeat(PRACTICE_LIMITS.detail + 1) })).toEqual(["The description has 401 characters; it holds 400."]);
    expect(refused({ name: "velocity" })).toEqual(['There is already a concept named "velocity".']);
    const taken = editPractice(made(), { concepts: [{ id: "c1", name: "Pace" }, { id: "c3", name: "Speed" }] }, "t");
    expect(taken.ok).toBe(true);
    const back = editPractice((taken as { payload: PracticePayload }).payload, { concepts: [{ id: "c1", putBack: true }] }, "t");
    expect(back).toEqual({ ok: false, problems: ['There is already a concept named "Speed".'] });
  });

  it("changes nothing of a link but on and off, whatever else is sent", () => {
    const answer = editPractice(made(), { links: [{ id: "l1", active: false, reason: "Mine.", cites: [] }] }, "t");
    expect(answer.ok && answer.payload.links[0]).toEqual({ ...made().links[0], active: false });
  });

  it("refuses what it cannot read, in plain sentences", () => {
    const refused = editPractice(made(), { concepts: [{ id: "c9", active: false }, { id: "c1" }], links: "all" }, "t");
    expect(refused).toEqual({ ok: false, problems: ['There is no concept "c9" here.', 'Say what to change on the concept "c1".', "Send the links as a list."] });
    expect(editPractice(made(), {}, "t").ok).toBe(false);
  });

  it("is kept through the route any format changed by hand shares", async () => {
    const engine = createTestEngine({ registry: new FormatRegistry().register(createPracticeDefinition()) });
    const output = await engine.deps.repos.outputs.create({ ownerId: await ownerIdForToken(CLIENT_TOKEN), type: "practice", schemaVersion: 1, title: "Motion", payload: made(), citations: [] });
    const response = await handleRequest(authed(`/v1/outputs/${output.id}/payload`, { method: "PUT", body: { links: [{ id: "l2", active: false }] } }), engine.deps);
    expect(response.status).toBe(200);
    const body = await bodyOf(response);
    expect(body.output.payload.links.map((link: PracticeLink) => link.active)).toEqual([true, false]);
    expect(body.output.citations).toHaveLength(6);
  });
});

describe("a spot of a practice in words", () => {
  it("is the open concept with its links, or the open link with its reason", () => {
    const concept = practiceAnchor(made(), { concept: "c1" })!;
    expect(concept.label).toBe('at "Speed"');
    expect(concept.facts.join("\n")).toContain("Speed is needed for Acceleration: Acceleration is a change in speed.");
    const link = practiceAnchor(made(), { link: "l2" })!;
    expect(link.label).toBe('at the link "Speed contrasts with Velocity"');
    expect(link.facts[0]).toContain("Velocity has a direction and speed does not.");
    expect(practiceAnchor(made(), { concept: "c9" })).toBeUndefined();
    expect(practiceAnchor(made(), 3)).toBeUndefined();
  });
});
