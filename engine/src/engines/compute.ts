/**
 * Works out a maths expression in code, for the agents that write things with
 * numbers in them: a tool they call (`computeTool`), and the check a writing
 * tool makes on an answer that carries the expression it comes from
 * (`evaluate`). The same expression always gives the same number.
 *
 * mathjs reads the expression and does the maths. Only what is listed here
 * runs: plain numbers and lists of them, the operators, and the functions
 * and constants below. Names, assignments, ranges, text and property access
 * are refused before anything is worked out, so an expression can neither
 * reach anything else nor ask for a huge amount of work.
 */
import {
  absDependencies,
  acosDependencies,
  addDependencies,
  asinDependencies,
  atan2Dependencies,
  atanDependencies,
  bitAndDependencies,
  bitOrDependencies,
  bitXorDependencies,
  cbrtDependencies,
  ceilDependencies,
  cosDependencies,
  coshDependencies,
  create,
  crossDependencies,
  detDependencies,
  divideDependencies,
  dotDependencies,
  expDependencies,
  factorialDependencies,
  floorDependencies,
  gcdDependencies,
  invDependencies,
  lcmDependencies,
  log10Dependencies,
  log2Dependencies,
  logDependencies,
  maxDependencies,
  meanDependencies,
  medianDependencies,
  minDependencies,
  modDependencies,
  multiplyDependencies,
  nthRootDependencies,
  parseDependencies,
  powDependencies,
  prodDependencies,
  roundDependencies,
  sinDependencies,
  sinhDependencies,
  sqrtDependencies,
  stdDependencies,
  subtractDependencies,
  sumDependencies,
  tanDependencies,
  tanhDependencies,
  transposeDependencies,
  unaryMinusDependencies,
  unaryPlusDependencies,
  varianceDependencies,
  type ConstantNode,
  type FunctionNode,
  type MathNode,
  type OperatorNode,
  type SymbolNode,
} from "mathjs";
import type { WorkTool } from "../chat/agent/work";

export const MAX_EXPRESSION = 500;
const MAX_AT_ONCE = 20;
/** Largest n for counting choices and orders, which multiply one factor at a time. */
const MAX_COUNTED = 10_000;

const math = create(
  {
    absDependencies,
    acosDependencies,
    addDependencies,
    asinDependencies,
    atan2Dependencies,
    atanDependencies,
    bitAndDependencies,
    bitOrDependencies,
    bitXorDependencies,
    cbrtDependencies,
    ceilDependencies,
    cosDependencies,
    coshDependencies,
    crossDependencies,
    detDependencies,
    divideDependencies,
    dotDependencies,
    expDependencies,
    factorialDependencies,
    floorDependencies,
    gcdDependencies,
    invDependencies,
    lcmDependencies,
    log10Dependencies,
    log2Dependencies,
    logDependencies,
    maxDependencies,
    meanDependencies,
    medianDependencies,
    minDependencies,
    modDependencies,
    multiplyDependencies,
    nthRootDependencies,
    parseDependencies,
    powDependencies,
    prodDependencies,
    roundDependencies,
    sinDependencies,
    sinhDependencies,
    sqrtDependencies,
    stdDependencies,
    subtractDependencies,
    sumDependencies,
    tanDependencies,
    tanhDependencies,
    transposeDependencies,
    unaryMinusDependencies,
    unaryPlusDependencies,
    varianceDependencies,
  },
  // Lists stay plain arrays, and a root of a negative number is no number rather than a complex one.
  { matrix: "Array", number: "number", predictable: true },
);

