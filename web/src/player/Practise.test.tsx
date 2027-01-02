import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import type { ApiClient } from "../api/client";
import type { JsonObject, Output, Practising } from "../api/types";
import { Ctx } from "../app/context";
import { now } from "../test/fakeEngine";
import { PracticePlayer } from "./PracticePlayer";
import type { PlayerProps } from "./players";

const levels = ["Remember", "Understand", "Apply", "Analyze", "Evaluate"].map((name, index) => ({ id: index + 1, name, colorSlot: index + 1 }));
const standing = (concept: string, level = 1, more: Partial<Practising["standings"][number]> = {}) => ({ concept, track: "theory", level, standing: "climbing" as const, ...more });
const at = (state: Practising["state"], more: Partial<Practising> = {}): Practising => ({ state, levels, standings: [standing("c1"), standing("c2")], summary: { answered: 0, skips: 0 }, ...more });
const question = (id: string, more: JsonObject = {}): Practising =>
  at("ask", {
    question: {
      id,
      question: { id, kind: "choice", topic: "Speed", prompt: `What does ${id} ask?`, options: ["Distance in a time", "A direction"], answer: 0, points: 1, feedback: { correct: "That is what it measures.", incorrect: "A direction is not part of it." }, cites: [{ sourceId: "s1", quote: "distance covered" }], ...more },
      track: "theory",
      level: 2,
      target: "c1",
      concepts: ["c1", "c2"],
      links: [],
    },
  });
const concept = (id: string, name: string): JsonObject => ({ id, name, group: "Moving", detail: `What ${name} is.`, tracks: ["theory"], cites: [], active: true, position: 1 });
const output = { id: "o1", type: "practice", title: "Motion", schemaVersion: 1, createdAt: now, updatedAt: now, payload: { title: "Motion", concepts: [concept("c1", "Speed"), concept("c2", "Velocity")], links: [], linkTypes: [] }, citations: [], sources: [] } as unknown as Output;

function draw(client: Partial<ApiClient>, props: Partial<PlayerProps> = {}) {
  const full = { practice: vi.fn(async () => at("new")), practiceNext: vi.fn(async () => question("q1")), practiceAnswer: vi.fn(async () => undefined), practiceContinue: vi.fn(async () => question("q9")), ...client };
  render(
    <MemoryRouter>
      <Ctx.Provider value={{ client: full as unknown as ApiClient, formats: [], edgeKinds: [], refreshInbox: () => undefined }}>
        <PracticePlayer output={output} finish={null} sources={[{ id: "s1", name: "Motion notes" }]} go={vi.fn()} {...props} />
      </Ctx.Provider>
    </MemoryRouter>,
  );
  return full;
}

