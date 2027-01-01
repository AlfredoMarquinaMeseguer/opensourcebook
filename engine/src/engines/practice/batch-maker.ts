/**
 * Writes a practice's questions with the person's own agent, a batch at a
 * time (engine/docs/practice.md, "Questions"). A batch is one turn through
 * the connector, on a job of its own. What each question is for was worked
 * out when the batch began (pick.ts): a concept, a track, a level, the
 * concepts that go with it and the links between them. A question is checked
 * by the quiz's own checks and kept the moment it passes, so the person can
 * be answering the first while the rest are written, and a turn cut short
 * carries on from what is there.
 */
import { agentProblemHeard, nextTurnNumber, recordWorkUsage, workFailure, workTurnId, type AgentWork, type WorkTool } from "../../chat/agent/work";
import { sourceTools, type SourceWork } from "../../chat/agent/work-tools";
import { packsNote } from "../../chat/agent/work-skills";
import { projectPacks } from "../../chat/planning/guide";
import type { JsonSchema } from "../../chat/agent/tools";
import type { JobRunner } from "../../jobs/consumer";
import { JobFailure, type JobRun } from "../../jobs/lifecycle";
import { buildPassages, type Passage } from "../../sources/passages";
import { jobCheckpoint, loadJobSources, settlePickFor, STEP_KEY, type OutputRunnerOptions } from "../../studio/output-runner";
import type { PracticeBatch, PracticeQuestion } from "../../studio/repositories/practice";
import type { EngineContext, NodeSource } from "../../studio/types";
import { workPickFor } from "../agent-fields";
import { checkMadeCites, madeCite, passageOf, type ChecksCites } from "../cite-support";
import { checkQuestion, kindLines, questionSchema, type QuizWork } from "../quiz/agent-maker";
import { QuizChecks } from "../quiz/checks";
import { createDefaultQuestionKinds } from "../quiz/default-kinds";
import type { QuizSettings } from "../quiz/definition";
import type { QuestionKind, QuestionKindRegistry } from "../quiz/kinds";
import { picturesNote, sourcePictures } from "../quiz/pictures";
import { PRACTICE_QUESTION_LIMITS, type PracticeCite, type PracticeConcept, type PracticePayload } from "./contract";
import { linkType } from "./graph/link-types";
import type { PracticeLevel } from "./progression/rule";
import { DEFAULT_RULE, progressionRule } from "./progression/registry";
import { parsePracticeSettings, type PracticeSettings } from "./settings";
import { askedTrack } from "./tracks";

/** The kind of job that writes a batch. */
export const PRACTICE_BATCH_JOB = "practice-batch";

const TURNS_KEY = "agent:turns";

export interface PracticeBatchOptions extends Pick<OutputRunnerOptions, "repos" | "registry" | "sources" | "assets" | "fetch" | "settlePick"> {
  work: AgentWork;
  kinds?: QuestionKindRegistry;
  checksCites?: ChecksCites;
}

interface BatchWork extends SourceWork {
  outputId: string;
  batch: PracticeBatch;
  practice: PracticePayload;
  levels: readonly PracticeLevel[];
  byId: Map<string, Passage>;
  kinds: QuestionKindRegistry;
  sources: NodeSource[];
  checks: QuizChecks;
  /** Every question of the practice. */
  written: PracticeQuestion[];
  /** What is left was told once; the next finish is taken. */
  toldLeft: boolean;
  finished: boolean;
  keep(question: PracticeQuestion): Promise<void>;
}

export class PracticeBatchRunner implements JobRunner {
  private readonly kinds: QuestionKindRegistry;

  constructor(private readonly options: PracticeBatchOptions) {
    this.kinds = options.kinds ?? createDefaultQuestionKinds();
  }

