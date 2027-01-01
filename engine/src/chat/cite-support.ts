/**
 * Whether a cited quote supports the sentence it sits on (docs/guide/cite-checking.md, "Does the quote support the
 * sentence?"). The word-for-word check (blocks.ts) proves a quote is really in its passage; this asks the person's own
 * agent, in a fresh turn with no tools and no sight of the conversation, whether the passage backs up what the
 * sentence says. It only reads: each cite of the reply gets a verdict and a one-line reason, kept on the cite, and
 * nothing in the reply is changed or taken out.
 *
 * It runs on demand (`POST /v1/chats/:id/messages/:messageId/check-cites`) or, with the person's setting on, after
 * every reply of their agent is done. Either way the reply is shown first and the marks arrive after.
 */
import type { Cite } from "../cards/contract";
import { isRecord } from "../net";
import type { Message, Session, StudioRepositories } from "../studio/repositories";
import type { JsonValue } from "../studio/types";
import type { TurnPick } from "./agent/connector";
import type { AgentWork, WorkEnd } from "./agent/work";
import { plainWords } from "./blocks";
import type { ChatService } from "./service";

/** How a passage stands with the sentence that cites it; `unjudged` when no verdict could be read for it. */
export type Support = "supports" | "partly" | "not" | "unjudged";

export const SUPPORTS: readonly Support[] = ["supports", "partly", "not"];

/** Kept on a reply's cite once its check has run. */
export interface CiteSupport {
  verdict: Support;
  /** One short line, in the checker's words. */
  reason?: string;
}

/** Where a reply's check stands, kept on the reply (`citeCheck`). */
export interface CiteCheck {
  state: "running" | "done" | "failed";
  startedAt: string;
  endedAt?: string;
  /** With `failed`: how the checker's turn ended. */
  problem?: string;
  /** Checked before the reply was shown: how many cites the agent fixed after hearing the verdicts. */
  fixed?: number;
}

/** One cite the checker is shown: the sentence, the quote, and the whole passage. */
export interface SupportItem {
  /** The cite's index in the reply's `cites`. */
  cite: number;
  sentence: string;
  quote: string;
  passage: string;
  /** The passages just before and after it in the same source, for context only: a claim the next sentence backs is not flagged. */
  before?: string;
  after?: string;
}

/** What the checker reads of one item. */
export type CheckerItem = Pick<SupportItem, "sentence" | "quote" | "passage" | "before" | "after">;

/** Where "Check that cites support what they say" is kept in `owner_settings`. */
export const CHECK_EVERY_ANSWER_KEY = "chat.check-cites";

/** A check still marked running this long after it began died with the engine; it can be started again. */
export const STALE_CHECK_MS = 15 * 60_000;

/**
 * The most one turn of the checker is given. A course's worth of cites in one answer is long enough that one slip in it
 * loses every verdict, so a longer list is judged in several turns.
 */
const TURN_ITEMS = 60;
const TURN_CHARS = 150_000;

/** Longest one reason is kept. */
const MAX_REASON = 200;

/** What a check needs of the engine. */
export interface CiteCheckDeps {
  repos: StudioRepositories;
  /** The person's own agent for a turn of work; absent, nothing can be checked. */
  work?: Pick<AgentWork, "run">;
  /** Who answers the chat: the checker runs on the same agent, model and effort. */
  chat?: Pick<ChatService, "answering">;
}

/** Whether this owner turned on checking cites for support (chat answers and made things); off when not said. */
export async function checksEveryAnswer(repos: Pick<StudioRepositories, "ownerSettings">, ownerId: string): Promise<boolean> {
  return (await repos.ownerSettings.get(ownerId, CHECK_EVERY_ANSWER_KEY)) === true;
}

/**
 * The sentence each cite of a reply sits on, by cite index: the words of the paragraph, list item, table row, point
 * or idea it ends, or the words a link to it sits in. A cite used in several places is judged against the first.
 */