describe("Practise", () => {
  it("asks nothing of the agent until the person starts", async () => {
    const client = draw({});
    await userEvent.click(await screen.findByRole("button", { name: "Start practising" }));
    expect(client.practiceNext).toHaveBeenCalledExactlyOnceWith("o1");
    expect(await screen.findByText("What does q1 ask?")).toBeInTheDocument();
    expect(screen.getByText("Level 2: Understand")).toBeInTheDocument();
  });

  it("shows right or wrong at once, keeps the answer, names the concepts only then, and goes on", async () => {
    const next = vi.fn(async () => question("q2"));
    const here = vi.fn();
    const client = draw({ practice: vi.fn(async () => question("q1")), practiceNext: next }, { here });
    await userEvent.click(await screen.findByRole("button", { name: /A direction/ }));
    expect(screen.getByText(/A direction is not part of it\./)).toBeInTheDocument();
    expect(screen.getByText("About: Speed, Velocity")).toBeInTheDocument();
    expect(client.practiceAnswer).toHaveBeenCalledExactlyOnceWith("o1", "q1", { choice: 1 });
    expect(here).toHaveBeenLastCalledWith({ concept: "c1" });
    expect(screen.queryByRole("button", { name: "Skip this one" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Next question" }));
    expect(await screen.findByText("What does q2 ask?")).toBeInTheDocument();
    expect(screen.queryByText(/^About:/)).toBeNull();
    expect(client.practiceAnswer).toHaveBeenCalledOnce();
  });

  it("answers and goes on with the keys", async () => {
    const client = draw({ practice: vi.fn(async () => question("q1")), practiceNext: vi.fn(async () => question("q2")) });
    await screen.findByText("What does q1 ask?");
    await userEvent.keyboard("a");
    expect(client.practiceAnswer).toHaveBeenCalledWith("o1", "q1", { choice: 0 });
    await userEvent.keyboard("{ArrowRight}");
    expect(await screen.findByText("What does q2 ask?")).toBeInTheDocument();
  });

  it("skips a question, with no answer", async () => {
    const client = draw({ practice: vi.fn(async () => question("q1")), practiceNext: vi.fn(async () => question("q2")) });
    await userEvent.click(await screen.findByRole("button", { name: "Skip this one" }));
    expect(client.practiceAnswer).toHaveBeenCalledExactlyOnceWith("o1", "q1", undefined);
    expect(await screen.findByText("What does q2 ask?")).toBeInTheDocument();
  });

  it("says when an answer was not kept, and sends it again before going on", async () => {
    const practiceAnswer = vi.fn().mockRejectedValueOnce(new Error("No connection.")).mockResolvedValue(undefined);
    const practiceNext = vi.fn(async () => question("q2"));
    draw({ practice: vi.fn(async () => question("q1")), practiceAnswer, practiceNext });
    await userEvent.click(await screen.findByRole("button", { name: /Distance in a time/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("No connection.");
    await userEvent.click(screen.getByRole("button", { name: "Next question" }));
    expect(await screen.findByText("What does q2 ask?")).toBeInTheDocument();
    expect(practiceAnswer.mock.calls).toEqual([["o1", "q1", { choice: 0 }], ["o1", "q1", { choice: 0 }]]);
  });

  it("waits while questions are written, and shows the first as soon as it is there", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const practiceNext = vi.fn().mockResolvedValueOnce(at("making", { making: { written: 0, of: 12, step: "Writing question 1 of 12" } })).mockResolvedValue(question("q1"));
      draw({ practice: vi.fn(async () => at("ready")), practiceNext });
      (await screen.findByRole("button", { name: "Carry on" })).click();
      expect(await screen.findByText("Writing question 1 of 12")).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(2_100));
      expect(await screen.findByText("What does q1 ask?")).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(practiceNext).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says why none could be written, and tries again when asked", async () => {
    const client = draw({ practice: vi.fn(async () => at("stuck", { problem: "Your agent is signed out." })) });
    expect(await screen.findByText("Your agent is signed out.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(client.practiceNext).toHaveBeenCalledWith("o1", "make");
  });

  it("says when the visit's questions are used up, and goes on when told to", async () => {
    const practiceNext = vi.fn().mockResolvedValueOnce(at("full")).mockResolvedValue(question("q2"));
    draw({ practice: vi.fn(async () => question("q1")), practiceNext });
    await userEvent.click(await screen.findByRole("button", { name: /Distance in a time/ }));
    await userEvent.click(screen.getByRole("button", { name: "Next question" }));
    expect(await screen.findByText("You have filled today's practice")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Keep going" }));
    expect(practiceNext).toHaveBeenLastCalledWith("o1", "more");
    expect(await screen.findByText("What does q2 ask?")).toBeInTheDocument();
  });

  it("ends the day with what was got right by name, which come back next, and going on now", async () => {
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
    const later = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const client = draw({ practice: vi.fn(async () => at("waiting", { dueAt: tomorrow, standings: [standing("c1", 5, { standing: "reached", passedAt: new Date().toISOString(), dueAt: later }), standing("c2", 5, { standing: "reached", passedAt: "2026-01-01T09:00:00.000Z", dueAt: tomorrow })] })) });
    expect(await screen.findByText("Right at the top today: Speed.")).toBeInTheDocument();
    expect(screen.getByText(/^Next to come back: Velocity\. Tomorrow, /)).toBeInTheDocument();
    const bar = await screen.findByRole("region", { name: "Concepts at each level" });
    expect(within(bar).getByText("Evaluate", { exact: false })).toHaveTextContent("100%");
    await userEvent.click(screen.getByRole("button", { name: "Continue now" }));
    expect(client.practiceContinue).toHaveBeenCalledWith("o1");
    expect(await screen.findByText("What does q9 ask?")).toBeInTheDocument();
  });

  it("sums up at the end, says when to check if days were skipped, and keeps going", async () => {
    const learned = [standing("c1", 5, { standing: "learned" }), standing("c2", 5, { standing: "learned" })];
    const client = draw({ practice: vi.fn(async () => at("learned", { standings: learned, summary: { answered: 41, skips: 2, startedAt: "2027-01-02T10:00:00.000Z", checkAt: new Date(Date.now() + 86_400_000).toISOString() } })) });
    expect(await screen.findByText(/^2 concepts · questions answered: 41, since /)).toBeInTheDocument();
    expect(screen.getByText(/come back and check what stayed with you: Tomorrow\./i)).toBeInTheDocument();
    expect(await screen.findByText("2 of 2 learned")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Keep going" }));
    expect(client.practiceContinue).toHaveBeenCalledWith("o1");
    expect(await screen.findByText("What does q9 ask?")).toBeInTheDocument();
  });

  it("does not say to come back when no day was skipped", async () => {
    draw({ practice: vi.fn(async () => at("learned", { summary: { answered: 41, skips: 0, checkAt: "2027-01-09T10:00:00.000Z" } })) });
    expect(await screen.findByText("You have learned every concept")).toBeInTheDocument();
    expect(screen.queryByText(/check what stayed/)).toBeNull();
  });

  it("ticks the item done once every concept is learned", async () => {
    const complete = vi.fn();
    draw({ practice: vi.fn(async () => at("learned")) }, { complete });
    expect(await screen.findByText("You have learned every concept")).toBeInTheDocument();
    await waitFor(() => expect(complete).toHaveBeenCalled());
  });
});
