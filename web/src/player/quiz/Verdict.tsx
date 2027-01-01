import type { Outcome, Question, Response } from "../quizGrade";
import { verdictWord, withoutVerdict } from "../verdict";
import { pieceOf } from "./pieces";

/**
 * The verdict, said once in the player's own voice, then the explanation: the
 * picked option's own line when the quiz has one, then the question's
 * feedback. A verdict the written feedback opens with is left out
 * (verdict.ts), so the two never both speak.
 */
export function Verdict({ q, outcome, response }: { q: Question; outcome: Outcome; response: Response | undefined }) {
  const piece = pieceOf(q.kind);
  const own = piece?.said?.(q, response) ?? "";
  const said = withoutVerdict(outcome === "right" ? q.feedback.correct : q.feedback.incorrect);
  const lines = [own, said].filter((line, i, all) => line && all.indexOf(line) === i);
  return (
    <>
      <b>{piece?.verdict?.(q, response, outcome) ?? verdictWord(outcome)}</b> {lines.join(" ")}
    </>
  );
}
