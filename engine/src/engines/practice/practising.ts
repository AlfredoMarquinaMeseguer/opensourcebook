/**
 * Asking and answering in a practice (engine/docs/practice.md, "Practising"):
 * reads the log, lets the practice's rule say where each concept stands,
 * keeps the question picked until it is answered, and starts a batch of new
 * ones shortly before those written run out. Nothing starts until the person
 * begins; from then on, more are written only as they answer, and only so
 * many in one visit before they are asked whether to go on.
 */
import { failureWords, waitingWords } from "../../jobs/failure-words";
import type { GenerationJob, GenerationJobStore } from "../../jobs/types";
import { STEP_KEY } from "../../studio/output-runner";
import type { StudioRepositories } from "../../studio/repositories";
import type { Output } from "../../studio/repositories/outputs";
import type { PracticeAnswer, PracticeBatch, PracticeQuestion, PracticeRecord } from "../../studio/repositories/practice";
import type { JsonValue } from "../../studio/types";
import { createDefaultQuestionKinds } from "../quiz/default-kinds";
import type { QuestionOutcome } from "../quiz/schema";
import { PRACTICE_BATCH_JOB } from "./batch-maker";
import { BATCH_QUESTIONS, type PracticePayload } from "./contract";
import { DEFAULT_RULE, progressionRule } from "./progression/registry";
import { defaultsOf, type PracticeEvent, type Standing, type UnitState } from "./progression/rule";
import { practiceSettingsOf } from "./settings";
import { ahead, groundOf, pick, PICK_DEFAULTS, standings, writtenAhead, type BankQuestion, type Course, type PickParams } from "./pick";

export interface PractisingDeps {
  repos: Pick<StudioRepositories, "practice">;
  jobs: GenerationJobStore;
  /** Hands a job on to be run. */
  schedule(jobId: string): void;
  /** A failed job that can be tried again is delivered again by itself. */
  redelivers: boolean;
}

export type PracticeOutput = Output<PracticePayload>;

/**
 * `new`: not begun. `ready`: there is something to ask. `ask`: `question` is
 * open. `making`: questions are being written and none fits yet. `stuck`:
 * none could be written, `problem` says why. `full`: what is written in one
 * visit was all answered, and more waits for the person's word. `waiting`: every concept left is
 * waiting for its next day, `dueAt`. `learned`: every concept is, and the
 * person has not kept going since. `empty`:
 * every concept is turned off.
 */
export type PractisingState = "new" | "ready" | "ask" | "making" | "stuck" | "full" | "waiting" | "learned" | "empty";

export interface PractisingView {
  state: PractisingState;
  levels: Array<{ id: number; name: string; colorSlot: number }>;
  standings: Array<{ concept: string; track: string; level: number; standing: Standing; passedAt?: string; dueAt?: string }>;
  /** What was done so far: questions answered, since when, and the times the person went on without waiting. `checkAt`: once every concept is learned, a good day to check them again. */
  summary: { answered: number; skips: number; startedAt?: string; checkAt?: string };
  question?: { id: string; question: PracticeQuestion["question"]; track: string; level: number; target: string; concepts: string[]; links: string[] };
  making?: { written: number; of: number; step?: string };
  problem?: string;
  dueAt?: string;
}

const kinds = createDefaultQuestionKinds();

/** How things are, changing nothing. */
export async function lookAt(deps: PractisingDeps, output: PracticeOutput): Promise<PractisingView> {
  const now = await read(deps, output);
  const over = overIn(now);
  if (over) return view(now, over);
  if (!now.record) return view(now, "new");
  const open = now.ready.find((question) => question.id === now.record?.currentId);
  if (open) return view(now, "ask", open);
  const making = now.batch && isGoing(deps, now.job) && !now.ready.length;
  return view(now, making ? "making" : "ready");
}

export interface Asking {
  /** The client's own id for this visit: what is written without asking is counted in it. */
  visit: string;
  /** The person asked for more: `make` after a try that failed, `more` once the visit was `full`. */
  asked?: "make" | "more";
}

/**
 * The next question: the one picked already, else a new pick, which is kept.
 * A batch is started when those written are about to run out, once the person
 * has answered enough since the last one and while the visit is not full.
 * When they asked for it, one is started whatever happened to the last.
 */