export function citedSentences(pieces: readonly unknown[]): Map<number, string> {
  const found = new Map<number, string>();
  const keep = (cite: unknown, words: string) => {
    if (typeof cite === "number" && Number.isInteger(cite) && cite >= 0 && words && !found.has(cite)) found.set(cite, words);
  };
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!isRecord(node) || node.failure === true) return;
    // The most precise place first: a list's items before the list.
    for (const key of ["items", "rows", "nodes"]) visit(node[key]);
    const words = wordsOf(node);
    for (const value of [node.text, node.detail, ...(Array.isArray(node.cells) ? node.cells : [])]) {
      if (typeof value !== "string") continue;
      for (const link of value.matchAll(/\]\(cite:(\d+)\)/g)) keep(Number(link[1]), words);
    }
    if (Array.isArray(node.cites)) for (const cite of node.cites) keep(cite, words);
  };
  visit(pieces);
  return found;
}

function wordsOf(node: Record<string, unknown>): string {
  if (Array.isArray(node.cells)) return node.cells.map((cell) => plainWords(String(cell ?? ""))).filter(Boolean).join(" | ");
  const text = typeof node.text === "string" ? plainWords(node.text).trim() : "";
  const detail = typeof node.detail === "string" ? plainWords(node.detail).trim() : "";
  return [text, detail].filter(Boolean).join(": ");
}

/** The items to judge in a reply: every cite with a quote, the sentence it sits on and its whole passage. */
export async function supportItems(repos: StudioRepositories, content: Record<string, unknown>): Promise<SupportItem[]> {
  const cites = Array.isArray(content.cites) ? (content.cites as unknown[]) : [];
  const sentences = citedSentences(Array.isArray(content.pieces) ? content.pieces : []);
  const chunks = new Map<string, Array<{ id: string; text: string }> | undefined>();
  const items: SupportItem[] = [];
  for (const [index, sentence] of [...sentences].sort(([a], [b]) => a - b)) {
    const cite = cites[index];
    if (!isRecord(cite) || typeof cite.quote !== "string" || !cite.quote.trim() || typeof cite.sourceId !== "string" || typeof cite.chunkId !== "string") continue;
    if (!chunks.has(cite.sourceId)) {
      const source = await repos.sources.get(cite.sourceId);
      chunks.set(cite.sourceId, source ? (await repos.sources.listChunks(source.contentHash)).filter((chunk) => chunk.text.trim()) : undefined);
    }
    const list = chunks.get(cite.sourceId) ?? [];
    const at = list.findIndex((chunk) => chunk.id === cite.chunkId);
    if (at >= 0) items.push({ cite: index, sentence, quote: cite.quote.trim(), passage: list[at]!.text.trim(), ...neighbours(list.map((chunk) => chunk.text), at) });
  }
  return items;
}

/** The text before and after passage `at` in the same source's passages, for the checker's context. */
export function neighbours(texts: readonly string[], at: number): { before?: string; after?: string } {
  const before = at > 0 ? texts[at - 1]?.trim() : undefined;
  const after = texts[at + 1]?.trim();
  return { ...(before ? { before } : {}), ...(after ? { after } : {}) };
}

export const CHECKER_SYSTEM_PROMPT = [
  "You check whether quotes from a person's sources support the sentences that cite them.",
  "Each item has a sentence, the words it quotes, the whole passage those words come from, and the text just before and after that passage in the same source, for context.",
  "Judge each item from the passage and its surrounding text: do they back up what the sentence says? Your own knowledge does not count.",
  "The bar for flagging is high. Wrong flags cost the person time, so flag only what you are sure of.",
  '- "supports": the passage backs it up. A paraphrase, a summary, a unit conversion or simple arithmetic from what the passage says counts as supported. When you are unsure, answer "supports".',
  '- "partly": only when a specific part of the sentence (a number, a name, a condition, a claim) is not in the passage, or the sentence drops a qualification the passage makes.',
  '- "not": only when the passage clearly does not say it, or says the opposite.',
  'Judge only what the sentence says the passage says. A statement about what the sources do not cover, do not say, or only touch on is not a claim to check against the passage, and neither are framing words such as "the sources say" or "according to your notes": no passage can show what the sources lack. A sentence like "The sources do not explain X in detail; they say only that Y" is "supports" when the passage says Y.',
  'For "partly" and "not", the reason must name exactly what is missing or contradicted, in under 20 plain words. A flag with no concrete reason counts as "supports".',
  'Answer with JSON only, nothing before or after it: {"verdicts":[{"item":1,"verdict":"supports","reason":"..."}]}, one entry per item.',
].join("\n");