/** The functions an expression may call, in the groups the tool lists them in. */
const FUNCTIONS = {
  "roots and powers": ["sqrt", "cbrt", "nthRoot", "exp", "ln", "log", "log2", "log10"],
  "angles in radians": ["sin", "cos", "tan", "asin", "acos", "atan", "atan2", "sinh", "cosh", "tanh"],
  rounding: ["round", "floor", "ceil", "abs"],
  "whole numbers": ["mod", "gcd", "lcm", "factorial", "combinations", "permutations", "bitAnd", "bitOr", "bitXor"],
  "lists of numbers": ["sum", "prod", "min", "max", "mean", "median", "std", "variance"],
  "vectors and matrices": ["dot", "cross", "det", "inv", "transpose"],
} as const;
const ALLOWED_FUNCTIONS: ReadonlySet<string> = new Set(Object.values(FUNCTIONS).flat());
const ALLOWED_OPERATORS: ReadonlySet<string> = new Set(["add", "subtract", "multiply", "divide", "pow", "mod", "unaryMinus", "unaryPlus", "factorial"]);
const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };

/** The functions mathjs has under another name, or would work at for too long on a large number. */
const OWN: Record<string, (...args: number[]) => number> = {
  ln: (...args) => {
    if (args.length !== 1 || typeof args[0] !== "number") throw new Error("ln takes one number; log(x, base) takes a base");
    return Math.log(args[0]);
  },
  combinations: (...args) => {
    const [n, k] = counted("combinations", args);
    let ways = 1;
    for (let i = 1; i <= Math.min(k, n - k); i += 1) ways = (ways * (n - i + 1)) / i;
    return Number.isSafeInteger(Math.round(ways)) ? Math.round(ways) : ways;
  },
  permutations: (...args) => {
    const [n, k] = counted("permutations", args);
    let ways = 1;
    for (let i = 0; i < k; i += 1) ways *= n - i;
    return ways;
  },
};

function counted(name: string, args: number[]): [number, number] {
  const [n, k] = args;
  if (args.length !== 2 || !args.every((value) => Number.isInteger(value) && value >= 0) || k! > n!) throw new Error(`${name}(n, k) takes two whole numbers, k at most n`);
  if (n! > MAX_COUNTED) throw new Error(`${name}(n, k) takes n up to ${MAX_COUNTED}`);
  return [n!, k!];
}

export type Computed = number | Computed[];

/** What an expression comes to, or what is wrong with it in words its writer can act on. */
export function evaluate(expression: string): { value: Computed } | { problem: string } {
  const text = expression.trim().replace(/[−–]/g, "-").replace(/[×·]/g, "*").replace(/÷/g, "/");
  if (!text) return { problem: "it is empty" };
  if (text.length > MAX_EXPRESSION) return { problem: `an expression is at most ${MAX_EXPRESSION} characters` };
  try {
    const node = math.parse(text);
    const refused = refusal(node);
    if (refused) return { problem: refused };
    const value: unknown = node.compile().evaluate(new Map<string, unknown>([...Object.entries(CONSTANTS), ...Object.entries(OWN)]));
    return isComputed(value) ? { value } : { problem: "it does not come to a finite number (a division by zero, a root or logarithm of a negative number, or a number too large)" };
  } catch (error) {
    return { problem: error instanceof Error ? error.message : String(error) };
  }
}

/** The first thing in the expression that may not run; undefined when all of it may. */
function refusal(node: MathNode): string | undefined {
  switch (node.type) {
    case "ConstantNode":
      if (typeof (node as ConstantNode).value !== "number") return "only numbers can be worked out, not text or true and false";
      break;
    case "SymbolNode": {
      const { name } = node as SymbolNode;
      if (!Object.hasOwn(CONSTANTS, name)) return `"${name}" is not a number: put its value in (only ${Object.keys(CONSTANTS).join(" and ")} are known by name, and units are left out)`;
      break;
    }
    case "OperatorNode": {
      const { fn, op, implicit } = node as OperatorNode & { implicit: boolean };
      if (!ALLOWED_OPERATORS.has(fn)) return `"${op}" cannot be used here`;
      // What sits beside the number is said first: in "3 cm" the trouble is the unit.
      if (implicit) return firstRefusal(childrenOf(node)) ?? "write every multiplication with *, as in 2 * pi";
      break;
    }
    case "FunctionNode": {
      const { fn, args } = node as unknown as FunctionNode & { fn: MathNode };
      const name = fn.type === "SymbolNode" ? (fn as SymbolNode).name : String(fn);
      if (!ALLOWED_FUNCTIONS.has(name)) return `there is no function "${name}" here; there are ${[...ALLOWED_FUNCTIONS].join(", ")}`;
      // The name was checked above; only what it is called with is left to look at.
      return firstRefusal(args);
    }
    case "ParenthesisNode":
    case "ArrayNode":
      break;
    default:
      return "only numbers, operators, functions and lists in [ ] can be used, in one expression";
  }
  return firstRefusal(childrenOf(node));
}

