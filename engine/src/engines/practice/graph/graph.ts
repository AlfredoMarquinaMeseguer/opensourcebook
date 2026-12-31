/** Reading an inventory's concepts and links as a graph. */
import type { PracticeConcept, PracticeLink } from "../contract";
import { linkType } from "./link-types";

type Ends = Pick<PracticeLink, "from" | "to" | "type">;

/** A link counts when neither it nor a concept at either end is off. */
export function linkIsOn(link: PracticeLink, concepts: readonly PracticeConcept[]): boolean {
  return link.active && [link.from, link.to].every((id) => concepts.find((concept) => concept.id === id)?.active === true);
}

/** Whether two links say the same thing: one type between the same two concepts, either way round when the type has no direction. */
export function sameLink(a: Ends, b: Ends): boolean {
  if (a.type !== b.type) return false;
  return (a.from === b.from && a.to === b.to) || (linkType(a.type)?.directed === false && a.from === b.to && a.to === b.from);
}

/**
 * The concepts a new link would close into a loop, in order from its first
 * concept back to it; undefined when it closes none. Only links of the same
 * type are followed.
 */
export function loopWith(link: Ends, links: readonly Ends[]): string[] | undefined {
  const next = (id: string) => links.filter((other) => other.type === link.type && other.from === id).map((other) => other.to);
  const cameFrom = new Map<string, string | undefined>([[link.to, undefined]]);
  const queue = [link.to];
  while (queue.length > 0) {
    const at = queue.shift()!;
    if (at === link.from) {
      const back: string[] = [];
      for (let id: string | undefined = at; id !== undefined; id = cameFrom.get(id)) back.push(id);
      return [link.from, ...back.reverse()];
    }
    for (const id of next(at)) {
      if (cameFrom.has(id)) continue;
      cameFrom.set(id, at);
      queue.push(id);
    }
  }
  return undefined;
}