  async run(run: JobRun): Promise<void> {
    const { repos, registry } = this.options;
    const batch = typeof run.job.input.batchId === "string" ? await repos.practice.batch(run.job.input.batchId) : undefined;
    const stored = batch ? await repos.outputs.get(batch.outputId) : undefined;
    if (!batch || !stored) throw new JobFailure("The practice these questions are for is gone.", false, "bad_job");
    const output = registry.served(stored);
    const practice = output.payload as unknown as PracticePayload;
    await run.progress("extracting", 0);
    const sources = await loadJobSources(this.options, { sources: output.sources });
    run.signal.throwIfAborted();
    const passages = buildPassages(sources.filter((source) => source.envelope.accessLevel !== "metadata" && source.envelope.accessLevel !== "none"));
    if (passages.length === 0) throw new JobFailure("This practice's sources have no text that could be read.", false, "source_missing");

    const project = output.projectId ? await repos.projects.get(output.projectId) : undefined;
    const record = await repos.practice.get(output.id);
    const work: BatchWork = {
      passages,
      packs: project ? projectPacks(project.settings) : [],
      outputId: output.id,
      batch,
      practice,
      levels: (progressionRule(record?.rule ?? "") ?? DEFAULT_RULE).levels,
      byId: new Map(passages.map((passage) => [passage.id, passage])),
      kinds: this.kinds,
      sources,
      checks: new QuizChecks({ kinds: this.kinds, maxCites: PRACTICE_QUESTION_LIMITS.cites }),
      written: await repos.practice.questions(output.id),
      toldLeft: false,
      finished: false,
      keep: (question) => repos.practice.addQuestion(output.id, question),
    };
    if (leftIn(work).length > 0) await this.turn(run, work, settingsOf(output.settings), { ...(output.nodeId ? { nodeId: output.nodeId } : {}), title: output.title, ...(project ? { projectTitle: project.title } : {}) });
  }

  private async turn(run: JobRun, work: BatchWork, settings: PracticeSettings, place: { nodeId?: string; title: string; projectTitle?: string }): Promise<void> {
    const { job } = run;
    const { repos } = this.options;
    const usage = repos.usage.sink({ ownerId: job.ownerId, jobId: job.id, ...(job.projectId ? { projectId: job.projectId } : {}), ...(place.nodeId ? { nodeId: place.nodeId } : {}) });
    const checkpoint = jobCheckpoint(run);
    // What the shared helpers of the makers read: this is a turn of the practice, on its own job.
    const ctx: EngineContext<PracticeSettings> = {
      jobId: job.id,
      ownerId: job.ownerId,
      node: { id: place.nodeId ?? job.id, type: "practice", title: place.title, prompt: "", settings },
      sources: work.sources,
      assumes: [],
      inputs: [],
      services: {
        assets: this.options.assets,
        usage,
        fetch: this.options.fetch,
        now: () => repos.practice.now(),
        signal: run.signal,
        checkpoint,
        progress: async ({ stage, progress, step }) => {
          if (step && run.job.state[STEP_KEY] !== step) await run.saveState(STEP_KEY, step);
          await run.progress(stage, progress);
        },
        ...(this.options.settlePick ? { settlePick: settlePickFor(this.options.settlePick, job.ownerId) } : {}),
      },
    };
    const number = nextTurnNumber(checkpoint.get(TURNS_KEY));
    await checkpoint.put(TURNS_KEY, number);
    const progress = () => 0.05 + 0.9 * (1 - leftIn(work).length / Math.max(1, work.batch.targets.length));
    const tell = (step?: string) => Promise.resolve(ctx.services.progress({ stage: "writing", progress: progress(), ...(step ? { step } : {}) }));
    await tell("Asking your agent to start");
    const before = work.written.length;
    const end = await this.options.work.run({
      turnId: workTurnId(job.id, number),
      ...(number > 1 ? { replaces: workTurnId(job.id, number - 1) } : {}),
      target: { type: "practice", id: ctx.node.id },
      pick: await workPickFor(ctx),
      systemPrompt: SYSTEM_PROMPT,
      prompt: batchPrompt(work, place),
      instructions: "Open Sourcebook's tools for writing questions for one practice. Finish with finish_questions.",
      tools: batchTools(allowedKinds(work)),
      work,
      signal: run.signal,
      step: tell,
      heartbeat: () => tell(),
    });
    await recordWorkUsage(usage, job.id, end, this.options.work.agent);
    if (!work.finished && leftIn(work).length > 0) {
      if (end.outcome === "failed") throw workFailure(end, "practice");
      // What it wrote before it stopped stands: each question was checked on its own.
      if (work.written.length === before) throw new JobFailure(agentProblemHeard(this.options.work.heard()) ?? "The agent ended its turn without writing a question.", false, "agent_dropped");
    }
    await this.judgeCites(ctx, work);
  }