/** Whether two items show the checker the same text. */
function sameText(a: CheckerItem | undefined, b: CheckerItem): boolean {
  return a !== undefined && a.passage === b.passage && a.before === b.before && a.after === b.after;
}

/** The checker's prompt: the items, numbered from 1, and nothing else. A passage several items in a row share is given once. */
export function checkerPrompt(items: readonly CheckerItem[]): string {
  let shown = 0;
  const blocks = items.map((item, index) => {
    const head = [`Item ${index + 1}`, `Sentence: ${item.sentence}`, `Quote: ${item.quote}`];
    if (sameText(items[index - 1], item)) return [...head, `Passage and surrounding text: the same as item ${shown + 1}.`].join("\n");
    shown = index;
    return [
      ...head,
      `Passage:\n${item.passage}`,
      ...(item.before ? [`Surrounding text, just before the passage (context only):\n${item.before}`] : []),
      ...(item.after ? [`Surrounding text, just after the passage (context only):\n${item.after}`] : []),
    ].join("\n");
  });
  return `${blocks.join("\n\n---\n\n")}\n\nJudge all ${items.length} item${items.length === 1 ? "" : "s"}.`;
}

/** A verdict for each of `count` items from the checker's words; an item with no verdict that can be read is `unjudged`. */
export function readVerdicts(text: string | undefined, count: number): CiteSupport[] {
  const out: CiteSupport[] = Array.from({ length: count }, () => ({ verdict: "unjudged" }));
  const parsed = looseJson(text ?? "");
  const list = isRecord(parsed) && Array.isArray(parsed.verdicts) ? parsed.verdicts : Array.isArray(parsed) ? parsed : singly(text ?? "");
  list.forEach((entry, position) => {
    if (!isRecord(entry)) return;
    const index = typeof entry.item === "number" && Number.isInteger(entry.item) ? entry.item - 1 : position;
    const said = typeof entry.verdict === "string" ? entry.verdict.trim().toLowerCase() : "";
    // Unsure is supported: the checker is told so.
    const verdict = UNSURE.has(said) ? "supports" : said;
    if (index < 0 || index >= count || out[index]!.verdict !== "unjudged" || !(SUPPORTS as readonly string[]).includes(verdict)) return;
    const reason = typeof entry.reason === "string" ? entry.reason.replace(/\s+/g, " ").trim().slice(0, MAX_REASON) : "";
    // A flag with no concrete reason is not a flag.
    if (verdict !== "supports" && reason.split(" ").filter(Boolean).length < 3) {
      out[index] = { verdict: "supports" };
      return;
    }
    out[index] = { verdict: verdict as Support, ...(reason ? { reason } : {}) };
  });
  return out;
}

const UNSURE = new Set(["unsure", "unclear", "uncertain", "not sure"]);

/** The verdicts that can be read one at a time, when a slip somewhere spoils the whole; only ones that say which item they are on. */
function singly(text: string): unknown[] {
  return (text.match(/\{[^{}]*\}/g) ?? []).flatMap((piece) => {
    try {
      const entry: unknown = JSON.parse(piece);
      return isRecord(entry) && typeof entry.item === "number" ? [entry] : [];
    } catch {
      return [];
    }
  });
}

/** JSON as the agent wrote it: alone, in a fenced block, or with words around it. */
function looseJson(text: string): unknown {
  const tries = [text.trim(), /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1]?.trim() ?? "", text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)];
  for (const candidate of tries) {
    if (!candidate) continue;
    try {
      return JSON.parse(candidate);
    } catch {
      // The next way of reading it.
    }
  }
  return undefined;
}

/**
 * Starts checking a finished reply's cites and answers at once with the reply marked as being checked; the check runs
 * in `background`. Refused when the reply is still being written, has nothing to check, is already being checked, or
 * no agent is set up.
 */
