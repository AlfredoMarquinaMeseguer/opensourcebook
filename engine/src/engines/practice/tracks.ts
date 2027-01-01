/**
 * The tracks a practice asks on now, and the kinds of question each takes. A
 * concept is practised on each of these it has (`PracticeConcept.tracks`),
 * with its own progress. Exercises are listed on concepts already, and join
 * here once their questions can be written and checked.
 */
import type { PracticeTrack } from "./contract";

export interface AskedTrack {
  id: PracticeTrack;
  /** Ids of the quiz's question kinds (quiz/default-kinds.ts). */
  kinds: readonly string[];
  /** What its questions are for, as the writer is told. */
  asks: string;
}

export const ASKED_TRACKS: readonly AskedTrack[] = [
  { id: "theory", kinds: ["choice", "match", "order", "label"], asks: "what things mean, when they hold, what follows from them and how they compare; it can be answered without calculating" },
];

export function askedTrack(id: string): AskedTrack | undefined {
  return ASKED_TRACKS.find((track) => track.id === id);
}
