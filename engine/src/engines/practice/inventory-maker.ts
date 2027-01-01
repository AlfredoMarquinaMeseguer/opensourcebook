/**
 * Makes a practice's inventory with the person's own agent
 * (engine/docs/practice.md): one turn of their agent through the connector
 * on their computer, with Open Sourcebook's tools for this item
 * (chat/agent/work.ts). It reads the sources and writes down the concepts
 * they teach and how those connect, each tied to the passages it rests on.
 * Every check is the writing tool's answer: a quote not word for word in
 * its passage, a concept written twice, a link to nothing, a loop of what
 * comes before what, anything past a limit. What may be missing (a base idea
 * with no concept, a concept with no link) is said before it is finished,
 * once each, for the agent to judge (review.ts). What makes a good inventory is
 * a skill it reads (skills/practice); how many concepts there are comes
 * from the sources.
 *
 *   plan      no call: the passages are checked.
 *   generate  one turn of the agent; what it writes is kept on the job, so
 *             a retry carries on from what was written and checked.
 *   validate  the same checks in code over the whole inventory.
 *   repair    once: what failed goes back to the agent, which fixes it.
 *   produce   nothing more to make: the page is drawn from the payload.
 */
import { agentProblemHeard, nextTurnNumber, recordWorkUsage, workFailure, workTurnId, type AgentWork, type WorkTool } from "../../chat/agent/work";
import { outlineOf, sourceTools, type SourceWork } from "../../chat/agent/work-tools";
import { packsNote } from "../../chat/agent/work-skills";
import type { JsonSchema } from "../../chat/agent/tools";
import { JobFailure } from "../../jobs/lifecycle";
import { beyondSources } from "../../sources/beyond";
import { buildPassages, cutNotes, normalizeText, promptLabelLeaks, quoteInPassage, sentenceSpot, type Passage } from "../../sources/passages";
import type { EngineContext, EngineOutput, JsonValue, OutputEngine, ValidationIssue, ValidationReport } from "../../studio/types";
import { workPickFor } from "../agent-fields";
import { checkMadeCites, madeCite, passageOf, supportProblems, type ChecksCites, type MadeCite } from "../cite-support";
import type { ItemMaker } from "../makers";
import { PipelineError } from "../retry";
import { MAX_RELATED_SHARE, PRACTICE_LIMITS, PRACTICE_SCHEMA_VERSION, practiceCitations, type PracticeCite, type PracticeConcept, type PracticeLink, type PracticePayload } from "./contract";
import { loopWith, sameLink } from "./graph/graph";
import { FALLBACK_LINK_TYPE, linkType, linkTypes } from "./graph/link-types";
import { linkedGroups, nameNotes, renderFindings, reviewInventory } from "./review";
import type { PracticeSettings } from "./settings";

export const AGENT_PRACTICE_MAKER_ID = "agent";

export interface AgentPracticeMakerOptions {
  work: AgentWork;
  /** Whether the person turned on checking that cites support what they are cited for. */
  checksCites?: ChecksCites;
}

type DraftConcept = Omit<PracticeConcept, "position">;

/** What the agent has written so far, kept on the job after every change. */
export interface InventoryDraft {
  title?: string;
  about?: string;
  concepts: DraftConcept[];
  links: PracticeLink[];
  finished: boolean;
  /** What may be missing that the agent was already asked to look at: each is said once. */
  told?: string[];
}

/** What the checks need to know of an item. */
export type CheckWork = Pick<InventoryWork, "passages" | "byLabel">;

export interface InventoryWork extends SourceWork {
  byLabel: Map<string, Passage>;
  draft: InventoryDraft;
  save(): Promise<void>;
  progress(): number;
}

type Blueprint = Record<string, never>;

const DRAFT_KEY = "agent:practice";
const TURNS_KEY = "agent:turns";
/** An inventory longer than this is read back in parts: a longer answer may not reach the agent whole. */
const READ_MAX_CHARS = 16_000;

export function createAgentPracticeMaker(options: AgentPracticeMakerOptions): ItemMaker<PracticeSettings, Blueprint, PracticePayload> {
  const problem = () => agentProblemHeard(options.work.heard());
  return {
    id: AGENT_PRACTICE_MAKER_ID,
    label: "Your agent",
    usesAgent: true,
    description: "Your own agent finds the concepts your sources teach and how they connect, on this computer, each tied to the passages it rests on, and Open Sourcebook checks every quote. No model cost to Open Sourcebook. Needs the connector.",
    engine: new AgentInventoryEngine(options),
    maxRepairRounds: 1,
    estimateCost: (input) => (input.sourceCount === 0 || input.sourceChars === 0 ? { usd: 0, basis: "no source text to find concepts in" } : { usd: 0, basis: "made by your own agent: no model cost to Open Sourcebook" }),
    ready: () => (options.work.heard() ? problem() === undefined : undefined),
    issues: () => {
      const why = problem();
      return why ? [`your agent makes it, and ${why}: start it`] : [];
    },
    status: async () => {
      const status = await options.work.status();
      const why = agentProblemHeard(status);
      const agent = status.agent ? { id: status.agent.id, label: status.agent.label, ...(status.model ? { model: status.model } : {}) } : undefined;
      return why ? { available: false, problem: `Your agent makes it, and ${why}.`, ...(agent ? { agent } : {}) } : { available: true, ...(agent ? { agent } : {}) };
    },
  };
}

