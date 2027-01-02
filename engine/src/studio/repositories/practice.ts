/**
 * What was asked and answered in practices (migrations/0025 to 0028): the questions
 * written, in batches, the answers, and each time the person went on without
 * waiting. The answers and those skips are the log a practice's progress is
 * replayed from. Every row belongs to the practice's output and goes with it.
 */
import type { PracticeTrack } from "../../engines/practice/contract";
import type { QuestionOutcome, QuizQuestion } from "../../engines/quiz/schema";
import type { JsonValue } from "../types";
import { all, compact, first, fromJson, opt, run, toJson, type RepositoryContext } from "./shared";

/** A practice that has begun: the rule it follows, with its numbers. */
export interface PracticeRecord {
  outputId: string;
  rule: string;
  params: { rule?: Record<string, unknown>; pick?: Record<string, unknown> };
  /** The question picked and not answered yet. */
  currentId?: string;
  /** When the person kept going after learning every concept. */
  keptGoingAt?: string;
}

export interface BatchTarget {
  concept: string;
  track: PracticeTrack;
  level: number;
  concepts: string[];
  links: string[];
}

export interface PracticeBatch {
  id: string;
  outputId: string;
  number: number;
  jobId?: string;
  targets: BatchTarget[];
  createdAt: string;
}

export interface PracticeQuestion {
  id: string;
  batchId: string;
  /** Which of its batch's targets it is for, from 0. */
  slot: number;
  question: QuizQuestion;
  track: PracticeTrack;
  levelIntended: number;
  levelReason: string;
  target: string;
  concepts: string[];
  links: string[];
  /** What each of its concepts was said to be when it was written. */
  details: Record<string, string>;
}

export interface PracticeAnswer {
  questionId: string;
  response?: JsonValue;
  outcome: QuestionOutcome;
  earned: number;
  paired: boolean;
  answeredAt: string;
}

interface QuestionRow {
  id: string;
  batch_id: string;
  slot: number;
  question_json: string;
  track: string;
  level_intended: number;
  level_reason: string;
  target: string;
  concepts_json: string;
  links_json: string;
  details_json: string;
}

interface AnswerRow {
  question_id: string;
  response_json: string | null;
  outcome: string;
  earned: number;
  paired: number;
  answered_at: string;
}

interface BatchRow {
  id: string;
  output_id: string;
  number: number;
  job_id: string | null;
  targets_json: string;
  created_at: string;
}

export class PracticeRepository {
  constructor(private readonly ctx: RepositoryContext) {}

  /** The time rows are written at, so what is due is told by the same clock. */
  now(): string {
    return this.ctx.now();
  }

  async get(outputId: string): Promise<PracticeRecord | undefined> {
    const row = await first<{ rule: string; params_json: string; current_id: string | null; kept_going_at: string | null }>(this.ctx.db, "SELECT rule, params_json, current_id, kept_going_at FROM practices WHERE output_id = ?", outputId);
    return row ? compact({ outputId, rule: row.rule, params: fromJson<PracticeRecord["params"]>(row.params_json, {}), currentId: opt(row.current_id), keptGoingAt: opt(row.kept_going_at) }) : undefined;
  }

  /** Begins the practice; one that has begun keeps its rule and its numbers. */
  async begin(outputId: string, rule: string, params: PracticeRecord["params"]): Promise<PracticeRecord> {
    const now = this.ctx.now();
    await run(this.ctx.db, "INSERT INTO practices (output_id, rule, params_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (output_id) DO NOTHING", outputId, rule, toJson(params), now, now);
    return (await this.get(outputId))!;
  }

  async setCurrent(outputId: string, questionId: string | null): Promise<void> {
    await run(this.ctx.db, "UPDATE practices SET current_id = ?, updated_at = ? WHERE output_id = ?", questionId, this.ctx.now(), outputId);
  }

  async keepGoing(outputId: string): Promise<void> {
    await run(this.ctx.db, "UPDATE practices SET kept_going_at = ?, updated_at = ? WHERE output_id = ?", this.ctx.now(), this.ctx.now(), outputId);
  }

  /** The next batch, when nobody made it first. `visit` is the one it counts in; `continued`: the person kept going once that was full. */
  async addBatch(outputId: string, number: number, targets: BatchTarget[], visit?: string, continued = false): Promise<PracticeBatch | undefined> {
    const id = this.ctx.newId();
    await run(this.ctx.db, "INSERT INTO practice_batches (id, output_id, number, targets_json, visit, continued, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (output_id, number) DO NOTHING", id, outputId, number, toJson(targets), visit ?? null, continued ? 1 : 0, this.ctx.now());
    return this.batch(id);
  }

  async batch(id: string): Promise<PracticeBatch | undefined> {
    const row = await first<BatchRow>(this.ctx.db, "SELECT * FROM practice_batches WHERE id = ?", id);
    return row ? batchFrom(row) : undefined;
  }

