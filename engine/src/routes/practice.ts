/**
 * Practising (docs/api.md, "Practising"; engine/docs/practice.md).
 *
 *   GET  /v1/outputs/:id/practice            → 200 { practice }          how it stands, changing nothing
 *   POST /v1/outputs/:id/practice/next       { make? } → 200 { practice }   the next question; begins the practice the first time
 *   POST /v1/outputs/:id/practice/answer     { question, response } or { question, skip: true } → 200 { answer }
 *   POST /v1/outputs/:id/practice/continue   → 200 { practice }          goes on without waiting for the next day
 */
import { answerQuestion, continueNow, lookAt, nextQuestion, type PracticeOutput, type PractisingDeps } from "../engines/practice/practising";
import { authenticate, errorResponse, json, notFound, readJsonObject } from "../http";
import type { JsonValue } from "../studio/types";
import type { WorkerExecutionContext } from "../types";
import { scheduleJob, type EngineDeps } from "../wiring";

/** The practice named, when it is this person's. */
async function ownedPractice(request: Request, id: string, deps: EngineDeps): Promise<{ output: PracticeOutput } | { response: Response }> {
  const auth = await authenticate(request, deps.clientToken);
  if ("response" in auth) return auth;
  const stored = await deps.repos.outputs.get(id);
  if (!stored || stored.ownerId !== auth.ownerId || stored.archivedAt) return { response: notFound("Output not found") };
  const output = deps.registry.served(stored);
  if (output.type !== "practice") return { response: errorResponse("not_a_practice", "Only a practice is practised.", 409) };
  return { output: output as unknown as PracticeOutput };
}

function practising(deps: EngineDeps, ctx: WorkerExecutionContext): PractisingDeps {
  return { repos: deps.repos, jobs: deps.jobs, schedule: (jobId) => scheduleJob(deps, jobId, ctx), redelivers: deps.queue !== undefined };
}

export async function getPractice(request: Request, id: string, deps: EngineDeps, ctx: WorkerExecutionContext): Promise<Response> {
  const owned = await ownedPractice(request, id, deps);
  if ("response" in owned) return owned.response;
  return json({ practice: await lookAt(practising(deps, ctx), owned.output) });
}

export async function practiceAction(request: Request, id: string, action: "next" | "answer" | "continue", deps: EngineDeps, ctx: WorkerExecutionContext): Promise<Response> {
  const owned = await ownedPractice(request, id, deps);
  if ("response" in owned) return owned.response;
  const use = practising(deps, ctx);
  if (action === "continue") return json({ practice: await continueNow(use, owned.output) });
  const read = await readJsonObject(request);
  if ("response" in read) return read.response;
  const { body } = read;
  if (action === "next") return json({ practice: await nextQuestion(use, owned.output, body.make === true) });
  if (typeof body.question !== "string" || (body.skip !== true && body.response === undefined)) return errorResponse("invalid_request", "Send the question's id, with a response or skip: true.", 400);
  const answer = await answerQuestion(use, owned.output, body.question, body.skip === true ? undefined : (body.response as JsonValue));
  if (answer === undefined) return notFound("Question not found");
  if (answer === "unanswered") return errorResponse("invalid_request", "The response holds no answer to this question.", 400);
  return json({ answer: { question: answer.questionId, outcome: answer.outcome, earned: answer.earned } });
}