class AgentInventoryEngine implements OutputEngine<PracticeSettings, Blueprint, PracticePayload> {
  readonly type = "practice";
  readonly schemaVersion = PRACTICE_SCHEMA_VERSION;

  constructor(private readonly options: AgentPracticeMakerOptions) {}

  async plan(ctx: EngineContext<PracticeSettings>): Promise<Blueprint> {
    requirePassages(ctx);
    await ctx.services.progress({ stage: "planning", progress: 0.02, step: "Getting the sources ready for your agent" });
    return {};
  }

  async generate(ctx: EngineContext<PracticeSettings>): Promise<EngineOutput<PracticePayload>> {
    const work = this.workFor(ctx);
    if (!work.draft.finished) await this.turn(ctx, work, writePrompt(ctx, work));
    return output(ctx, work);
  }

  async validate(ctx: EngineContext<PracticeSettings>, made: EngineOutput<PracticePayload>): Promise<ValidationReport> {
    const work = this.workFor(ctx);
    const { payload } = made;
    // Whether each quote supports its concept or link, when the person asked for it: told to the fix round, never blocking.
    const support = await checkMadeCites(ctx, { work: this.options.work, agent: this.options.work.agent, checksCites: this.options.checksCites, pick: () => workPickFor(ctx) }, inventoryCites(payload, work.passages));
    const issues = [...checkInventory(work, payload), ...support.issues];
    return { valid: !issues.some((entry) => entry.severity === "error"), issues, ...(support.revise ? { revise: true } : {}) };
  }

  async repair(ctx: EngineContext<PracticeSettings>, _made: EngineOutput<PracticePayload>, validation: ValidationReport): Promise<EngineOutput<PracticePayload>> {
    const work = this.workFor(ctx);
    const problems = [...validation.issues.filter((entry) => entry.severity === "error").map((entry) => `${entry.path}: ${entry.message}`), ...supportProblems(validation.issues)];
    work.draft.finished = false;
    await work.save();
    await this.turn(ctx, work, [...itemParts(ctx, work), `You wrote this inventory (read_inventory shows it), and Open Sourcebook's last check of the whole found:\n${problems.map((line) => `- ${line}`).join("\n")}\nFix those, then call finish_inventory again.`].join("\n\n"));
    return output(ctx, work);
  }

  async produce(ctx: EngineContext<PracticeSettings>, made: EngineOutput<PracticePayload>): Promise<EngineOutput<PracticePayload>> {
    await ctx.services.progress({ stage: "produced", progress: 1, step: "Done" });
    return made;
  }

  private workFor(ctx: EngineContext<PracticeSettings>): InventoryWork {
    const passages = requirePassages(ctx);
    const work: InventoryWork = {
      passages,
      packs: ctx.project?.packs ?? [],
      byLabel: new Map(passages.map((passage) => [passage.label, passage])),
      draft: readDraft(ctx.services.checkpoint?.get(DRAFT_KEY)),
      save: async () => {
        await ctx.services.checkpoint?.put(DRAFT_KEY, work.draft as unknown as JsonValue);
      },
      // How far into the sources its concepts reach, then how linked they are: how many there will be is not known.
      progress: () => {
        const { concepts, links } = work.draft;
        const reached = Math.max(0, ...concepts.map((concept) => (firstPassage(concept, passages) + 1) / passages.length));
        return 0.08 + 0.5 * reached + 0.25 * Math.min(1, links.length / Math.max(1, concepts.length));
      },
    };
    return work;
  }

  private async turn(ctx: EngineContext<PracticeSettings>, work: InventoryWork, prompt: string): Promise<void> {
    const number = nextTurnNumber(ctx.services.checkpoint?.get(TURNS_KEY));
    await ctx.services.checkpoint?.put(TURNS_KEY, number);
    await ctx.services.progress({ stage: "writing", progress: work.progress(), step: work.draft.concepts.length ? "Asking your agent to carry on" : "Asking your agent to start" });
    const end = await this.options.work.run({
      turnId: workTurnId(ctx.jobId, number),
      target: { type: ctx.node.type, id: ctx.node.id },
      pick: await workPickFor(ctx),
      systemPrompt: SYSTEM_PROMPT,
      prompt,
      instructions: "Open Sourcebook's tools for writing down the concepts this item's sources teach and how they connect. Finish with finish_inventory.",
      tools: inventoryTools(),
      work,
      ...(ctx.services.signal ? { signal: ctx.services.signal } : {}),
      step: (label) => Promise.resolve(ctx.services.progress({ stage: "writing", progress: work.progress(), step: label })),
      heartbeat: () => Promise.resolve(ctx.services.progress({ stage: "writing", progress: work.progress() })),
    });
    await recordWorkUsage(ctx.services.usage, ctx.jobId, end, this.options.work.agent);
    if (work.draft.finished) return;
    if (end.outcome === "failed") throw workFailure(end, "practice");
    // An inventory with no finish may stop anywhere in the sources, and it is fixed once made: what was written stays on the job for a retry.
    throw new JobFailure("The agent ended its turn without finishing the concepts.", false, "agent_dropped");
  }
}