  async lastBatch(outputId: string): Promise<PracticeBatch | undefined> {
    const row = await first<BatchRow>(this.ctx.db, "SELECT * FROM practice_batches WHERE output_id = ? ORDER BY number DESC LIMIT 1", outputId);
    return row ? batchFrom(row) : undefined;
  }

  /** How many batches count in this visit, and whether the person kept going once it was full. */
  async visit(outputId: string, visit: string): Promise<{ batches: number; continued: boolean }> {
    const row = await first<{ n: number; continued: number | null }>(this.ctx.db, "SELECT COUNT(*) AS n, MAX(continued) AS continued FROM practice_batches WHERE output_id = ? AND visit = ?", outputId, visit);
    return { batches: row?.n ?? 0, continued: row?.continued === 1 };
  }

  async setBatchJob(id: string, jobId: string): Promise<void> {
    await run(this.ctx.db, "UPDATE practice_batches SET job_id = ? WHERE id = ?", jobId, id);
  }

  /** Every question written for the practice, in the order they were written. */
  async questions(outputId: string): Promise<PracticeQuestion[]> {
    return (await all<QuestionRow>(this.ctx.db, "SELECT * FROM practice_questions WHERE output_id = ? ORDER BY created_at, rowid", outputId)).map(questionFrom);
  }

  async addQuestion(outputId: string, question: PracticeQuestion): Promise<void> {
    await run(
      this.ctx.db,
      "INSERT INTO practice_questions (id, output_id, batch_id, slot, question_json, track, level_intended, level_reason, target, concepts_json, links_json, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      question.id,
      outputId,
      question.batchId,
      question.slot,
      toJson(question.question),
      question.track,
      question.levelIntended,
      question.levelReason,
      question.target,
      toJson(question.concepts),
      toJson(question.links),
      toJson(question.details),
      this.ctx.now(),
    );
  }

  /** Keeps a question again with what was judged of its cites. */
  async setQuestion(id: string, question: QuizQuestion): Promise<void> {
    await run(this.ctx.db, "UPDATE practice_questions SET question_json = ? WHERE id = ?", toJson(question), id);
  }

  async answers(outputId: string): Promise<PracticeAnswer[]> {
    return (await all<AnswerRow>(this.ctx.db, "SELECT * FROM practice_answers WHERE output_id = ? ORDER BY answered_at, rowid", outputId)).map(answerFrom);
  }

  /** Keeps an answer. A question is answered once: a second answer gets the first one back. */
  async addAnswer(outputId: string, answer: Omit<PracticeAnswer, "answeredAt">): Promise<PracticeAnswer> {
    await run(
      this.ctx.db,
      "INSERT INTO practice_answers (id, output_id, question_id, response_json, outcome, earned, paired, answered_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (question_id) DO NOTHING",
      this.ctx.newId(),
      outputId,
      answer.questionId,
      answer.response === undefined ? null : toJson(answer.response),
      answer.outcome,
      answer.earned,
      answer.paired ? 1 : 0,
      this.ctx.now(),
    );
    return answerFrom((await first<AnswerRow>(this.ctx.db, "SELECT * FROM practice_answers WHERE question_id = ?", answer.questionId))!);
  }

  /** When the person went on without waiting, oldest first. */
  async skips(outputId: string): Promise<string[]> {
    return (await all<{ at: string }>(this.ctx.db, "SELECT at FROM practice_skips WHERE output_id = ? ORDER BY at, rowid", outputId)).map((row) => row.at);
  }

  async addSkip(outputId: string): Promise<void> {
    await run(this.ctx.db, "INSERT INTO practice_skips (id, output_id, at) VALUES (?, ?, ?)", this.ctx.newId(), outputId, this.ctx.now());
  }
}

function batchFrom(row: BatchRow): PracticeBatch {
  return compact({ id: row.id, outputId: row.output_id, number: row.number, jobId: opt(row.job_id), targets: fromJson<BatchTarget[]>(row.targets_json, []), createdAt: row.created_at });
}

function questionFrom(row: QuestionRow): PracticeQuestion {
  return {
    id: row.id,
    batchId: row.batch_id,
    slot: row.slot,
    question: fromJson<QuizQuestion>(row.question_json, {} as QuizQuestion),
    track: row.track as PracticeTrack,
    levelIntended: row.level_intended,
    levelReason: row.level_reason,
    target: row.target,
    concepts: fromJson<string[]>(row.concepts_json, []),
    links: fromJson<string[]>(row.links_json, []),
    details: fromJson<Record<string, string>>(row.details_json, {}),
  };
}

function answerFrom(row: AnswerRow): PracticeAnswer {
  return compact({ questionId: row.question_id, response: row.response_json === null ? undefined : fromJson<JsonValue>(row.response_json, null), outcome: row.outcome as QuestionOutcome, earned: row.earned, paired: row.paired === 1, answeredAt: row.answered_at });
}
