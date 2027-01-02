import { asPractice } from "./practiceData";
import { covers, edgeOf, layoutPractice } from "./practiceMap";

const NAMES = ["Speed", "System call", "Direct memory access", "Interrupt vector table", "Process control block and its fields", "Kernel"];
/** A made-up practice: topics of these sizes, each concept linked to an earlier one of its topic but every seventh, and some across. */
function made(sizes: number[]) {
  const concepts = sizes.flatMap((size, topic) => Array.from({ length: size }, (_, n) => ({ id: `t${topic}n${n}`, name: `${NAMES[(topic + n) % NAMES.length]} ${n}`, group: `Topic ${topic}` })));
  const links = concepts.flatMap((concept, index) => {
    const [topic, n] = concept.id.slice(1).split("n").map(Number) as [number, number];
    return [
      ...(n > 0 && n % 7 ? [{ id: `l${index}`, from: concept.id, to: `t${topic}n${Math.floor(n / 3)}`, type: "part-of" }] : []),
      ...(topic > 0 && n === 0 ? [{ id: `x${index}`, from: concept.id, to: `t${topic - 1}n0`, type: "part-of" }] : []),
    ];
  });
  return asPractice({ concepts, links, linkTypes: [{ id: "part-of", label: "is part of", directed: true }] });
}

test.each([[[1]], [[7, 6, 4, 2]], [[35, 22, 19, 13, 12, 12, 10, 4]], [[18, 16, 16, 16, 15, 15, 12, 11, 11, 10, 10, 10, 10, 9, 8, 8, 6, 3]]])("every concept of topics of %j has a place of its own, inside its topic", (sizes) => {
  const practice = made(sizes);
  for (const window of [undefined, { w: 286, h: 520 }]) check(practice, layoutPractice(practice, window));
});

function check(practice: ReturnType<typeof made>, map: ReturnType<typeof layoutPractice>) {
  expect(map.spots.size).toBe(practice.concepts.length);
  const spots = [...map.spots.values()];
  for (const [i, spot] of spots.entries()) {
    const area = map.topics.find((topic) => topic.name === spot.concept.group)!;
    expect(spot.x - spot.w / 2).toBeGreaterThanOrEqual(area.x);
    expect(spot.x + spot.w / 2).toBeLessThanOrEqual(area.x + area.w);
    expect(spot.y - spot.h / 2).toBeGreaterThanOrEqual(area.y + 32);
    expect(spot.y + spot.h / 2).toBeLessThanOrEqual(area.y + area.h);
    expect(spots.slice(i + 1).filter((other) => covers(spot, other)).map((other) => `${spot.concept.name} / ${other.concept.name}`)).toEqual([]);
  }
  for (const area of map.topics) expect(area.x >= 0 && area.x + area.w <= map.w + 0.01 && area.y + area.h <= map.h + 0.01).toBe(true);
}

test("a practice with nothing in it is an empty map, and an arrow ends at the edge of a name", () => {
  expect(layoutPractice(made([]))).toMatchObject({ w: 0, h: 0, topics: [] });
  expect(edgeOf({ x: 0, y: 0, w: 10, h: 10 }, { x: 100, y: 0, w: 40, h: 20 })).toEqual({ x: 77, y: 0 });
});
