/**
 * Practising (docs/api.md, "Practising"; engine/docs/practice.md).
 *
 *   GET  /v1/outputs/:id/practice            → 200 { practice }          how it stands, changing nothing
 *   POST /v1/outputs/:id/practice/next       { visit, make?, more? } → 200 { practice }   the next question; begins the practice the first time
 *   POST /v1/outputs/:id/practice/answer     { question, response } or { question, skip: true } → 200 { answer }
 *   POST /v1/outputs/:id/practice/continue   { visit } → 200 { practice }          goes on without waiting for the next day, or after the end
 *   PUT  /v1/outputs/:id/practice/settings   the settings to change → 200 { output }
 */
import { answerQuestion, continueNow, lookAt, nextQuestion, type PracticeOutput, type PractisingDeps } from "../engines/practice/practising";
import { changePracticeSettings } from "../engines/practice/settings";
import { authenticate, errorResponse, json, notFound, readJsonObject } from "../http";
import type { Settings } from "../studio/repositories/projects";
import type { JsonValue } from "../studio/types";
import type { WorkerExecutionContext } from "../types";
import { scheduleJob, type EngineDeps } from "../wiring";
import { fullOutput } from "./outputs";

/** The longest id a client may give its visit. */
const MAX_VISIT = 100;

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
  const read = await readJsonObject(request);
  if ("response" in read) return read.response;
  const { body } = read;
  if (action !== "answer") {
    const { visit } = body;
    if (typeof visit !== "string" || !visit || visit.length > MAX_VISIT) return errorResponse("invalid_request", `Send visit: your own id for this visit, up to ${MAX_VISIT} characters.`, 400);
    if (action === "continue") return json({ practice: await continueNow(use, owned.output, visit) });
    const asked = body.more === true ? "more" : body.make === true ? "make" : undefined;
    return json({ practice: await nextQuestion(use, owned.output, { visit, ...(asked ? { asked } : {}) }) });
  }
  if (typeof body.question !== "string" || (body.skip !== true && body.response === undefined)) return errorResponse("invalid_request", "Send the question's id, with a response or skip: true.", 400);
  const answer = await answerQuestion(use, owned.output, body.question, body.skip === true ? undefined : (body.response as JsonValue));
  if (answer === undefined) return notFound("Question not found");
  if (answer === "unanswered") return errorResponse("invalid_request", "The response holds no answer to this question.", 400);
  return json({ answer: { question: answer.questionId, outcome: answer.outcome, earned: answer.earned } });
}

/** Changes how a made practice works, from the next question on. What is not named stays. */
export async function practiceSettings(request: Request, id: string, deps: EngineDeps): Promise<Response> {
  const owned = await ownedPractice(request, id, deps);
  if ("response" in owned) return owned.response;
  const read = await readJsonObject(request);
  if ("response" in read) return read.response;
  const changed = changePracticeSettings(owned.output.settings, read.body);
  if (!changed.ok) return errorResponse("invalid_settings", `${changed.issues.map((issue) => issue.message).join(". ")}.`, 400);
  await deps.repos.outputs.setSettings(id, { ...changed.settings } as Settings);
  return json({ output: fullOutput(deps, deps.registry.served((await deps.repos.outputs.getPlaced(id))!)) });
}