const SYSTEM_PROMPT = `You are making the inventory for one practice in Open Sourcebook, the notebook that turns a person's own sources into things to learn from. The inventory is the list of concepts the sources teach and the links between them. The questions the person is asked later are built on it and nothing can be added to it then, so what is missing here is never practised, and what is wrong here spoils every question built on it.

You work only through Open Sourcebook's tools: read the sources with outline_sources, read_passages and search_passages; write with write_concepts, link_concepts, remove_from_inventory and read_inventory; and say it is done with finish_inventory. You cannot see files, run commands or browse the web here.

Open Sourcebook's practice skill holds what makes a good inventory; read it (read_skill "practice") before you write, and the notebook skill on what the source says and what you add. Everything you write is checked as you send it, and the tool's answer says what to fix when something is wrong. When every source has been read and you have read the inventory back, call finish_inventory. It may first ask you to look at something again: do, call it again, and end your turn once it says the inventory is finished.`;

function writePrompt(ctx: EngineContext<PracticeSettings>, work: InventoryWork): string {
  const parts = itemParts(ctx, work);
  const { concepts, links } = work.draft;
  if (concepts.length > 0) parts.push(`You already wrote ${count(concepts.length, "concept")} and ${count(links.length, "link")} in an earlier turn, each checked and kept. Read them back with read_inventory and carry on from there.`);
  parts.push("Write the inventory.");
  return parts.join("\n\n");
}

function itemParts(ctx: EngineContext<PracticeSettings>, work: InventoryWork): string[] {
  const parts: string[] = [];
  if (ctx.project?.title) parts.push(`Project: ${ctx.project.title}`);
  const packs = packsNote(ctx.project?.packs ?? []);
  if (packs) parts.push(packs);
  parts.push(`Item: ${ctx.node.title.trim() || "a practice"}`);
  parts.push(ctx.node.prompt.trim() ? `Brief (what this practice is for and what it covers; it is not a source, so nothing in it is a fact until a passage says it):\n${ctx.node.prompt.trim()}` : "Brief: none. Cover everything the sources teach.");
  if (ctx.assumes.length > 0) parts.push(`The person has already been through these items of the plan:\n${ctx.assumes.map((prior) => `- ${prior.type} "${prior.title}": ${prior.summary}`).join("\n")}`);
  const cut = cutNotes(ctx.sources);
  if (cut.length > 0) parts.push(cut.join("\n"));
  parts.push(outlineOf(work.passages));
  return parts;
}

/** The tools for an inventory: the source tools, then the writing tools. */
export function inventoryTools(): WorkTool<InventoryWork>[] {
  return [...sourceTools<InventoryWork>(), writeConcepts, linkConcepts, removeFromInventory, readInventory, finishInventory];
}

const citesSchema = (about: string): JsonSchema => ({
  type: "array",
  description: `${about}, each {"passage":"P3","quote":"a few words copied exactly from that passage"} (at most ${PRACTICE_LIMITS.cites}).`,
  items: { type: "object", properties: { passage: { type: "string" }, quote: { type: "string" } }, required: ["passage", "quote"] },
});

const writeConcepts: WorkTool<InventoryWork> = {
  name: "write_concepts",
  description:
    "Adds concepts to the inventory, one or several at a time. Each has a name, a sentence saying what it is, the group (topic) it belongs to, and cites whose words are copied exactly from their passages. Give `method` as well when, and only when, the sources teach a way of working something out or carrying something out for it: that is what lets the person practise exercises on it. To change a concept you wrote, send it whole with its `id`. Each concept is checked on its own; the answer says which were kept, under which ids, and what is wrong with the others.",
  inputSchema: {
    type: "object",
    required: ["concepts"],
    additionalProperties: false,
    properties: {
      concepts: {
        type: "array",
        items: {
          type: "object",
          required: ["name", "detail", "group", "cites"],
          properties: {
            id: { type: "string", description: "Only to replace a concept you already wrote (c1, c2, …)." },
            name: { type: "string", description: `The shortest name people know it by, one idea only, usually one to four words (at most ${PRACTICE_LIMITS.name} characters). What it does or how it differs goes in the detail.` },
            detail: { type: "string", description: `What it is, in one sentence (at most ${PRACTICE_LIMITS.detail} characters).` },
            group: { type: "string", description: `The topic it belongs to, in the same words for every concept of that topic (at most ${PRACTICE_LIMITS.group} characters).` },
            cites: citesSchema("The passages that teach it"),
            method: citesSchema("The passages that teach how to do it, when the sources do: the steps, the formula and how it is used, a worked example"),
          },
        },
      },
    },
  },
  label: (_input, work) => (work.draft.concepts.length === 0 ? "Writing the first concepts" : `Writing concepts (${work.draft.concepts.length} so far)`),
  run: (input, work) =>
    writeEach(input.concepts, "concepts", work, (raw) => {
      const { draft } = work;
      const id = text(raw.id);
      const at = id ? draft.concepts.findIndex((concept) => concept.id === id) : draft.concepts.length;
      if (at < 0) return { problems: [`there is no concept "${id}"; read_inventory lists them.`] };
      if (!id && draft.concepts.length >= PRACTICE_LIMITS.concepts) return { problems: [`the inventory has ${PRACTICE_LIMITS.concepts} concepts, the most it holds. Join near ones, or remove the least important, to make room.`] };
      const checked = checkConcept(raw, work, draft.concepts.filter((_, index) => index !== at));
      if ("problems" in checked) return checked;
      const concept = { ...checked.concept, id: id ?? nextId("c", draft.concepts) };
      draft.concepts[at] = concept;
      return { kept: `${concept.id}: ${concept.name}`, notes: checked.notes };
    }),
};