export async function nextQuestion(deps: PractisingDeps, output: PracticeOutput, { visit, asked }: Asking): Promise<PractisingView> {
  await deps.repos.practice.begin(output.id, DEFAULT_RULE.id, { rule: defaultsOf(DEFAULT_RULE.params), pick: { ...PICK_DEFAULTS } });
  const now = await read(deps, output);
  const over = overIn(now);
  if (over) return view(now, over);
  const open = now.ready.find((question) => question.id === now.record?.currentId);
  if (open) return view(now, "ask", open);

  const picked = pick(now.course, now.ready.map(bankQuestion), now.states, now.events);
  const question = now.ready.find((entry) => entry.id === picked.question?.id);
  let full = false;
  if (!isGoing(deps, now.job)) {
    const wants = asked ? !picked.exact : mayWriteMore(now, question !== undefined) && (!picked.exact || runsOutSoon(now));
    full = wants && !asked && (await isFull(deps, output, visit));
    // Trying again after one that failed stands in for it, and is not counted twice.
    if (wants && !full) Object.assign(now, await startBatch(deps, output, now, asked === "make" ? {} : { visit, continued: asked === "more" }));
  }
  if (question) {
    await deps.repos.practice.setCurrent(output.id, question.id);
    return view(now, "ask", question);
  }
  return view(now, isGoing(deps, now.job) ? "making" : full ? "full" : "stuck");
}

/** Keeps an answer, or that the question was skipped. Undefined when there is no such question; `unanswered` when the response holds no answer. */
export async function answerQuestion(deps: PractisingDeps, output: PracticeOutput, questionId: string, response: JsonValue | undefined): Promise<PracticeAnswer | "unanswered" | undefined> {
  const question = (await deps.repos.practice.questions(output.id)).find((entry) => entry.id === questionId);
  if (!question) return undefined;
  const grade = response === undefined ? { fraction: 0, answered: false } : (kinds.get(question.question.kind)?.grade(question.question, response) ?? { fraction: 0, answered: false });
  if (response !== undefined && !grade.answered) return "unanswered";
  const earned = Math.min(1, Math.max(0, grade.fraction));
  const outcome: QuestionOutcome = !grade.answered ? "skipped" : earned === 1 ? "right" : earned === 0 ? "wrong" : "partial";
  const kept = await deps.repos.practice.addAnswer(output.id, { questionId, ...(response !== undefined ? { response } : {}), outcome, earned, paired: false });
  if ((await deps.repos.practice.get(output.id))?.currentId === questionId) await deps.repos.practice.setCurrent(output.id, null);
  return kept;
}

/** Goes on past what stops it: a wait for the next day is over for one sitting, and after the end the learned concepts are asked again. With neither it only asks the next. */
export async function continueNow(deps: PractisingDeps, output: PracticeOutput, visit: string): Promise<PractisingView> {
  const over = overIn(await read(deps, output));
  if (over === "waiting") await deps.repos.practice.addSkip(output.id);
  if (over === "learned") await deps.repos.practice.keepGoing(output.id);
  return nextQuestion(deps, output, { visit });
}

interface Now {
  course: Course;
  record?: PracticeRecord;
  /** Questions nobody has answered that still fit the practice as it is. */
  ready: PracticeQuestion[];
  /** Every question, and the answers, in order. */
  written: PracticeQuestion[];
  answers: PracticeAnswer[];
  events: PracticeEvent[];
  states: UnitState[];
  batch?: PracticeBatch;
  job?: GenerationJob;
  at: number;
}

