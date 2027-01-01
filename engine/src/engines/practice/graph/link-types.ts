/**
 * The kinds of link one concept can have to another. Each entry says how it
 * reads, whether it has a direction, when it fits and which levels its
 * questions suit; a new type is one entry here. The writer's tool, the
 * checks and the payload all read this list, and nothing else names a type.
 */
export interface LinkType {
  id: string;
  /** How it reads from the first concept to the second: "<from> is needed for <to>". */
  label: string;
  /** False when it reads the same both ways. */
  directed: boolean;
  /** For the writer: when this is the type to pick. */
  when: string;
  /** The question a link like this suggests. */
  asks: string;
  /** The levels whose questions it suits. */
  levels: readonly number[];
  /** True when a chain of these that comes back to its start cannot be right. */
  noLoops?: true;
  /** True when the first is better practised before the second. */
  firstBefore?: true;
}

const TYPES: readonly LinkType[] = [
  { id: "prerequisite-of", label: "is needed for", directed: true, when: "the first has to be understood before the second makes sense", asks: "Which missing idea explains this mistake?", levels: [3, 4], noLoops: true, firstBefore: true },
  { id: "computed-from", label: "is computed from", directed: true, when: "the first is worked out using the second", asks: "What happens to one when the other changes?", levels: [3, 4] },
  { id: "causes", label: "causes", directed: true, when: "the first brings about, or changes, the second", asks: "What follows, or what must have come before?", levels: [3, 4] },
  { id: "kind-of", label: "is a kind of", directed: true, when: "the first is one case of the second", asks: "Does this case belong, and by which feature?", levels: [2, 4] },
  { id: "part-of", label: "is part of", directed: true, when: "the first is one piece, stage or step of the second", asks: "What stops working if this part is missing?", levels: [2, 4] },
  { id: "contrasts-with", label: "contrasts with", directed: false, when: "the sources set the two against each other, or they are easily mixed up", asks: "Which of the two fits this case, and why?", levels: [2, 5] },
  { id: "related", label: "is related to", directed: false, when: "the sources connect the two and no other type says how", asks: "How are the two connected?", levels: [2] },
];

/** The type that says least, for a link no other type fits. */
export const FALLBACK_LINK_TYPE = "related";

export function linkTypes(): readonly LinkType[] {
  return TYPES;
}

export function linkType(id: string): LinkType | undefined {
  return TYPES.find((type) => type.id === id);
}
