import { useCallback, useContext, useEffect, useRef, useState } from "react";
import type { JsonObject, Practising } from "../api/types";
import { Ctx } from "../app/context";
import { OutlineButton, PrimaryButton } from "../design/Buttons";
import { dayWords, localDay } from "../plan/days";
import { t } from "../strings";
import { numberCites } from "./blockData";
import { CiteMarks } from "./CiteMarks";
import { levelWords } from "./levels";
import { useKindLabel } from "./look";
import type { PlayerProps } from "./players";
import type { Practice } from "./practiceData";
import { bringIntoView } from "./quiz/intoView";
import { pieceOf } from "./quiz/pieces";
import { Verdict } from "./quiz/Verdict";
import { asQuiz, outcomeOf, type Question, type Response } from "./quizGrade";
import { TeX } from "./TeX";
import "./quiz.css";

/** How soon to look again while questions are being written. */
const LOOK_AGAIN_MS = 2_000;
/** The most concepts an end screen names before it counts the rest. */
const NAMED_MOST = 8;

type Props = { outputId: string; practice: Practice; names: Map<string, string>; onNow?: (now: Practising) => void } & Pick<PlayerProps, "active" | "here" | "aboutHere" | "onOpenCite" | "complete">;

/**
 * Practising (engine/docs/practice.md): one question at a time, picked by
 * the engine, with its feedback at once. It starts when the person says so,
 * shows that questions are being written while there is none, says once a
 * visit when its questions are used up and goes on if told to, ends the day
 * with what was got right and when the next ones come back, or going on
 * without waiting, and at the end sums up and keeps going if told to.
 */