async function read(deps: PractisingDeps, output: PracticeOutput): Promise<Now> {
  const { practice } = deps.repos;
  const at = Date.parse(practice.now());
  const [record, written, answers, skips, batch] = await Promise.all([practice.get(output.id), practice.questions(output.id), practice.answers(output.id), practice.skips(output.id), practice.lastBatch(output.id)]);
  const rule = progressionRule(record?.rule ?? "") ?? DEFAULT_RULE;
  const course: Course = {
    ground: groundOf(output.payload),
    rule,
    // A number this practice began without takes its default; one it began with is never changed.
    ruleParams: { ...defaultsOf(rule.params), ...record?.params.rule },
    pickParams: { ...PICK_DEFAULTS, ...(record?.params.pick as Partial<PickParams> | undefined) },
  };
  const byId = new Map(written.map((question) => [question.id, question]));
  const events: PracticeEvent[] = [
    ...answers.flatMap((answer): PracticeEvent[] => {
      const question = byId.get(answer.questionId);
      return question ? [{ kind: "answer", at: Date.parse(answer.answeredAt), track: question.track, level: question.levelIntended, target: question.target, concepts: question.concepts, links: question.links, questionKind: question.question.kind, outcome: answer.outcome, paired: answer.paired }] : [];
    }),
    ...skips.map((when): PracticeEvent => ({ kind: "continue", at: Date.parse(when) })),
  ].sort((a, b) => a.at - b.at);
  const answered = new Set(answers.map((answer) => answer.questionId));
  const on = new Map(course.ground.concepts.map((concept) => [concept.id, concept]));
  const links = new Set(course.ground.links.map((link) => link.id));
  // A question on a concept turned off or said differently since, or on a rejected link, is left out; it fits again if that is taken back.
  const ready = written.filter((question) => !answered.has(question.id) && question.concepts.every((id) => on.has(id) && on.get(id)!.detail === question.details[id]) && question.links.every((id) => links.has(id)));
  const job = batch?.jobId ? await deps.jobs.get(batch.jobId) : undefined;
  const states = standings(course, events, at);
  // Until a concept is learned after it: then there is a new end to reach.
  const keptAt = record?.keptGoingAt ? Date.parse(record.keptGoingAt) : undefined;
  course.keptGoing = keptAt !== undefined && states.every((state) => state.standing === "learned" && (state.passedAt ?? 0) <= keptAt);
  return { course, ...(record ? { record } : {}), ready, written, answers, events, states, ...(batch ? { batch } : {}), ...(job ? { job } : {}), at };
}

/** Why there is nothing to ask, when there is not. */
function overIn(now: Now): "empty" | "learned" | "waiting" | undefined {
  if (now.states.length === 0) return "empty";
  if (now.states.every((state) => state.standing === "learned")) return now.course.keptGoing ? undefined : "learned";
  return now.course.rule.wants(now.states).length === 0 ? "waiting" : undefined;
}

function isGoing(deps: PractisingDeps, job: GenerationJob | undefined): boolean {
  return job !== undefined && (["queued", "running", "waiting"].includes(job.status) || (job.status === "failed" && job.retryable && deps.redelivers));
}

/**
 * Whether new questions may be written without the person asking: the last
 * batch went well, and they have answered since. While others can still be
 * asked, half a batch of answers first, so a question the sources cannot give
 * is not asked of the agent again after every answer.
 */
function mayWriteMore(now: Now, hasOther: boolean): boolean {
  if (!now.batch) return true;
  if (now.job && now.job.status !== "done") return false;
  const since = now.answers.filter((answer) => answer.answeredAt > now.batch!.createdAt).length;
  return since >= (hasOther ? Math.ceil(BATCH_QUESTIONS / 2) : 1);
}

/** Whether this visit has all the batches the person's setting gives it. Once they kept going, it has no limit. */
async function isFull(deps: PractisingDeps, output: PracticeOutput, visit: string): Promise<boolean> {
  const { batchesPerVisit } = practiceSettingsOf(output.settings);
  if (batchesPerVisit === 0) return false;
  const so = await deps.repos.practice.visit(output.id, visit);
  return so.batches >= batchesPerVisit && !so.continued;
}

/** How long an answer is taken to need while there is nothing to tell it from. */
const ANSWER_MS = 30_000;
/** How many of the last answers say how fast this person is. */
const PACE_ANSWERS = 20;

/**
 * Whether the questions written would run out before a new batch is there:
 * as many as this person answers in the time the last one took, and one more.
 */
function runsOutSoon(now: Now): boolean {
  const took = now.job?.startedAt && now.job.finishedAt ? Date.parse(now.job.finishedAt) - Date.parse(now.job.startedAt) : undefined;
  const lead = took === undefined ? BATCH_QUESTIONS / 2 : Math.min(BATCH_QUESTIONS, Math.ceil(took / answerMs(now.answers)) + 1);
  return writtenAhead(now.course, now.ready.map(bankQuestion), now.events, now.at) <= lead;
}