const linkConcepts: WorkTool<InventoryWork> = {
  name: "link_concepts",
  description: `Adds links between concepts, one or several at a time. Each is read from \`from\` to \`to\`, with a type, a sentence saying why the two are connected, and cites whose words are copied exactly from the passages that connect them. The types:\n${linkTypes()
    .map((type) => `- ${type.id}: "<from> ${type.label} <to>", when ${type.when}${type.directed ? "" : " (reads the same both ways)"}`)
    .join("\n")}\nTo change a link you wrote, send it whole with its \`id\`. Each link is checked on its own; the answer says which were kept and what is wrong with the others.`,
  inputSchema: {
    type: "object",
    required: ["links"],
    additionalProperties: false,
    properties: {
      links: {
        type: "array",
        items: {
          type: "object",
          required: ["from", "to", "type", "reason", "cites"],
          properties: {
            id: { type: "string", description: "Only to replace a link you already wrote (l1, l2, …)." },
            from: { type: "string", description: "A concept's id, or its name." },
            to: { type: "string", description: "A concept's id, or its name." },
            type: { type: "string", enum: linkTypes().map((type) => type.id) },
            reason: { type: "string", description: `Why they are connected, in one sentence, as the sources say it (at most ${PRACTICE_LIMITS.reason} characters).` },
            cites: citesSchema("The passages that make the connection"),
          },
        },
      },
    },
  },
  label: (_input, work) => `Linking concepts (${count(work.draft.links.length, "link")} so far)`,
  run: (input, work) =>
    writeEach(input.links, "links", work, (raw) => {
      const { draft } = work;
      const id = text(raw.id);
      const at = id ? draft.links.findIndex((link) => link.id === id) : draft.links.length;
      if (at < 0) return { problems: [`there is no link "${id}"; read_inventory lists them.`] };
      if (!id && draft.links.length >= PRACTICE_LIMITS.links) return { problems: [`the inventory has ${PRACTICE_LIMITS.links} links, the most it holds. Remove the ones that say least to make room.`] };
      const checked = checkLink(raw, work, draft.concepts, draft.links.filter((_, index) => index !== at));
      if ("problems" in checked) return checked;
      const link = { ...checked.link, id: id ?? nextId("l", draft.links) };
      draft.links[at] = link;
      return { kept: `${link.id}: ${linkWords(link, draft.concepts)}`, notes: checked.notes };
    }),
};

const removeFromInventory: WorkTool<InventoryWork> = {
  name: "remove_from_inventory",
  description: "Removes one concept (c3) or one link (l5) you wrote. Removing a concept removes its links with it.",
  inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
  label: () => "Removing something from the inventory",
  async run(input, work) {
    const { draft } = work;
    const id = text(input.id) ?? "";
    const known = [...draft.concepts, ...draft.links].some((entry) => entry.id === id);
    if (!known) return { text: `There is no "${id}" in the inventory; read_inventory lists what there is.`, isError: true };
    const gone = draft.links.filter((link) => link.id === id || link.from === id || link.to === id);
    draft.concepts = draft.concepts.filter((concept) => concept.id !== id);
    draft.links = draft.links.filter((link) => !gone.includes(link));
    draft.finished = false;
    await work.save();
    const others = gone.filter((link) => link.id !== id).map((link) => link.id);
    return { text: `Removed${others.length > 0 ? `, with its links ${others.join(", ")}` : ""}. The inventory has ${count(draft.concepts.length, "concept")} and ${count(draft.links.length, "link")}.` };
  },
};