export async function startCiteCheck(
  deps: CiteCheckDeps,
  input: { ownerId: string; chat: Session; message: Message },
  background: (work: Promise<unknown>) => void,
  now: () => number = Date.now,
): Promise<{ message: Message } | { problem: "unavailable" | "writing" | "nothing" | "running" }> {
  const { repos, work } = deps;
  if (!work) return { problem: "unavailable" };
  const content = input.message.content;
  if (input.message.role !== "assistant" || !isRecord(content)) return { problem: "nothing" };
  if (content.state === "running") return { problem: "writing" };
  const check = isRecord(content.citeCheck) ? (content.citeCheck as unknown as CiteCheck) : undefined;
  if (check?.state === "running" && now() - Date.parse(check.startedAt) < STALE_CHECK_MS) return { problem: "running" };
  const items = await supportItems(repos, content);
  if (items.length === 0) return { problem: "nothing" };
  const startedAt = new Date(now()).toISOString();
  const marked = await repos.sessions.updateContent(input.message.id, { ...content, citeCheck: { state: "running", startedAt } });
  background(
    runCheck(deps, input, items, startedAt, now).catch(async (error) => {
      console.warn(`Checking the cites of ${input.message.id} failed: ${error instanceof Error ? error.message : String(error)}`);
      await settle(repos, input.message.id, startedAt, { state: "failed", startedAt, endedAt: new Date(now()).toISOString(), problem: "error" }).catch(() => undefined);
    }),
  );
  return { message: marked ?? input.message };
}

/**
 * Fresh turns of the person's agent, with no tools and nothing but the items, judging each: how they ended, as one
 * turn's end, and a verdict per item when the first finished (`unjudged` for one with none that can be read). A list
 * too long for one turn is split, with the items on one passage together; what a longer list is left with unjudged is
 * asked once more. Shared by the chat and the makers (engines/cite-support.ts).
 */
export async function judgeSupport(
  work: Pick<AgentWork, "run">,
  items: readonly CheckerItem[],
  turn: { turnId: string; target: { type: string; id: string }; pick?: TurnPick; signal?: AbortSignal },
): Promise<{ end: WorkEnd; verdicts?: CiteSupport[] }> {
  const verdicts: CiteSupport[] = items.map(() => ({ verdict: "unjudged" }));
  const ends: WorkEnd[] = [];
  const judge = async (places: readonly number[]): Promise<boolean> => {
    for (const part of turnsOf(items, places)) {
      const asked = part.map((place) => items[place]!);
      const end = await judgeTurn(work, asked, { ...turn, turnId: ends.length === 0 ? turn.turnId : `${turn.turnId}-${ends.length + 1}` });
      ends.push(end);
      if (end.outcome !== "done") return false;
      readVerdicts(end.text, asked.length).forEach((verdict, index) => (verdicts[part[index]!] = verdict));
    }
    return true;
  };
  const finished = await judge(items.map((_, place) => place));
  const left = verdicts.flatMap((verdict, place) => (verdict.verdict === "unjudged" ? [place] : []));
  // None at all is a checker that does not answer as asked; asking again would only cost.
  if (finished && ends.length > 1 && left.length > 0 && left.length < items.length) await judge(left);
  const end = joined(ends);
  return ends[0]?.outcome === "done" ? { end, verdicts } : { end };
}

/** The items at `places` split into what one turn is given, those on the same passage side by side. */
function turnsOf(items: readonly CheckerItem[], places: readonly number[]): number[][] {
  const byText = new Map<string, number[]>();
  for (const place of places) {
    const { passage, before, after } = items[place]!;
    const key = JSON.stringify([passage, before, after]);
    byText.set(key, [...(byText.get(key) ?? []), place]);
  }
  const turns: number[][] = [];
  let chars = 0;
  for (const place of [...byText.values()].flat()) {
    const item = items[place]!;
    const last = turns.at(-1);
    const own = item.sentence.length + item.quote.length;
    const text = item.passage.length + (item.before?.length ?? 0) + (item.after?.length ?? 0);
    const more = own + (last && sameText(items[last.at(-1)!], item) ? 0 : text);
    if (!last || last.length >= TURN_ITEMS || chars + more > TURN_CHARS) {
      turns.push([place]);
      chars = own + text;
    } else {
      last.push(place);
      chars += more;
    }
  }
  return turns;
}

/** Several turns' ends as one: done when the first was, with what they all used. */
function joined(ends: readonly WorkEnd[]): WorkEnd {
  const [first, ...rest] = ends;
  return rest.reduce<WorkEnd>(
    (sum, end) => ({
      ...sum,
      ...(sum.tokensIn !== undefined || end.tokensIn !== undefined ? { tokensIn: (sum.tokensIn ?? 0) + (end.tokensIn ?? 0) } : {}),
      ...(sum.tokensOut !== undefined || end.tokensOut !== undefined ? { tokensOut: (sum.tokensOut ?? 0) + (end.tokensOut ?? 0) } : {}),
      durationMs: sum.durationMs + end.durationMs,
    }),
    first!,
  );
}