  /** With the check on cites turned on, each question says what was judged of its quotes, as every other shape does. */
  private async judgeCites(ctx: EngineContext<PracticeSettings>, work: BatchWork): Promise<void> {
    const questions = work.written.filter((question) => question.batchId === work.batch.id);
    const cites = questions.flatMap(({ question, slot }) => question.cites.flatMap((cite) => madeCite(`question ${slot + 1}`, `${question.prompt} ${question.feedback.correct}`, cite, work.passages) ?? []));
    await checkMadeCites(ctx, { work: this.options.work, agent: this.options.work.agent, checksCites: this.options.checksCites, pick: () => workPickFor(ctx) }, cites);
    for (const { id, question } of questions) if (question.cites.some((cite) => cite.support)) await this.options.repos.practice.setQuestion(id, question);
  }
}

const SYSTEM_PROMPT = `You are writing questions for one practice in Open Sourcebook, the notebook that turns a person's own sources into things to learn from. A practice asks questions on the concepts those sources teach, easy ones first and harder ones as each concept is known, and goes on over days. You are given what each question is for: the concept, the level, the concepts that go with it, and how they are linked. The person may be answering your first question while you write the next, so each is kept as it is accepted and cannot be changed afterwards.

You work only through Open Sourcebook's tools: read the sources with outline_sources, read_passages and search_passages; send each question with write_question; and say you are done with finish_questions. You cannot see files, run commands or browse the web here.

Open Sourcebook's practice skill holds what makes a question right for its level; read it (read_skill "practice/references/questions.md") before you write, and the notebook skill's reference on quizzes ("notebook/references/quizzes.md") on writing any good question. Each question is checked as you send it, and the tool's answer says what to fix when something is wrong.`;

/** The targets no question was written for yet, by their place. */
function leftIn(work: Pick<BatchWork, "batch" | "written">): number[] {
  const done = new Set(work.written.filter((question) => question.batchId === work.batch.id).map((question) => question.slot));
  return work.batch.targets.map((_, slot) => slot).filter((slot) => !done.has(slot));
}

/** The kinds the batch's tracks take, less those about a picture when the sources hold none. */
function allowedKinds(work: Pick<BatchWork, "batch" | "checks" | "sources">): QuestionKind[] {
  const kinds = [...new Set(work.batch.targets.flatMap((target) => askedTrack(target.track)?.kinds ?? []))];
  return work.checks.allowedKinds(quizSettings(kinds), work.sources);
}

/** The settings the quiz's checks read: only its kinds matter here. */
function quizSettings(kinds: readonly string[]): QuizSettings {
  return { questions: 0, kinds: [...kinds], difficulty: "auto", passMark: 0, feedback: "afterEach" };
}

function batchPrompt(work: BatchWork, place: { title: string; projectTitle?: string }): string {
  const parts: string[] = [];
  if (place.projectTitle) parts.push(`Project: ${place.projectTitle}`);
  const packs = packsNote(work.packs ?? []);
  if (packs) parts.push(packs);
  parts.push(`Practice: ${place.title}`);
  const left = leftIn(work);
  const used = [...new Set(left.map((slot) => work.batch.targets[slot]!.level))].sort((a, b) => a - b);
  parts.push(`The levels, and what a question at each has in it:\n${work.levels.filter((level) => used.includes(level.id)).map((level) => `- ${level.id} ${level.name}: ${level.contains}. It is not at this level if ${level.unless}.`).join("\n")}`);
  const pictures = allowedKinds(work).some((kind) => kind.usesPicture) ? picturesNote(sourcePictures(work.sources)) : undefined;
  if (pictures) parts.push(pictures);
  parts.push(`Write one question for each of these, in this order, since the person meets the first ones first:\n\n${left.map((slot) => targetWords(work, slot)).join("\n\n")}`);
  return parts.join("\n\n");
}