const readInventory: WorkTool<InventoryWork> = {
  name: "read_inventory",
  description: "Reads back the inventory as written so far: the concepts by group with their ids, cites and whether they have a method, then the links. It also says which sources no concept cites yet, which concepts have no link, and how many links use the type that says least. A long inventory comes as names and links only: give a `group` to read that topic whole.",
  inputSchema: { type: "object", properties: { group: { type: "string", description: "A topic, to read only its concepts and their links, whole." } }, additionalProperties: false },
  label: () => "Reading the inventory back",
  run(input, work) {
    const group = text(input.group);
    if (group && !work.draft.concepts.some((concept) => normalizeText(concept.group) === normalizeText(group))) {
      return { text: `There is no group "${group}"; the groups are ${[...new Set(work.draft.concepts.map((concept) => concept.group))].join(", ")}.`, isError: true };
    }
    return { text: renderInventory(work, group) };
  },
};

const finishInventory: WorkTool<InventoryWork> = {
  name: "finish_inventory",
  description: "Says the inventory is finished, with its title and what it covers. The whole is checked once more, and the answer may name what could be missing for you to look at again; each is said once, so call it again when you have. When it says the inventory is finished, it is kept and fixed, and you end your turn.",
  inputSchema: {
    type: "object",
    properties: { title: { type: "string", description: "What this practice is on, a few words." }, about: { type: "string", description: "What it covers, in a sentence, shown in lists." } },
    required: ["title", "about"],
    additionalProperties: false,
  },
  label: () => "Checking the whole inventory",
  async run(input, work) {
    const { draft } = work;
    const title = text(input.title);
    const about = text(input.about);
    if (title) draft.title = title.slice(0, PRACTICE_LIMITS.title);
    if (about) draft.about = about.slice(0, PRACTICE_LIMITS.about);
    await work.save();
    const errors = checkInventory(work, { title: draft.title ?? "", concepts: draft.concepts, links: draft.links });
    if (errors.length > 0) return { text: `Not finished. Fix this and call finish_inventory again:\n${errors.map((entry) => `- ${entry.path}: ${entry.message}`).join("\n")}`, isError: true };
    const findings = reviewInventory(draft, work.passages, draft.told);
    if (findings.length > 0) {
      draft.told = [...(draft.told ?? []), ...findings.map((finding) => finding.key)];
      await work.save();
      return { text: `Not finished yet. Look at this again:\n\n${renderFindings(findings)}\n\nThe sources decide: add what they teach, and leave what is right as it stands. Then call finish_inventory again; nothing here is asked twice.`, isError: true };
    }
    draft.finished = true;
    await work.save();
    return { text: `The inventory is finished and kept: "${draft.title}", ${count(draft.concepts.length, "concept")} and ${count(draft.links.length, "link")}. End your turn now.` };
  },
};

type Written = { kept: string; notes: string[] } | { problems: string[] };

/** Writes each entry of a list on its own: the good ones are kept, and the answer says what is wrong with the rest. */
async function writeEach(raw: unknown, word: string, work: InventoryWork, write: (entry: Record<string, unknown>) => Written): Promise<{ text: string; isError?: boolean }> {
  const entries = listOf(raw);
  if (entries.length === 0) return { text: `Send at least one in \`${word}\`.`, isError: true };
  const kept: string[] = [];
  const notes: string[] = [];
  const refused: string[] = [];
  entries.forEach((entry, index) => {
    const where = `${word}[${index}]${isRecord(entry) && text(entry.name) ? ` (${text(entry.name)})` : ""}`;
    const written: Written = isRecord(entry) ? write(entry) : { problems: ["send it as an object."] };
    if ("problems" in written) refused.push(...written.problems.map((problem) => `${where}: ${problem}`));
    else {
      kept.push(written.kept);
      notes.push(...written.notes.map((note) => `${where}: ${note}`));
    }
  });
  if (kept.length > 0) {
    work.draft.finished = false;
    await work.save();
  }
  const parts = [
    ...(kept.length > 0 ? [`Kept:\n${lines(kept)}`] : []),
    ...(notes.length > 0 ? [`To know:\n${lines(notes)}`] : []),
    ...(refused.length > 0 ? [`Not kept. Fix these and send only them again:\n${lines(refused)}`] : []),
    `The inventory has ${count(work.draft.concepts.length, "concept")} and ${count(work.draft.links.length, "link")}.`,
  ];
  return { text: parts.join("\n\n"), ...(kept.length === 0 ? { isError: true } : {}) };
}

