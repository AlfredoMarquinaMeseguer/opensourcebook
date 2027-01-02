/**
 * Five levels of what a question asks of the person, from the revised
 * taxonomy of educational objectives without its last step, creating, which
 * these questions cannot test. They say what a question demands; that they
 * are climbed in order is the ladder's choice, not theirs. Neighbours
 * overlap, so each has a test on what the question contains. The colours are
 * in an order that keeps neighbours apart for every kind of colour vision;
 * red is left out, since here it says wrong.
 */
import type { PracticeLevel } from "./rule";

export const FIVE_LEVELS: readonly PracticeLevel[] = [
  { id: 1, name: "Remember", colorSlot: 7, contains: "a request for what the idea is, what it consists of, or what its notation stands for", unless: "it needs the source's exact wording" },
  { id: 2, name: "Understand", colorSlot: 2, contains: "a new wording, a new example, or a statement to interpret", unless: "the example is the source's own" },
  { id: 3, name: "Apply", colorSlot: 4, contains: "a new case, and one idea or method to use on it", unless: "the answer stands in the source" },
  { id: 4, name: "Analyze", colorSlot: 6, contains: "a situation with parts or data, where the person has to find what matters or how the parts relate", unless: "it can still be answered with the situation taken out" },
  { id: 5, name: "Evaluate", colorSlot: 3, contains: "a claim, a method or an argument, and the criterion to judge it by", unless: "it asks for an opinion with no criterion" },
];