/** What one question is for, with everything the inventory says of it. */
function targetWords(work: BatchWork, slot: number): string {
  const target = work.batch.targets[slot]!;
  const { concepts, links } = work.practice;
  const concept = (id: string) => concepts.find((entry) => entry.id === id);
  const quotes = (cites: readonly PracticeCite[]) => cites.map((cite) => `${passageOf(work.passages, cite)?.label ?? "?"}: "${cite.quote}"`).join("; ");
  const says = (entry: PracticeConcept | undefined) => (entry ? `${entry.id} "${entry.name}": ${entry.detail} (${quotes(entry.cites)})` : "");
  const before = work.written.filter((question) => question.target === target.concept || (target.concepts.length > 1 && target.concepts.every((id) => question.concepts.includes(id))));
  return [
    `### t${slot + 1}: level ${target.level}, ${target.track} (${askedTrack(target.track)?.asks ?? ""})`,
    `On ${says(concept(target.concept))}`,
    ...target.concepts.filter((id) => id !== target.concept).map((id) => `With ${says(concept(id))}`),
    ...links.filter((link) => target.links.includes(link.id)).map((link) => `Link ${link.id}: "${concept(link.from)?.name}" ${linkType(link.type)?.label ?? link.type} "${concept(link.to)?.name}". ${link.reason} (${quotes(link.cites)}) It suggests asking: ${linkType(link.type)?.asks ?? ""}`),
    ...(before.length > 0 ? [`Already asked, so ask something else:\n${before.map((question) => `- (level ${question.levelIntended}) ${question.question.prompt}`).join("\n")}`] : []),
  ].join("\n");
}

function batchTools(kinds: QuestionKind[]): WorkTool<BatchWork>[] {
  return [...sourceTools<BatchWork>(), writeQuestion(kinds), finishQuestions];
}

/** Fields the practice decides, or that its questions never take. */
const NOT_ASKED = ["topic", "points", "expression"];

function writeQuestion(kinds: QuestionKind[]): WorkTool<BatchWork> {
  const quiz = questionSchema(kinds);
  const fields = Object.fromEntries(Object.entries(quiz.properties as JsonSchema).filter(([name]) => !NOT_ASKED.includes(name)));
  return {
    name: "write_question",
    description: `Writes the question for one target. Give target (t1, t2, …), levelReason (one line on what in the question puts it at that level), kind, prompt, feedback {correct, incorrect} (the explanation shown after the player says right or wrong, so it opens with the reason, never with a verdict of its own), and cites: the passages that settle it, each with a few words copied exactly from that passage (at most ${PRACTICE_QUESTION_LIMITS.cites}). Optional: display, LaTeX shown under the prompt; concepts, when it does not use all of the target's concepts: the ids it does use. Then the fields of its kind:\n${kindLines(kinds)}\nThese questions are answered without calculating, so none takes an expression. It is checked when you send it: the target, the kind and its fields, every quote word for word, and that it does not ask what another question asks. When anything is wrong nothing is kept and the answer says what to fix. Options are kept in an order of Open Sourcebook's choosing.`,
    inputSchema: {
      type: "object",
      properties: { target: { type: "string", description: "Which target it is for: t1, t2, …" }, levelReason: { type: "string", description: `At most ${PRACTICE_QUESTION_LIMITS.reason} characters.` }, concepts: { type: "array", items: { type: "string" } }, ...fields },
      required: ["target", "levelReason", ...(quiz.required as string[]).filter((name) => !NOT_ASKED.includes(name))],
      additionalProperties: true,
    },
    label: (_input, work) => `Writing question ${Math.min(work.batch.targets.length, work.batch.targets.length - leftIn(work).length + 1)} of ${work.batch.targets.length}`,
    async run(input, work) {
      const checked = checkForTarget(input, work);
      if ("problems" in checked) return { text: `Not kept. Fix this and send it again:\n${checked.problems.map((line) => `- ${line}`).join("\n")}`, isError: true };
      await work.keep(checked.question);
      work.written.push(checked.question);
      const left = leftIn(work);
      return { text: `Kept for t${checked.question.slot + 1}. ${left.length > 0 ? `Left: ${left.map((slot) => `t${slot + 1}`).join(", ")}.` : "That was the last one; call finish_questions."}` };
    },
  };
}