/** One concept as the agent sent it, checked against the others there are. */
export function checkConcept(input: Record<string, unknown>, work: CheckWork, others: readonly DraftConcept[]): { concept: DraftConcept; notes: string[] } | { problems: string[] } {
  const problems: string[] = [];
  const name = words(input.name, "name", PRACTICE_LIMITS.name, work, problems);
  const detail = words(input.detail, "detail", PRACTICE_LIMITS.detail, work, problems);
  const group = words(input.group, "group", PRACTICE_LIMITS.group, work, problems);
  const twin = name && others.find((other) => normalizeText(other.name) === normalizeText(name));
  if (twin) problems.push(`name: "${twin.name}" is already here as ${twin.id}; one concept per idea. Change that one, or name what makes this one different.`);
  const cites = checkCites(input.cites, "cites", work, problems);
  const method = input.method === undefined || (Array.isArray(input.method) && input.method.length === 0) ? undefined : checkCites(input.method, "method", work, problems);
  if (problems.length > 0) return { problems };
  // One topic, one spelling: the group as it was first written.
  const known = others.find((other) => normalizeText(other.group) === normalizeText(group))?.group ?? group;
  return {
    concept: { id: "c0", name, detail, group: known, tracks: method ? ["theory", "exercises"] : ["theory"], cites, ...(method ? { method } : {}), active: true },
    notes: [...nameNotes(name), ...beyond(`**${name}** ${detail}`, work)],
  };
}

/** One link as the agent sent it, checked against the concepts and the other links there are. */
export function checkLink(input: Record<string, unknown>, work: CheckWork, concepts: readonly DraftConcept[], others: readonly PracticeLink[]): { link: PracticeLink; notes: string[] } | { problems: string[] } {
  const problems: string[] = [];
  const end = (key: "from" | "to"): DraftConcept | undefined => {
    const wanted = text(input[key]);
    const found = wanted ? concepts.find((concept) => concept.id === wanted || normalizeText(concept.name) === normalizeText(wanted)) : undefined;
    if (!found) problems.push(`${key}: ${wanted ? `there is no concept "${wanted}"` : "name a concept"}; read_inventory lists them, and write_concepts adds one.`);
    return found;
  };
  const from = end("from");
  const to = end("to");
  const type = linkType(text(input.type) ?? "");
  if (!type) problems.push(`type: "${String(input.type ?? "")}" is not a type of link; they are ${linkTypes().map((known) => known.id).join(", ")}.`);
  if (from && to && type) {
    const ends = { from: from.id, to: to.id, type: type.id };
    const twin = others.find((other) => sameLink(other, ends));
    if (from === to) problems.push(`to: a concept is not linked to itself ("${from.name}").`);
    else if (twin) problems.push(`${twin.id} already says "${from.name}" ${type.label} "${to.name}"; change that one instead.`);
    else if (type.noLoops) {
      const loop = loopWith(ends, others);
      if (loop) problems.push(`this closes a loop, and nothing can come before itself: ${loop.map((id) => `"${concepts.find((concept) => concept.id === id)?.name ?? id}"`).join(` ${type.label} `)}. One of these links is the wrong way round, or is another type.`);
    }
  }
  const reason = words(input.reason, "reason", PRACTICE_LIMITS.reason, work, problems);
  const cites = checkCites(input.cites, "cites", work, problems);
  if (problems.length > 0) return { problems };
  return { link: { id: "l0", from: from!.id, to: to!.id, type: type!.id, reason, cites, active: true }, notes: beyond(reason, work) };
}

/** Every check of the inventory in code, over the whole of it. */
export function checkInventory(work: CheckWork, inventory: { title: string; concepts: readonly DraftConcept[]; links: readonly PracticeLink[] }): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (path: string, message: string) => issues.push({ path, code: "practice_inventory", message, severity: "error" });
  const { concepts, links } = inventory;
  if (!inventory.title.trim()) add("title", "the practice needs a title");
  if (concepts.length === 0) add("concepts", "there are no concepts yet; write them with write_concepts");
  if (concepts.length > PRACTICE_LIMITS.concepts) add("concepts", `at most ${PRACTICE_LIMITS.concepts} concepts`);
  if (links.length > PRACTICE_LIMITS.links) add("links", `at most ${PRACTICE_LIMITS.links} links`);
  const sent = (cites: readonly PracticeCite[]) => cites.map((cite) => ({ passage: passageOf(work.passages, cite)?.label ?? "?", quote: cite.quote }));
  for (const concept of concepts) {
    const checked = checkConcept({ ...concept, cites: sent(concept.cites), method: concept.method ? sent(concept.method) : undefined }, work, concepts.filter((other) => other !== concept));
    if ("problems" in checked) for (const problem of checked.problems) add(concept.id, problem);
  }
  for (const link of links) {
    const checked = checkLink({ ...link, cites: sent(link.cites) }, work, concepts, links.filter((other) => other !== link));
    if ("problems" in checked) for (const problem of checked.problems) add(link.id, problem);
  }
  return issues;
}

/** A line of words the person reads: there, short enough, on one line, and pointing at nothing only the writer sees. */
function words(value: unknown, where: string, max: number, work: CheckWork, problems: string[]): string {
  const said = (text(value) ?? "").replace(/\s+/g, " ");
  if (!said) problems.push(`${where}: write it.`);
  else if (said.length > max) problems.push(`${where}: ${said.length} characters is more than it holds (${max}).`);
  const leaks = promptLabelLeaks(said, work.passages);
  if (leaks.length > 0) problems.push(`${where}: the reader never sees passages or their labels (${leaks.join(", ")}); just say what the source says.`);
  return said;
}

