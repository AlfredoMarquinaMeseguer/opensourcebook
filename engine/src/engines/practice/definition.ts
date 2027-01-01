/**
 * The practice format's registry entry (engine/docs/practice.md): the
 * concepts the person's sources teach and how they connect, which practice
 * is then built on. Its descriptor, settings, makers, what it says before
 * it is made and once it is, a spot of it in words, and how turning a
 * concept off or rejecting a link is laid over it.
 */
import type { FormatDefinition, FormatDescriptor, Glimpse } from "../../studio/types";
import { plainLine } from "../../studio/glimpse";
import { countSize } from "../../studio/size";
import { MakerRegistry, MakersEngine, OPEN_PICK, type ItemMaker, type MadeBlueprint } from "../makers";
import { practiceAnchor } from "./anchor";
import { PRACTICE_SCHEMA_VERSION, type PracticePayload } from "./contract";
import { editPractice } from "./edit";
import { parsePracticeSettings, PRACTICE_DEFAULTS, PRACTICE_FIELDS, type PracticeSettings } from "./settings";

export interface PracticeDefinitionOptions {
  /** Its makers (the person's own agent). With none, nothing here can make one. */
  makers?: ItemMaker<PracticeSettings, unknown, PracticePayload>[];
  defaultMaker?: string;
}

export type PracticeDefinition = FormatDefinition<PracticeSettings, MadeBlueprint, PracticePayload>;

function practiceDescriptor(makers: MakerRegistry<PracticeSettings, PracticePayload>): FormatDescriptor {
  const pick = [...makers.settingFields(), ...makers.agentFields("chat")];
  return {
    id: "practice",
    label: "practice",
    plural: "practices",
    singular: "practice",
    colorSlot: 6,
    icon: "layers",
    about:
      "The concepts the sources teach, each with its cite and grouped by topic, and how they connect, which the person looks through, turning off what they do not need and rejecting a link that is wrong. Then it asks about them, one question at a time over several days: easy ones first, harder as each concept is got right, until it is learned. Nothing it asks has to be calculated. Suits getting to know all of a course or a chapter well over days or weeks; for one check with a score, or practising problems, use a quiz, and for recalling terms and facts, flashcards.",
    blurb: "questions on every concept until you know it",
    settings: [...PRACTICE_FIELDS, ...pick],
    defaults: { ...PRACTICE_DEFAULTS, ...(pick.some((field) => field.key === "maker") ? { maker: OPEN_PICK } : {}) },
  };
}

export function createPracticeDefinition(options: PracticeDefinitionOptions = {}): PracticeDefinition {
  const makers = new MakerRegistry<PracticeSettings, PracticePayload>("practice", options.defaultMaker ? { defaultId: options.defaultMaker } : {});
  for (const maker of options.makers ?? []) makers.register(maker);
  const engine = new MakersEngine<PracticeSettings, PracticePayload>("practice", PRACTICE_SCHEMA_VERSION, makers);
  return {
    descriptor: practiceDescriptor(makers),
    engine,
    maxRepairRounds: Math.max(0, ...makers.list().map((maker) => maker.maxRepairRounds)),
    repairRoundsFor: (blueprint) => engine.repairRounds(blueprint),
    parseSettings: parsePracticeSettings,
    unavailable: () => (makers.size === 0 ? "A practice is made by your own agent, which is not connected: start Open Sourcebook again, with Claude Code installed and signed in." : undefined),
    itemIssues: (settings) => makers.issues(settings),
    estimateCost: (input) => {
      const resolved = makers.resolve(input.settings);
      return "maker" in resolved ? resolved.maker.estimateCost(input) : { unpriced: true, basis: "nothing here can make a practice" };
    },
    settle: (settings, input) => ({ ...makers.settle(settings), ...makers.settleAgent("practice", settings, input.picks) }),
    describe: (settings) => [makers.labelFor(settings) ?? "No maker set up here", "As many concepts as the sources teach", roundsLine(settings.batchesPerVisit)],
    describeMade: (practice) => [counted(practice?.concepts, "concept"), counted(practice?.links, "link")],
    glimpse: practiceGlimpse,
    size: (practice) => (Array.isArray(practice?.concepts) ? countSize(practice.concepts.length, "concept", "concepts") : undefined),
    describeAnchor: practiceAnchor,
    edit: editPractice,
  };
}

function roundsLine(rounds: number): string {
  return rounds === 0 ? "No limit on questions per visit" : `${rounds} round${rounds === 1 ? "" : "s"} of questions per visit`;
}

function counted(list: unknown, word: string): string {
  const count = Array.isArray(list) ? list.length : 0;
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** What a list shows: the first few concepts by name. */
function practiceGlimpse(practice: PracticePayload): Glimpse | undefined {
  const names = (Array.isArray(practice?.concepts) ? practice.concepts : []).slice(0, 4).map((concept) => concept.name);
  const text = plainLine(names.join(", "));
  return text ? { text } : undefined;
}
