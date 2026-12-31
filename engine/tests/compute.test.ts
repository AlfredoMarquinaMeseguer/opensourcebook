import { describe, expect, it } from "vitest";
import { computedText, computeTool, evaluate, MAX_EXPRESSION } from "../src/engines/compute";

const worked = (expression: string) => {
  const result = evaluate(expression);
  return "value" in result ? computedText(result.value) : `problem: ${result.problem}`;
};

describe("working out an expression", () => {
  it.each([
    ["0.1 + 0.2", "0.3"],
    ["3 * 4^2 / 2", "24"],
    ["-2^2", "-4"],
    ["2^3^2", "512"],
    ["2^50", "1125899906842624"],
    ["1.6e-19 * 2", "3.2e-19"],
    ["10^30", "1e30"],
    ["3 × 4 − 2", "10"],
    ["round(10 / 3, 2)", "3.33"],
    ["round(1.005, 2)", "1.01"],
    ["sin(30 * pi / 180)", "0.5"],
    ["ln(e)", "1"],
    ["log(8, 2)", "3"],
    ["-7 mod 3", "2"],
    ["0b1010 + 0xff", "265"],
    ["5!", "120"],
    ["combinations(52, 5)", "2598960"],
    ["permutations(5, 2)", "20"],
    ["mean([1, 2, 6])", "3"],
    ["det([[1, 2], [3, 4]])", "-2"],
    ["[[1, 2], [3, 4]] * [5, 6]", "[17, 39]"],
    ["inv([[1, 2], [3, 4]])", "[[-2, 1], [1.5, -0.5]]"],
  ])("%s is %s", (expression, value) => expect(worked(expression)).toBe(value));

  it.each([
    ["1 / 0", "finite number"],
    ["sqrt(-1)", "finite number"],
    ["9^9^9", "finite number"],
    ["2 pi", "every multiplication with *"],
    ["3 cm", '"cm" is not a number'],
    ["2 * x", '"x" is not a number'],
    ["ln([1])", "ln takes one number"],
    ["combinations(1e9, 5e8)", "n up to 10000"],
    ["combinations(2, 3)", "k at most n"],
    ["", "empty"],
    ["1".repeat(MAX_EXPRESSION + 1), "at most"],
  ])("%s says what is wrong", (expression, said) => expect(worked(expression)).toMatch(new RegExp(`^problem: .*${said.replace(/[*()]/g, "\\$&")}`)));

  it.each(['import({})', 'evaluate("1")', "a = 3", "f(x) = x", "1:1000000000", "[1, 2][1]", '"a"', "{a: 1}", "2; 3", "ones(9)", "sqrt", "sqrt.constructor", "3 > 2", "true"])("never runs %s", (expression) =>
    expect(worked(expression)).toMatch(/^problem: /),
  );
});

describe("the compute tool", () => {
  const run = (input: Record<string, unknown>) => computeTool().run(input, undefined) as { text: string; isError?: boolean };

  it("answers each expression on its own, and one that fails does not stop the others", () => {
    const answer = run({ expressions: ["2 + 2", "1 / 0"] });
    expect(answer.text).toContain("2 + 2 = 4\n1 / 0: not worked out");
    expect(answer.isError).toBeUndefined();
  });

  it("takes a list sent as JSON text, or one expression on its own", () => {
    expect(run({ expressions: '["1 + 1", "2 * 3"]' }).text).toBe("1 + 1 = 2\n2 * 3 = 6");
    expect(run({ expressions: "7 * 6" }).text).toBe("7 * 6 = 42");
  });

  it("says so when there is nothing to work out, too much, or nothing that works", () => {
    expect(run({}).isError).toBe(true);
    expect(run({ expressions: Array(21).fill("1") }).text).toContain("At most 20");
    expect(run({ expressions: ["1 / 0"] }).isError).toBe(true);
  });
});