function checkCites(raw: unknown, where: string, work: CheckWork, problems: string[]): PracticeCite[] {
  const cites = listOf(raw);
  if (cites.length === 0) problems.push(`${where}: name the passages it rests on, {"passage":"P3","quote":"..."}.`);
  if (cites.length > PRACTICE_LIMITS.cites) problems.push(`${where}: at most ${PRACTICE_LIMITS.cites}.`);
  return cites.flatMap((cite, index): PracticeCite[] => {
    const at = `${where}[${index}]`;
    const refuse = (problem: string) => {
      problems.push(problem);
      return [];
    };
    if (!isRecord(cite) || typeof cite.passage !== "string") return refuse(`${at}: name a passage, {"passage":"P3","quote":"..."}.`);
    const passage = work.byLabel.get(cite.passage.trim());
    if (!passage) return refuse(`${at}: "${cite.passage}" is not a passage of this item; its passages are ${work.passages[0]?.label}–${work.passages.at(-1)?.label}.`);
    const quote = text(cite.quote);
    if (!quote) return refuse(`${at}.quote: copy a few words from ${passage.label} that say this.`);
    if (quote.length > PRACTICE_LIMITS.quote) return refuse(`${at}.quote: at most ${PRACTICE_LIMITS.quote} characters; quote a shorter span.`);
    if (!quoteInPassage(quote, passage)) return refuse(`${at}.quote: not word for word in ${passage.label}; copy the words again exactly as they stand there, or quote a shorter span.`);
    return [{ sourceId: passage.sourceId, ...(passage.chunkId ? { chunkId: passage.chunkId } : {}), ...(passage.locator ? { locator: passage.locator } : {}), quote: sentenceSpot(quote, passage) }];
  });
}

/** What was said that the sources do not contain: information for the writer, never a refusal. */
function beyond(said: string, work: CheckWork): string[] {
  const found = beyondSources(said, work.passages.map((passage) => passage.text));
  const extra = [...found.numbers, ...found.terms];
  return extra.length > 0 ? [`your sources do not contain ${extra.join(", ")}. An inventory says only what they teach, in their words for it: check it against the passage.`] : [];
}

/** The inventory in words: whole when it is short enough to arrive whole, else the names and links; or one group of it, whole. */
function renderInventory(work: InventoryWork, group?: string): string {
  const { concepts, links } = work.draft;
  if (concepts.length === 0) return "The inventory is empty.";
  const quotes = (cites: readonly PracticeCite[]) => cites.map((cite) => `${passageOf(work.passages, cite)?.label ?? "?"}: "${cite.quote}"`).join("; ");
  const cited = new Set(concepts.flatMap((concept) => concept.cites.map((cite) => cite.sourceId)));
  const uncited = new Map(work.passages.filter((passage) => !cited.has(passage.sourceId)).map((passage) => [passage.sourceId, `"${passage.sourceTitle ?? "Source"}"`]));
  const alone = concepts.filter((concept) => !links.some((link) => link.from === concept.id || link.to === concept.id));
  const separate = linkedGroups(concepts, links).length;
  const vague = links.filter((link) => link.type === FALLBACK_LINK_TYPE).length;
  const facts = [
    `${count(concepts.length, "concept")} and ${count(links.length, "link")}${work.draft.finished ? ", finished" : ""}.`,
    ...(uncited.size > 0 ? [`No concept cites: ${[...uncited.values()].join(", ")}.`] : []),
    ...(alone.length > 0 ? [`With no link: ${alone.map((concept) => concept.id).join(", ")}. Look for the link in their quotes before you leave one on its own.`] : []),
    ...(separate > 1 ? [`The links fall into ${separate} separate groups of concepts.`] : []),
    ...(vague / Math.max(1, links.length) > MAX_RELATED_SHARE ? [`${vague} of ${links.length} links are "${FALLBACK_LINK_TYPE}", which says least: read their passages again for how the two really connect.`] : []),
  ];
  const names = [...new Set(concepts.map((concept) => concept.group))];
  const conceptsOf = (name: string, line: (concept: DraftConcept) => string) => `## ${name}\n${concepts.filter((concept) => concept.group === name).map(line).join("\n")}`;
  const whole = (concept: DraftConcept) => `- ${concept.id} · ${concept.name}: ${concept.detail}\n  Cites: ${quotes(concept.cites)}${concept.method ? `\n  Method: ${quotes(concept.method)}` : ""}`;
  const wholeLink = (link: PracticeLink) => `- ${link.id} · ${linkWords(link, concepts)} (${link.type}): ${link.reason}\n  Cites: ${quotes(link.cites)}`;
  const page = (start: string, groups: readonly string[], linked: readonly string[]) => [start, ...groups, ...(linked.length > 0 ? [`## Links\n${linked.join("\n")}`] : [])].join("\n\n");
  if (group) {
    const name = names.find((known) => normalizeText(known) === normalizeText(group))!;
    const inside = new Set(concepts.filter((concept) => concept.group === name).map((concept) => concept.id));
    return page(`The topic "${name}", of ${names.length}.`, [conceptsOf(name, whole)], links.filter((link) => inside.has(link.from) || inside.has(link.to)).map(wholeLink));
  }
  const all = page(facts.join("\n"), names.map((name) => conceptsOf(name, whole)), links.map(wholeLink));
  if (all.length <= READ_MAX_CHARS) return all;
  return page(
    `${facts.join("\n")}\nIt is long, so these are its names and links; read_inventory with a group gives that topic whole.`,
    names.map((name) => conceptsOf(name, (concept) => `- ${concept.id} · ${concept.name}`)),
    links.map((link) => `- ${link.id} · ${link.from} ${link.type} ${link.to}`),
  );
}

