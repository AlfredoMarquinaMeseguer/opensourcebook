import { layoutMindMap, nameBox } from "../project/mindMap";
import { linkIsOn, type Concept, type ConceptLink, type Practice } from "./practiceData";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** A concept's pill, by its middle. */
export interface Spot extends Rect {
  concept: Concept;
  topic: string;
}
export interface TopicArea extends Rect {
  name: string;
  concepts: number;
}
export interface PracticeMap {
  w: number;
  h: number;
  topics: TopicArea[];
  spots: Map<string, Spot>;
}

/** Room round a topic's concepts, for its name above them, and between two topics, in pixels. */
const PAD = 14;
const TITLE = 44;
const BETWEEN = 28;
/** Room round the whole map. */
const EDGE = 14;
/** Room between two concepts, so the links between them can be seen. */
const CLEAR = 16;
/** The narrowest a topic's area is, for its name. */
const NARROWEST = 190;
/** The window it is laid out for before that is measured. */
const WINDOW = { w: 720, h: 480 };
/** The smallest scale a topic's name still fits its area at: a map too large for it at that is scrolled. */
export const LEAST_SCALE = 0.27;
/** The level's number beside a name takes about as much room as this. */
const BADGE = "0000";

/**
 * One map of every concept: each topic an area of its own, in the order the
 * sources reach them, with its concepts round the one most linked inside it
 * (the chat's mind map layout). Areas are as large as their concepts need
 * and stand in rows, as wide as suits the window. Nothing here draws.
 */
export function layoutPractice(practice: Pick<Practice, "groups" | "links">, window: { w: number; h: number } = WINDOW): PracticeMap {
  const areas = practice.groups.map((group) => ({ group, ...layoutTopic(group.concepts, practice.links) }));
  // Of the widths a row may have, the one that shows the whole map largest in the window.
  const widest = Math.max(NARROWEST, ...areas.map((area) => area.w));
  const most = Math.max(widest, window.w / LEAST_SCALE - 2 * EDGE);
  let rows = inRows(areas, widest);
  for (let width = widest * 1.08; width <= most; width *= 1.08) {
    const tried = inRows(areas, width);
    if (fitOf(tried, window) > fitOf(rows, window)) rows = tried;
  }
  const map: PracticeMap = { w: Math.max(0, ...rows.map(rowWidth)), h: EDGE, topics: [], spots: new Map() };
  for (const row of rows) {
    const height = Math.max(...row.map((area) => area.h));
    // What a row lacks is shared among its areas, so the rows end together.
    const spare = (map.w - rowWidth(row)) / row.length;
    let x = EDGE;
    for (const area of row) {
      map.topics.push({ name: area.group.name, concepts: area.group.concepts.length, x, y: map.h, w: area.w + spare, h: height });
      for (const spot of area.spots) map.spots.set(spot.concept.id, { ...spot, topic: area.group.name, x: x + spare / 2 + spot.x, y: map.h + (height - area.h) / 2 + spot.y });
      x += area.w + spare + BETWEEN;
    }
    map.h += height + BETWEEN;
  }
  map.h = rows.length > 0 ? map.h - BETWEEN + EDGE : 0;
  map.w = rows.length > 0 ? map.w + 2 * EDGE : 0;
  return map;
}

type Sized = { w: number; h: number };
const rowWidth = (row: readonly Sized[]) => row.reduce((sum, area) => sum + area.w + BETWEEN, -BETWEEN);

/** Areas in rows, in order, each row at most this wide. */
function inRows<T extends Sized>(areas: readonly T[], most: number): T[][] {
  const rows: T[][] = [];
  for (const area of areas) {
    const row = rows.at(-1);
    if (row && rowWidth(row) + BETWEEN + area.w <= most) row.push(area);
    else rows.push([area]);
  }
  return rows;
}

/** The scale at which rows fit the window. */
function fitOf(rows: readonly Sized[][], window: { w: number; h: number }): number {
  const width = Math.max(1, ...rows.map(rowWidth)) + 2 * EDGE;
  const height = rows.reduce((sum, row) => sum + Math.max(...row.map((area) => area.h)) + BETWEEN, -BETWEEN) + 2 * EDGE;
  return Math.min(window.w / width, (window.h || WINDOW.h) / height);
}

/** One topic's concepts in the smallest box, of those tried, that keeps every name clear of the others. */
function layoutTopic(concepts: readonly Concept[], links: readonly ConceptLink[]): { w: number; h: number; spots: Array<Omit<Spot, "topic">> } {
  const ids = new Set(concepts.map((concept) => concept.id));
  const inside = links.filter((link) => linkIsOn(link) && ids.has(link.from.id) && ids.has(link.to.id)).map((link) => ({ from: link.from.id, to: link.to.id }));
  const degree = (concept: Concept) => inside.filter((link) => link.from === concept.id || link.to === concept.id).length;
  const centre = concepts.reduce<Concept | undefined>((best, concept) => (best && degree(best) >= degree(concept) ? best : concept), undefined);
  const nodes = [...concepts].sort((a, b) => Number(b === centre) - Number(a === centre)).map((concept) => ({ id: concept.id, text: BADGE + concept.name, concept }));
  for (let width = 130 + 95 * Math.sqrt(nodes.length); ; width *= 1.12) {
    const box = { width, height: Math.max(60, width / 1.5), gap: CLEAR };
    const placed = layoutMindMap(nodes, inside, box);
    const spots = placed.map((spot, index) => {
      const size = nameBox(nodes[index]!.text, index === 0, box);
      return { concept: nodes[index]!.concept, x: (spot.x / 100) * box.width, y: (spot.y / 100) * box.height, w: (size.w / 100) * box.width, h: (size.h / 100) * box.height };
    });
    if (width > 4000 || !spots.some((a, i) => spots.some((b, j) => j > i && covers(a, b, CLEAR / 2)))) {
      // The area is cut to what it holds.
      const left = Math.min(...spots.map((spot) => spot.x - spot.w / 2));
      const top = Math.min(...spots.map((spot) => spot.y - spot.h / 2));
      const inner = Math.max(...spots.map((spot) => spot.x + spot.w / 2)) - left;
      const w = Math.max(NARROWEST, inner + 2 * PAD);
      return { w, h: Math.max(...spots.map((spot) => spot.y + spot.h / 2)) - top + TITLE + PAD, spots: spots.map((spot) => ({ ...spot, x: spot.x - left + (w - inner) / 2, y: spot.y - top + TITLE })) };
    }
  }
}

/** Whether two pills, given by their middles, lie over each other, or nearer than `room`. */
export function covers(a: Rect, b: Rect, room = 0): boolean {
  return Math.abs(a.x - b.x) < (a.w + b.w) / 2 + room && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + room;
}

/** Where a line from the middle of `from` meets the edge of `to`, so an arrow's head is not under the name. */
export function edgeOf(from: Rect, to: Rect): { x: number; y: number } {
  const dx = from.x - to.x;
  const dy = from.y - to.y;
  const share = Math.min(1, 1 / Math.max(Math.abs(dx) / (to.w / 2 + 3), Math.abs(dy) / (to.h / 2 + 3), 0.001));
  return { x: to.x + dx * share, y: to.y + dy * share };
}