/** A question as the agent sent it, checked against what it is for and by the quiz's own checks. */
function checkForTarget(input: Record<string, unknown>, work: BatchWork): { question: PracticeQuestion } | { problems: string[] } {
  const named = /^t?(\d+)$/i.exec(String(input.target ?? "").trim());
  const slot = named ? Number(named[1]) - 1 : -1;
  const target = work.batch.targets[slot];
  const left = leftIn(work);
  const open = `still to write: ${left.map((entry) => `t${entry + 1}`).join(", ") || "none"}`;
  if (!target) return { problems: [`target: say which target it is for; ${open}.`] };
  if (!left.includes(slot)) return { problems: [`target: t${slot + 1} has its question already, and the person may have met it; ${open}.`] };

  const problems: string[] = [];
  const levelReason = typeof input.levelReason === "string" ? input.levelReason.replace(/\s+/g, " ").trim() : "";
  if (!levelReason) problems.push(`levelReason: say what in the question puts it at level ${target.level}.`);
  else if (levelReason.length > PRACTICE_QUESTION_LIMITS.reason) problems.push(`levelReason: ${levelReason.length} characters is more than it holds (${PRACTICE_QUESTION_LIMITS.reason}).`);
  const uses = Array.isArray(input.concepts) && input.concepts.length > 0 ? [...new Set(input.concepts.map(String))] : target.concepts;
  const outside = uses.filter((id) => !target.concepts.includes(id));
  if (outside.length > 0) problems.push(`concepts: ${outside.join(", ")} ${outside.length === 1 ? "is" : "are"} not in t${slot + 1}; it is about ${target.concepts.join(", ")}. A question on others is counted for the wrong ones.`);
  if (!uses.includes(target.concept)) problems.push(`concepts: t${slot + 1} is on ${target.concept}; the question has to use it.`);
  if (input.expression !== undefined && input.expression !== "") problems.push("expression: these questions are answered without calculating. Ask what the numbers mean, or what follows from them, in words.");
  if (problems.length > 0) return { problems };

  const topic = work.practice.concepts.find((concept) => concept.id === target.concept)?.name ?? target.concept;
  // What it could repeat: the questions on these concepts, and the others of this turn.
  const near = work.written.filter((question) => question.batchId === work.batch.id || question.concepts.some((id) => target.concepts.includes(id))).map((question) => question.question);
  const kinds = askedTrack(target.track)?.kinds ?? [];
  const settings = quizSettings(kinds);
  const quiz: QuizWork = {
    passages: work.passages,
    byId: work.byId,
    kinds: work.kinds,
    allowed: work.checks.allowedKinds(settings, work.sources),
    pictures: sourcePictures(work.sources),
    settings,
    engine: work.checks,
    seed: work.batch.id,
    draft: { questions: near, finished: false },
    save: async () => undefined,
    progress: () => 0,
  };
  const checked = checkQuestion({ ...input, topic }, near.length, quiz);
  if ("problems" in checked) return checked;
  const id = crypto.randomUUID();
  const links = work.practice.links.filter((link) => target.links.includes(link.id) && uses.includes(link.from) && uses.includes(link.to)).map((link) => link.id);
  const details = Object.fromEntries(work.practice.concepts.filter((concept) => uses.includes(concept.id)).map((concept) => [concept.id, concept.detail]));
  return { question: { id, batchId: work.batch.id, slot, question: { ...checked.question, id }, track: target.track, levelIntended: target.level, levelReason, target: target.concept, concepts: target.concepts.filter((concept) => uses.includes(concept)), links, details } };
}

const finishQuestions: WorkTool<BatchWork> = {
  name: "finish_questions",
  description: "Says you have written the questions. When some targets have none yet, the answer names them once; write them, or call it again when the sources hold nothing to ask there.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  label: () => "Finishing the questions",
  run(_input, work) {
    const left = leftIn(work);
    if (left.length > 0 && !work.toldLeft) {
      work.toldLeft = true;
      return { text: `No question yet for ${left.map((slot) => `t${slot + 1}`).join(", ")}. A concept with no question at its level stays where it is, so write them if the sources allow it. Otherwise call finish_questions again.`, isError: true };
    }
    work.finished = true;
    return { text: "The questions are kept. End your turn now." };
  },
};

function settingsOf(raw: unknown): PracticeSettings {
  const parsed = parsePracticeSettings(raw);
  return parsed.ok ? parsed.settings : {};
}