function linkWords(link: PracticeLink, concepts: readonly DraftConcept[]): string {
  const name = (id: string) => concepts.find((concept) => concept.id === id)?.name ?? id;
  return `"${name(link.from)}" ${linkType(link.type)?.label ?? link.type} "${name(link.to)}"`;
}

/** Which passage teaches a concept first, by its place among the item's passages. */
function firstPassage(concept: DraftConcept, passages: readonly Passage[]): number {
  const places = concept.cites.map((cite) => passages.indexOf(passageOf(passages, cite)!)).filter((place) => place >= 0);
  return places.length > 0 ? Math.min(...places) : passages.length;
}

function output(ctx: EngineContext<PracticeSettings>, work: InventoryWork): EngineOutput<PracticePayload> {
  void ctx.services.progress({ stage: "verifying", progress: 0.86, step: "Checking the concepts" });
  const { draft, passages } = work;
  const title = draft.title ?? (ctx.node.title.trim() || "Practice");
  const concepts = [...draft.concepts].sort((a, b) => firstPassage(a, passages) - firstPassage(b, passages)).map((concept, index) => ({ ...concept, position: index + 1 }));
  const groups = [...new Set(concepts.map((concept) => concept.group))];
  const payload: PracticePayload = {
    schemaVersion: PRACTICE_SCHEMA_VERSION,
    title,
    about: draft.about ?? groups.slice(0, 4).join(", "),
    concepts,
    links: draft.links,
    linkTypes: linkTypes()
      .filter((type) => draft.links.some((link) => link.type === type.id))
      .map(({ id, label, directed }) => ({ id, label, directed })),
  };
  const summary = `${count(concepts.length, "concept")} and how they connect, on ${groups.slice(0, 6).join("; ")}${groups.length > 6 ? `; and ${groups.length - 6} more topics` : ""}.`;
  return { title, summary, payload, citations: practiceCitations(payload) };
}

/** Each cite with what it is cited for, for a reader who judges whether it supports it. */
function inventoryCites(practice: PracticePayload, passages: readonly Passage[]): MadeCite[] {
  return [
    ...practice.concepts.flatMap((concept) => [
      ...concept.cites.flatMap((cite) => madeCite(concept.id, `${concept.name}: ${concept.detail}`, cite, passages) ?? []),
      ...(concept.method ?? []).flatMap((cite) => madeCite(`${concept.id}, method`, `This teaches how to work out or carry out: ${concept.name}`, cite, passages) ?? []),
    ]),
    ...practice.links.flatMap((link) => link.cites.flatMap((cite) => madeCite(link.id, `${linkWords(link, practice.concepts)}: ${link.reason}`, cite, passages) ?? [])),
  ];
}

function readDraft(value: JsonValue | undefined): InventoryDraft {
  if (!isRecord(value) || !Array.isArray(value.concepts) || !Array.isArray(value.links)) return { concepts: [], links: [], finished: false };
  return {
    ...(typeof value.title === "string" ? { title: value.title } : {}),
    ...(typeof value.about === "string" ? { about: value.about } : {}),
    concepts: value.concepts as unknown as DraftConcept[],
    links: value.links as unknown as PracticeLink[],
    finished: value.finished === true,
    ...(Array.isArray(value.told) ? { told: value.told.filter((key): key is string => typeof key === "string") } : {}),
  };
}

function requirePassages(ctx: EngineContext<PracticeSettings>): Passage[] {
  const passages = buildPassages(ctx.sources.filter((source) => source.envelope.accessLevel !== "metadata" && source.envelope.accessLevel !== "none"));
  if (passages.length === 0) throw new PipelineError("A practice needs source text to find concepts in; this item has none that could be read.", "NO_SOURCE_TEXT");
  return passages;
}

/** The next free id: one past the highest in use. */
function nextId(prefix: string, entries: readonly { id: string }[]): string {
  return `${prefix}${Math.max(0, ...entries.map((entry) => Number(entry.id.slice(prefix.length)) || 0)) + 1}`;
}

/** A list as sent, or written out as JSON, as some agents send one. */
function listOf(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function lines(entries: readonly string[]): string {
  return entries.map((entry) => `- ${entry}`).join("\n");
}

function count(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
