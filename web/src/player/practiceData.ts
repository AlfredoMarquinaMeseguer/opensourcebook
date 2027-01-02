import type { FormatDescriptor, Json, JsonObject } from "../api/types";
import { visibleFields } from "../plan/planModel";
import type { Cite } from "./blockData";

/** One concept of a practice (engine/docs/practice.md, "Concept"). */
export interface Concept {
  id: string;
  name: string;
  detail: string;
  group: string;
  /** The passages that teach how to do it; none when the sources teach no method. */
  method: Cite[];
  cites: Cite[];
  active: boolean;
  /** What the maker wrote, while the person's words differ. */
  made: { name: string; detail: string; group: string } | undefined;
}

/** One link between two concepts, with how its type reads from the first to the second. */
export interface ConceptLink {
  id: string;
  from: Concept;
  to: Concept;
  label: string;
  /** It reads from the first to the second, and not the other way. */
  directed: boolean;
  reason: string;
  cites: Cite[];
  /** False when the person rejected it. */
  active: boolean;
}

export interface Practice {
  title: string;
  about: string;
  concepts: Concept[];
  /** The concepts under their topics, in the order the sources reach them. */
  groups: Array<{ name: string; concepts: Concept[] }>;
  links: ConceptLink[];
}

const arr = (v: Json | undefined): Json[] => (Array.isArray(v) ? v : []);
const isObj = (v: Json | undefined): v is JsonObject => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: Json | undefined): string => (typeof v === "string" ? v : "");
const citesOf = (v: Json | undefined): Cite[] => arr(v).filter(isObj).filter((c) => typeof c.sourceId === "string") as unknown as Cite[];

/** A practice payload read defensively; it never throws. A concept with no name, and a link to a concept that is not there, are dropped. */
export function asPractice(payload: JsonObject | undefined): Practice {
  const p = isObj(payload) ? payload : {};
  const concepts = arr(p.concepts)
    .filter(isObj)
    .filter((c) => str(c.id) !== "" && str(c.name) !== "")
    .map((c): Concept => ({ id: str(c.id), name: str(c.name), detail: str(c.detail), group: str(c.group), method: citesOf(c.method), cites: citesOf(c.cites), active: c.active !== false, made: isObj(c.made) ? { name: str(c.made.name), detail: str(c.made.detail), group: str(c.made.group) } : undefined }));
  const byId = new Map(concepts.map((c) => [c.id, c]));
  const labels = new Map(arr(p.linkTypes).filter(isObj).map((type) => [str(type.id), str(type.label)]));
  const directed = new Set(arr(p.linkTypes).filter(isObj).filter((type) => type.directed === true).map((type) => str(type.id)));
  const links = arr(p.links)
    .filter(isObj)
    .flatMap((l): ConceptLink[] => {
      const from = byId.get(str(l.from));
      const to = byId.get(str(l.to));
      return from && to && str(l.id) ? [{ id: str(l.id), from, to, label: labels.get(str(l.type)) || str(l.type), directed: directed.has(str(l.type)), reason: str(l.reason), cites: citesOf(l.cites), active: l.active !== false }] : [];
    });
  const groups = [...new Set(concepts.map((c) => c.group))].map((name) => ({ name, concepts: concepts.filter((c) => c.group === name) }));
  return { title: str(p.title), about: str(p.about), concepts, groups, links };
}

/** A link counts when it was not rejected and neither concept is off. */
export function linkIsOn(link: ConceptLink): boolean {
  return link.active && link.from.active && link.to.active;
}

/** The shape with only what a made practice can still change: who made it is settled. */
export function changeable(format: FormatDescriptor | undefined): FormatDescriptor | undefined {
  const settings = visibleFields(format).filter((field) => field.kind !== "agent" && field.key !== "maker");
  return format && settings.length > 0 ? { ...format, settings } : undefined;
}