export function Practise({ outputId, practice, names, active = true, here, aboutHere, onOpenCite, complete, onNow }: Props) {
  const client = useContext(Ctx)?.client;
  const [now, setNow] = useState<Practising>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [response, setResponse] = useState<Response>();
  // The answer to the open question was kept.
  const [kept, setKept] = useState(false);
  const feedback = useRef<HTMLDivElement>(null);
  // Only the latest request's answer is shown, and none once this is gone.
  const turn = useRef(0);

  const load = useCallback((get: () => Promise<Practising>) => {
    const mine = ++turn.current;
    return get().then(
      (next) => {
        if (mine !== turn.current) return;
        setNow(next);
        setProblem(undefined);
        setResponse(undefined);
        setKept(false);
        setBusy(false);
      },
      (error: unknown) => {
        if (mine !== turn.current) return;
        setProblem(error instanceof Error ? error.message : t("practise.lost"));
        setBusy(false);
      },
    );
  }, []);
  const ask = (get: () => Promise<Practising>) => {
    setBusy(true);
    setProblem(undefined);
    return load(get);
  };

  useEffect(() => {
    const turns = turn;
    if (client) void load(() => client.practice(outputId));
    return () => void (turns.current += 1);
  }, [load, client, outputId]);

  // Questions are being written: look again until one is there.
  useEffect(() => {
    if (!client || now?.state !== "making") return;
    const timer = window.setTimeout(() => void load(() => client.practiceNext(outputId)), LOOK_AGAIN_MS);
    return () => window.clearTimeout(timer);
  }, [load, client, outputId, now]);

  useEffect(() => {
    if (now) onNow?.(now);
  }, [now, onNow]);

  const learned = now?.state === "learned";
  useEffect(() => {
    if (learned) complete?.();
  }, [learned, complete]);

  const open = now?.state === "ask" ? now.question : undefined;
  const q: Question | undefined = open ? asQuiz({ questions: [open.question] }).questions[0] : undefined;
  const piece = q ? pieceOf(q.kind) : undefined;
  const answered = q !== undefined && response !== undefined && (piece?.done?.(q, response) ?? true);
  const kind = useKindLabel("quiz", q?.kind);
  useEffect(() => {
    if (answered && active && feedback.current) bringIntoView(feedback.current);
  }, [answered, active]);

  const keep = async (given?: Response): Promise<boolean> => {
    if (!client || !open) return false;
    setProblem(undefined);
    try {
      await client.practiceAnswer(outputId, open.id, given as JsonObject | undefined);
      setKept(true);
      return true;
    } catch (error) {
      setProblem(error instanceof Error ? error.message : t("practise.notKept"));
      return false;
    }
  };
  const answer = (given: Response) => {
    if (!q || answered) return;
    setResponse(given);
    if (!(piece?.done?.(q, given) ?? true)) return;
    void keep(given);
    if (open) here?.({ concept: open.target });
  };
  const next = async () => {
    if (!client || busy) return;
    setBusy(true);
    // An answer that could not be kept is sent again first.
    if (answered && !kept && !(await keep(response))) return setBusy(false);
    await ask(() => client.practiceNext(outputId));
  };
  const skip = async () => {
    if (!client || busy) return;
    setBusy(true);
    if (await keep()) await ask(() => client.practiceNext(outputId));
    else setBusy(false);
  };

  useEffect(() => {
    if (!active || !q) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [role=tablist]"))) return;
      if (e.key === "ArrowRight" && answered) void next();
      else {
        const given = answered ? undefined : piece?.key?.(q, e.key);
        if (!given) return;
        answer(given);
      }
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const nameOf = new Map(practice.concepts.map((concept) => [concept.id, concept.name]));
  if (!client) return <p className="prc-quiet">{t("practise.notHere")}</p>;
  const said = problem && (
    <p className="prc-problem" role="alert">
      {problem}
    </p>
  );
  if (!now)
    return (
      <div className="prc-ask">
        {said ?? <p className="prc-quiet">{t("practise.opening")}</p>}
        {problem && <OutlineButton onClick={() => void ask(() => client.practice(outputId))}>{t("practise.tryAgain")}</OutlineButton>}
      </div>
    );

  if (open && q) {
    return (
      <section className="qz prc-ask" aria-label={t("practise.question")}>
        <div className="pline">
          <span>{levelWords(now.levels, open.level)}</span>
          <span className="grow" />
          {kind && <span>{kind}</span>}
        </div>
        <h3 className="qzprompt">{q.prompt}</h3>
        {q.display && (
          <div className="qdisplay">
            <TeX source={q.display} display />
          </div>
        )}
        {piece ? <piece.View key={q.id} q={q} response={response} reveal onAnswer={answer} /> : <p className="qzd">{t("quizPlayer.noView", { kind: q.kind })}</p>}
        {answered && (
          <div ref={feedback} className={`fb2 ${outcomeOf(q, response)}`}>
            <Verdict q={q} outcome={outcomeOf(q, response)} response={response} />
            <CiteMarks marks={numberCites(q.cites)} names={names} onOpen={onOpenCite} />
            {/* Named only now: a concept's name can be the answer. */}
            <p className="prc-quiet">{t("practise.about", { names: open.concepts.map((id) => nameOf.get(id) ?? id).join(", ") })}</p>
            {aboutHere?.({ concept: open.target })}
          </div>
        )}
        {said}
        <div className="pstage-foot">
          {answered ? (
            <PrimaryButton disabled={busy} onClick={() => void next()}>
              {t("practise.next")}
            </PrimaryButton>
          ) : (
            <OutlineButton disabled={busy} onClick={() => void skip()}>
              {t("practise.skip")}
            </OutlineButton>
          )}
        </div>
      </section>
    );
  }

  const concepts = now.standings.length;
  const today = localDay(new Date());
  const passedToday = now.standings.filter((entry) => entry.passedAt && localDay(new Date(entry.passedAt)) === today);
  const due = now.dueAt ? new Date(now.dueAt) : undefined;
  // Those that come back on the first day any does.
  const nextBack = due ? now.standings.filter((entry) => entry.dueAt && localDay(new Date(entry.dueAt)) === localDay(due)) : [];
  const sameBack = nextBack.length === passedToday.length && nextBack.every((entry) => passedToday.includes(entry));
  const named = (entries: Practising["standings"]) => {
    const all = entries.map((entry) => nameOf.get(entry.concept) ?? entry.concept);
    return all.length > NAMED_MOST ? t("practise.andMore", { names: all.slice(0, NAMED_MOST).join(", "), n: all.length - NAMED_MOST }) : all.join(", ");
  };
  const { summary } = now;
  const go = (label: string, get: () => Promise<Practising>) => (
    <PrimaryButton disabled={busy} onClick={() => void ask(get)}>
      {label}
    </PrimaryButton>
  );
  return (
    <section className="prc-ask" aria-live="polite" aria-label={t("practise.tab")}>
      {now.state === "new" && (
        <>
          <h3 className="prc-says">{concepts === 1 ? t("practise.beginOne") : t("practise.beginMany", { n: concepts })}</h3>
          <p className="prc-quiet">{t("practise.how")}</p>
          {go(t("practise.start"), () => client.practiceNext(outputId))}
        </>
      )}
      {now.state === "ready" && (
        <>
          <h3 className="prc-says">{t("practise.ready")}</h3>
          {go(t("practise.goOn"), () => client.practiceNext(outputId))}
        </>
      )}
      {now.state === "making" && (
        <>
          <h3 className="prc-says">{t("practise.making")}</h3>
          <p className="prc-quiet">{now.making?.step ?? t("practise.makingWait")}</p>
        </>
      )}
      {now.state === "stuck" && (
        <>
          <h3 className="prc-says">{t("practise.stuck")}</h3>
          <p className="prc-quiet">{now.problem ?? t("practise.stuckWhy")}</p>
          {go(t("practise.tryAgain"), () => client.practiceNext(outputId, "make"))}
        </>
      )}
      {now.state === "full" && (
        <>
          <h3 className="prc-says">{t("practise.full")}</h3>
          <p className="prc-quiet">{t("practise.fullWhy")}</p>
          {go(t("practise.keepGoing"), () => client.practiceNext(outputId, "more"))}
        </>
      )}
      {now.state === "waiting" && (
        <>
          <h3 className="prc-says">{t("practise.doneToday")}</h3>
          {passedToday.length > 0 && <p>{t("practise.passedToday", { names: named(passedToday) })}</p>}
          {due && <p>{t(sameBack ? "practise.allComeBack" : "practise.comesBack", { names: named(nextBack), when: `${dayWords(localDay(due), today)}, ${due.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` })}</p>}
          <p className="prc-quiet">{t("practise.spread")}</p>
          <OutlineButton disabled={busy} onClick={() => void ask(() => client.practiceContinue(outputId))}>
            {t("practise.continueNow")}
          </OutlineButton>
        </>
      )}
      {now.state === "learned" && (
        <>
          <h3 className="prc-says">{t("practise.learned")}</h3>
          <p>
            {concepts === 1 ? t("practise.conceptOne") : t("practise.conceptMany", { n: concepts })}
            {" · "}
            {summary.startedAt ? t("practise.answeredSince", { n: summary.answered, when: new Date(summary.startedAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }) }) : t("practise.answered", { n: summary.answered })}
          </p>
          {summary.skips > 0 && summary.checkAt && <p>{localDay(new Date(summary.checkAt)) > today ? t("practise.checkOn", { when: dayWords(localDay(new Date(summary.checkAt)), today) }) : t("practise.checkNow")}</p>}
          <p className="prc-quiet">{t("practise.afterEnd")}</p>
          {go(t("practise.keepGoing"), () => client.practiceContinue(outputId))}
        </>
      )}
      {now.state === "empty" && <p className="prc-quiet">{t("practise.allOff")}</p>}
      {said}
    </section>
  );
}
