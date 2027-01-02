import { shares } from "./levels";

test("the shares of the bar are whole and always add up to 100", () => {
  expect(shares([1, 1, 1])).toEqual([34, 33, 33]);
  expect(shares([0, 0])).toEqual([0, 0]);
  for (const counts of [[7, 6, 4, 2, 0], [1, 203, 0, 0, 0], [13, 29, 31, 57, 74]]) expect(shares(counts).reduce((a, b) => a + b)).toBe(100);
});