/** The usual time from one answer to the next: the middle one, so a break between two does not count. */
function answerMs(answers: readonly PracticeAnswer[]): number {
  const times = answers.slice(-PACE_ANSWERS - 1).map((answer) => Date.parse(answer.answeredAt));
  const gaps = times.slice(1).map((time, index) => time - times[index]!).sort((a, b) => a - b);
  return Math.max(1_000, gaps[Math.floor(gaps.length / 2)] ?? ANSWER_MS);
}

async function startBatch(deps: PractisingDeps, output: PracticeOutput, now: Now, counts: { visit?: string; continued?: boolean }): Promise<{ batch?: PracticeBatch; job?: GenerationJob }> {
  const targets = ahead(now.course, now.ready.map(bankQuestion), now.events, now.at, BATCH_QUESTIONS).map(({ concept, track, level, concepts, links }) => ({ concept, track, level, concepts, links }));
  if (targets.length === 0) return {};
  const number = (now.batch?.number ?? 0) + 1;
  const batch = await deps.repos.practice.addBatch(output.id, number, targets, counts.visit, counts.continued);
  if (!batch) {
    // Another window began it first.
    const theirs = await deps.repos.practice.lastBatch(output.id);
    const job = theirs?.jobId ? await deps.jobs.get(theirs.jobId) : undefined;
    return { ...(theirs ? { batch: theirs } : {}), ...(job ? { job } : {}) };
  }
  const { job } = await deps.jobs.create({ ownerId: output.ownerId, idempotencyKey: `practice-batch:${batch.id}`, kind: PRACTICE_BATCH_JOB, type: output.type, ...(output.projectId ? { projectId: output.projectId } : {}), input: { batchId: batch.id, title: output.title } });
  await deps.repos.practice.setBatchJob(batch.id, job.id);
  deps.schedule(job.id);
  return { batch, job };
}

function view(now: Now, state: PractisingState, open?: PracticeQuestion): PractisingView {
  const step = now.job ? (waitingWords(now.job, "practice")?.words ?? now.job.state[STEP_KEY]) : undefined;
  const due = Math.min(...now.states.flatMap((entry) => (entry.standing === "reached" ? [entry.dueAt!] : [])));
  return {
    state,
    levels: now.course.rule.levels.map(({ id, name, colorSlot }) => ({ id, name, colorSlot })),
    standings: now.states.map(({ concept, track, level, standing, passedAt, dueAt }) => ({ concept, track, level, standing, ...(passedAt !== undefined ? { passedAt: new Date(passedAt).toISOString() } : {}), ...(dueAt !== undefined ? { dueAt: new Date(dueAt).toISOString() } : {}) })),
    summary: summaryOf(now),
    ...(open ? { question: { id: open.id, question: open.question, track: open.track, level: open.levelIntended, target: open.target, concepts: open.concepts, links: open.links } } : {}),
    ...(state === "making" && now.batch ? { making: { written: now.written.filter((question) => question.batchId === now.batch!.id).length, of: now.batch.targets.length, ...(typeof step === "string" ? { step } : {}) } } : {}),
    ...(state === "stuck" && now.job && now.job.status !== "done" ? { problem: failureWords(now.job, "practice") } : {}),
    ...(state === "waiting" && Number.isFinite(due) ? { dueAt: new Date(due).toISOString() } : {}),
  };
}

function summaryOf(now: Now): PractisingView["summary"] {
  const answered = now.answers.filter((answer) => answer.outcome !== "skipped");
  const checks = now.states.map((state) => state.checkAt);
  const checkAt = checks.length > 0 && checks.every((at) => at !== undefined) ? Math.max(...checks) : undefined;
  return {
    answered: answered.length,
    skips: now.events.filter((event) => event.kind === "continue").length,
    ...(answered[0] ? { startedAt: answered[0].answeredAt } : {}),
    ...(checkAt !== undefined ? { checkAt: new Date(checkAt).toISOString() } : {}),
  };
}

function bankQuestion(question: PracticeQuestion): BankQuestion {
  return { id: question.id, track: question.track, level: question.levelIntended, target: question.target, concepts: question.concepts, links: question.links, kind: question.question.kind };
}