function judgeTurn(work: Pick<AgentWork, "run">, items: readonly CheckerItem[], turn: { turnId: string; target: { type: string; id: string }; pick?: TurnPick; signal?: AbortSignal }): Promise<WorkEnd> {
  return work.run({
    turnId: turn.turnId,
    systemPrompt: CHECKER_SYSTEM_PROMPT,
    prompt: checkerPrompt(items),
    instructions: "No tools here: answer in words, with the JSON asked for.",
    tools: [],
    work: null,
    step: async () => undefined,
    heartbeat: async () => undefined,
    target: turn.target,
    ...(turn.pick ? { pick: turn.pick } : {}),
    ...(turn.signal ? { signal: turn.signal } : {}),
  });
}

async function runCheck(deps: CiteCheckDeps, input: { ownerId: string; chat: Session; message: Message }, items: SupportItem[], startedAt: string, now: () => number): Promise<void> {
  const { repos, work } = deps;
  const settings = input.chat.settings;
  const picked = await deps.chat?.answering(input.ownerId, typeof settings.answerer === "string" ? settings.answerer : undefined, typeof settings.effort === "string" ? settings.effort : undefined);
  const pick: TurnPick = { ...(picked?.agent ? { agent: picked.agent } : {}), ...(picked?.model ? { model: picked.model } : {}), ...(picked?.effort ? { effort: picked.effort } : {}) };
  const { end, verdicts } = await judgeSupport(work!, items, { turnId: `cites-${input.message.id.replace(/[^A-Za-z0-9-]/g, "-").slice(0, 60)}-${now().toString(36)}`, target: { type: "cite-check", id: input.message.id }, pick });
  await repos.usage.record(
    { ownerId: input.ownerId, ...(input.chat.projectId ? { projectId: input.chat.projectId } : {}), sessionId: input.chat.id },
    {
      provider: `agent:${end.agent ?? pick.agent ?? "agent"}`,
      model: end.model ?? end.agent ?? pick.agent ?? "agent",
      task: "chat",
      ...(end.tokensIn !== undefined ? { tokensIn: end.tokensIn } : {}),
      ...(end.tokensOut !== undefined ? { tokensOut: end.tokensOut } : {}),
      // The person's own subscription pays for it; Open Sourcebook spends nothing.
      usd: 0,
      latencyMs: end.durationMs,
      ok: end.outcome === "done",
    },
  );
  const endedAt = new Date(now()).toISOString();
  if (!verdicts) {
    await settle(repos, input.message.id, startedAt, { state: "failed", startedAt, endedAt, problem: end.problem ?? "error" });
    return;
  }
  const byCite = new Map(items.map((item, index) => [item.cite, verdicts[index]!]));
  await settle(repos, input.message.id, startedAt, { state: "done", startedAt, endedAt }, byCite);
}

/**
 * Keeps how a check ended on the reply as it is now (read again, so nothing else on it is lost), with each judged
 * cite's verdict. Only the check that started at `startedAt` may end it; a newer one has taken over.
 */
async function settle(repos: StudioRepositories, messageId: string, startedAt: string, check: CiteCheck, verdicts?: Map<number, CiteSupport>): Promise<void> {
  const message = await repos.sessions.getMessage(messageId);
  const content = message?.content;
  if (!isRecord(content) || !isRecord(content.citeCheck) || content.citeCheck.startedAt !== startedAt) return;
  const cites = Array.isArray(content.cites) ? (content.cites as unknown as Array<Cite & { support?: CiteSupport }>) : [];
  const next = verdicts
    ? cites.map((cite, index) => {
        const { support: _old, ...rest } = cite;
        const support = verdicts.get(index);
        return support ? { ...rest, support } : rest;
      })
    : cites;
  await repos.sessions.updateContent(messageId, { ...content, ...(cites.length ? { cites: next as unknown as JsonValue } : {}), citeCheck: check as unknown as JsonValue });
}