function childrenOf(node: MathNode): MathNode[] {
  const children: MathNode[] = [];
  node.forEach((child) => void children.push(child));
  return children;
}

function firstRefusal(nodes: MathNode[]): string | undefined {
  for (const node of nodes) {
    const refused = refusal(node);
    if (refused) return refused;
  }
  return undefined;
}

function isComputed(value: unknown): value is Computed {
  return Array.isArray(value) ? value.every(isComputed) : typeof value === "number" && Number.isFinite(value);
}

/** A result as it is read, without the last digits a computer's own arithmetic leaves (0.1 + 0.2 is 0.3). */
export function computedText(value: Computed): string {
  if (Array.isArray(value)) return `[${value.map(computedText).join(", ")}]`;
  // A whole number is exact as it is.
  return String(Number.isSafeInteger(value) ? value : Number(value.toPrecision(14))).replace("e+", "e");
}

/** The tool itself, the same for every maker that offers it. */
export function computeTool<Work>(): WorkTool<Work> {
  return {
    name: "compute",
    description: `Works out maths expressions exactly as written and gives each result. Use it for every number you calculate. Write numbers with a decimal point and no grouping (1234.5), * for every multiplication, ^ for powers, and lists or matrices as [1, 2] and [[1, 2], [3, 4]]. Constants: ${Object.keys(CONSTANTS).join(", ")}. Functions: ${Object.entries(FUNCTIONS)
      .map(([group, names]) => `${names.join(", ")} (${group})`)
      .join("; ")}. log(x) is the natural logarithm and log(x, base) takes a base; round(x, 2) rounds to 2 decimal places; std and variance are of a sample (they divide by n - 1). It knows no units or variables: put the values in.`,
    inputSchema: {
      type: "object",
      properties: { expressions: { type: "array", items: { type: "string" }, minItems: 1, maxItems: MAX_AT_ONCE, description: `Up to ${MAX_AT_ONCE} expressions, each worked out on its own, such as ["3 * 4^2 / 2", "round(10 / 3, 2)"].` } },
      required: ["expressions"],
      additionalProperties: false,
    },
    label: () => "Working out the numbers",
    run(input) {
      const expressions = expressionList(input.expressions);
      if (expressions.length === 0) return { text: '`expressions` is a list of expressions, such as ["3 * 4^2 / 2"].', isError: true };
      if (expressions.length > MAX_AT_ONCE) return { text: `At most ${MAX_AT_ONCE} expressions at a time; ${expressions.length} were sent.`, isError: true };
      const results = expressions.map((expression) => ({ expression, result: evaluate(expression) }));
      return {
        text: results.map(({ expression, result }) => ("value" in result ? `${expression} = ${computedText(result.value)}` : `${expression}: not worked out, ${result.problem}`)).join("\n"),
        ...(results.every(({ result }) => "problem" in result) ? { isError: true } : {}),
      };
    },
  };
}

/** The list as sent, or sent as JSON text or as one expression, as some agents do. */
function expressionList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((entry) => (typeof entry === "number" ? String(entry) : entry)).filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "");
  if (typeof value !== "string" || !value.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed) && parsed.every((entry) => typeof entry === "string")) return expressionList(parsed);
  } catch {
    // One expression, sent on its own.
  }
  return [value];
}
