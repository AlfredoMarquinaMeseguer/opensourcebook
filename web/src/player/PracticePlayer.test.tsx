import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import type { ApiClient } from "../api/client";
import type { FormatDescriptor, JsonObject, Output, Practising } from "../api/types";
import { Ctx } from "../app/context";
import { now } from "../test/fakeEngine";
import { PracticePlayer } from "./PracticePlayer";
import { asPractice, linkIsOn } from "./practiceData";
import type { PlayerProps } from "./players";

const cite = (quote: string) => ({ sourceId: "s1", quote });
const concept = (id: string, name: string, group: string, more: JsonObject = {}): JsonObject => ({ id, name, group, detail: `What ${name} is.`, tracks: ["theory"], cites: [cite(`${name} in the source`)], active: true, position: 1, ...more });
const payload: JsonObject = {
  schemaVersion: 1,
  title: "Motion",
  about: "Speed and what builds on it.",
  concepts: [concept("c1", "Speed", "Moving", { method: [cite("divide the distance by the time")] }), concept("c2", "Acceleration", "Moving"), concept("c3", "Force", "Pushing")],
  links: [{ id: "l1", from: "c1", to: "c2", type: "prerequisite-of", reason: "Acceleration is a change in speed.", cites: [cite("speed comes first")], active: true }],
  linkTypes: [{ id: "prerequisite-of", label: "is needed for", directed: true }],
};

function output(p: JsonObject = payload): Output {
  return { id: "o1", type: "practice", title: "Motion", schemaVersion: 1, createdAt: now, updatedAt: now, payload: p, citations: [], sources: [] } as unknown as Output;
}

const format: FormatDescriptor = {
  id: "practice",
  label: "practice",
  plural: "practices",
  colorSlot: 6,
  icon: "layers",
  ready: true,
  settings: [
    { key: "batchesPerVisit", label: "Rounds of questions per visit", group: "Study pace", kind: "number", min: 0, max: 20, step: 1, specialValues: [{ value: 0, means: "none", label: "No limit" }] },
    { key: "agent", label: "Agent & model", kind: "agent", role: "make" },
  ],
  defaults: { batchesPerVisit: 3 },
};

function draw(props: Partial<PlayerProps> = {}, client?: Partial<ApiClient>, formats: FormatDescriptor[] = []) {
  const all: PlayerProps = { output: output(), finish: null, sources: [{ id: "s1", name: "Motion notes" }], go: vi.fn(), ...props };
  const wrap = (node: ReactNode) => (client ? <Ctx.Provider value={{ client: client as ApiClient, formats, edgeKinds: [], refreshInbox: () => undefined }}>{node}</Ctx.Provider> : node);
  return render(<MemoryRouter>{wrap(<PracticePlayer {...all} />)}</MemoryRouter>);
}

/** The same with an engine to save to, on the list of concepts. */
async function drawConcepts(props: Partial<PlayerProps>, client: Partial<ApiClient>) {
  const drawn = draw(props, { practice: vi.fn(async () => ({ state: "new", levels: [], standings: [], summary: { answered: 0, skips: 0 } }) as Practising), ...client });
  await userEvent.click(screen.getByRole("tab", { name: /^Concepts/ }));
  return drawn;
}

describe("PracticePlayer", () => {
  it("changes its settings in a tab of their own, under their heading, starting from what is kept", async () => {
    const practice = vi.fn(async () => ({ state: "new", levels: [], standings: [], summary: { answered: 0, skips: 0 } }) as Practising);
    const practiceSettings = vi.fn().mockRejectedValueOnce(new Error("No connection.")).mockResolvedValue({ ...output(), settings: { batchesPerVisit: 4, agent: "agent" } });
    draw({ output: { ...output(), settings: { agent: "agent" } } as Output }, { practice, practiceSettings }, [format]);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Practise", "Concepts: 3 of 3 on", "Links: 1 of 1 on", "Settings"]);
    await userEvent.click(screen.getByRole("tab", { name: "Settings" }));
    const pace = screen.getByRole("region", { name: "Study pace" });
    expect(within(pace).getByText("3")).toBeInTheDocument();
    expect(screen.queryByText("Agent & model")).toBeNull();
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await userEvent.click(within(pace).getByRole("button", { name: "More" }));
    await userEvent.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent("No connection.");
    expect(within(pace).getByText("4")).toBeInTheDocument();
    await userEvent.click(save);
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(practiceSettings.mock.calls).toEqual([["o1", { batchesPerVisit: 4 }], ["o1", { batchesPerVisit: 4 }]]);
    expect(save).toBeDisabled();
    // Back to the default is sent as its number, not left out.
    await userEvent.click(within(pace).getByRole("button", { name: "Less" }));
    await userEvent.click(save);
    expect(practiceSettings).toHaveBeenLastCalledWith("o1", { batchesPerVisit: 3 });
  });

  it("shows the concepts under their topics, and opens one to its cites, its method and its links", async () => {
    const here = vi.fn();
    const onOpenCite = vi.fn();
    draw({ here, onOpenCite });
    const moving = screen.getByRole("region", { name: "Moving" });
    expect(within(moving).getAllByRole("button", { expanded: false })).toHaveLength(2);
    expect(within(screen.getByRole("region", { name: "Pushing" })).getByText("Force")).toBeInTheDocument();
    await userEvent.click(within(moving).getByRole("button", { name: /^Speed/ }));
    expect(here).toHaveBeenCalledWith({ concept: "c1" });
    expect(within(moving).getByText("Speed in the source")).toBeInTheDocument();
    expect(within(moving).getByText("How to do it, from your sources")).toBeInTheDocument();
    expect(within(moving).getByText("Acceleration is a change in speed.")).toBeInTheDocument();
    await userEvent.click(within(moving).getByRole("button", { name: /speed comes first/ }));
    expect(onOpenCite).toHaveBeenCalledWith(cite("speed comes first"));
    // With nowhere to save, nothing can be turned off here.
    expect(screen.queryByRole("button", { name: /Turn off|Reject/ })).toBeNull();
  });

  it("shows where each concept stands, in the list and on the map, and does the same from the map", async () => {
    const levels = [{ id: 1, name: "Remember", colorSlot: 7 }, { id: 2, name: "Understand", colorSlot: 2 }];
    const stand = (id: string, level: number, standing: "climbing" | "learned") => ({ concept: id, track: "theory", level, standing });
    const practice = vi.fn(async (): Promise<Practising> => ({ state: "ready", levels, standings: [stand("c1", 2, "learned"), stand("c2", 1, "climbing"), stand("c3", 1, "climbing")], summary: { answered: 4, skips: 0 } }));
    const off = { ...payload, concepts: [{ ...(payload.concepts as JsonObject[])[0]!, active: false }, ...(payload.concepts as JsonObject[]).slice(1)] };
    const editOutput = vi.fn(async () => output(off));
    const here = vi.fn();
    draw({ here }, { practice, editOutput });
    expect(await screen.findByText("1 of 3 learned")).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: "Concepts at each level" })).toHaveTextContent(/1Remember 67%.*2Understand 33%/);
    await userEvent.click(screen.getByRole("tab", { name: /^Concepts/ }));
    expect(screen.getByRole("button", { name: /^Speed/ })).toHaveTextContent("Understand · Learned");

    await userEvent.click(screen.getByRole("button", { name: "Map" }));
    const map = screen.getByRole("region", { name: "The map" });
    expect(within(map).getByText("Moving")).toBeInTheDocument();
    await userEvent.click(within(map).getByRole("button", { name: "Acceleration, Level 1: Remember" }));
    expect(here).toHaveBeenLastCalledWith({ concept: "c2" });
    // A link leads to the concept at its other end.
    await userEvent.click(within(screen.getByRole("region", { name: "Acceleration" })).getByRole("button", { name: "Speed" }));
    const speed = screen.getByRole("region", { name: "Speed" });
    expect(within(speed).getByText("Speed in the source")).toBeInTheDocument();
    const before = practice.mock.calls.length;
    await userEvent.click(within(speed).getByRole("button", { name: "Turn off Speed" }));
    expect(editOutput).toHaveBeenCalledWith("o1", { concepts: [{ id: "c1", active: false }] });
    expect(await within(map).findByRole("button", { name: "Speed, Off" })).toBeInTheDocument();
    expect(practice.mock.calls.length).toBe(before + 1);
  });

  it("says so when a concept stands on its own", async () => {
    draw();
    await userEvent.click(screen.getByRole("button", { name: /^Force/ }));
    expect(screen.getByText("Your sources leave this one on its own.")).toBeInTheDocument();
  });

  it("lists every link with its reason and its words, reached by click or arrow key", async () => {
    draw();
    screen.getByRole("tab", { name: "Concepts: 3 of 3 on" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Links: 1 of 1 on" })).toHaveFocus();
    const row = within(screen.getByRole("tabpanel")).getAllByRole("listitem")[0]!;
    expect(row).toHaveTextContent("Speed is needed for Acceleration");
    expect(row).toHaveTextContent("speed comes first");
  });

  it("turns a concept off, sending only that, and shows its links off with it", async () => {
    const off: JsonObject = { ...payload, concepts: [concept("c1", "Speed", "Moving", { active: false }), ...(payload.concepts as JsonObject[]).slice(1)] };
    const editOutput = vi.fn(async () => output(off));
    await drawConcepts({}, { editOutput });
    await userEvent.click(screen.getByRole("button", { name: "Turn off Speed" }));
    expect(editOutput).toHaveBeenCalledWith("o1", { concepts: [{ id: "c1", active: false }] });
    expect(await screen.findByRole("button", { name: "Turn on Speed" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "Links: 0 of 1 on" }));
    expect(screen.getByText("Off, as Speed is off")).toBeInTheDocument();
  });

  it("changes a concept's words, sending only what differs, and shows them wherever it is named", async () => {
    const reworded: JsonObject = { ...payload, concepts: [concept("c1", "Average speed", "Rates", { detail: "What Speed is.", made: { name: "Speed", detail: "What Speed is.", group: "Moving" } }), ...(payload.concepts as JsonObject[]).slice(1)] };
    const editOutput = vi.fn(async () => output(reworded));
    await drawConcepts({}, { editOutput });
    await userEvent.click(screen.getByRole("button", { name: /^Speed/ }));
    await userEvent.click(screen.getByRole("button", { name: "Change Speed" }));
    const form = screen.getByRole("form", { name: "Change Speed" });
    const name = within(form).getByRole("textbox", { name: "Name" });
    expect(name).toHaveFocus();
    await userEvent.clear(name);
    expect(within(form).getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.type(name, "Average speed");
    const topic = within(form).getByRole("combobox", { name: "Topic" });
    await userEvent.clear(topic);
    await userEvent.type(topic, "Rates{Enter}");
    expect(editOutput).toHaveBeenCalledWith("o1", { concepts: [{ id: "c1", name: "Average speed", group: "Rates" }] });
    const moved = await screen.findByRole("region", { name: "Rates" });
    expect(within(moved).getByText("Changed by you")).toBeInTheDocument();
    expect(within(moved).getByText("The maker wrote: Speed. What Speed is.")).toBeInTheDocument();
    expect(within(moved).getByRole("button", { name: "Change Average speed" })).toHaveFocus();
    expect(moved).toHaveTextContent("Average speed is needed for Acceleration");
    await userEvent.click(within(moved).getByRole("button", { name: "Change Average speed" }));
    await userEvent.click(screen.getByRole("button", { name: "Put the maker's words back" }));
    expect(editOutput).toHaveBeenLastCalledWith("o1", { concepts: [{ id: "c1", putBack: true }] });
  });

  it("keeps what was typed when it is refused, says why beside it, and Escape leaves it as it was", async () => {
    const editOutput = vi.fn(async () => Promise.reject(new Error('There is already a concept named "Force".')));
    await drawConcepts({}, { editOutput });
    await userEvent.click(screen.getByRole("button", { name: /^Speed/ }));
    await userEvent.click(screen.getByRole("button", { name: "Change Speed" }));
    await userEvent.clear(screen.getByRole("textbox", { name: "Name" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "Force");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await within(screen.getByRole("form")).findByRole("alert")).toHaveTextContent('There is already a concept named "Force".');
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Force");
    await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "{Escape}");
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Change Speed" })).toHaveFocus();
  });

  it("rejects a link and offers to take it back", async () => {
    const rejected: JsonObject = { ...payload, links: [{ ...(payload.links as JsonObject[])[0]!, active: false }] };
    const editOutput = vi.fn(async () => output(rejected));
    await drawConcepts({}, { editOutput });
    await userEvent.click(screen.getByRole("tab", { name: /^Links/ }));
    await userEvent.click(screen.getByRole("button", { name: "Reject the link: Speed is needed for Acceleration" }));
    expect(editOutput).toHaveBeenCalledWith("o1", { links: [{ id: "l1", active: false }] });
    expect(await screen.findByText("Rejected by you")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Take back the link/ })).toBeInTheDocument();
  });

  it("says when a change could not be saved, and leaves things as they were", async () => {
    await drawConcepts({}, { editOutput: vi.fn(async () => Promise.reject(new Error("No answer from the engine."))) });
    await userEvent.click(screen.getByRole("button", { name: "Turn off Speed" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("No answer from the engine.");
    await waitFor(() => expect(screen.getByRole("button", { name: "Turn off Speed" })).toBeEnabled());
  });

  it("reads a payload defensively", () => {
    expect(asPractice(undefined)).toMatchObject({ concepts: [], links: [], groups: [] });
    const read = asPractice({ ...payload, links: [{ id: "l1", from: "c1", to: "gone", type: "x" }, { id: "l2", from: "c1", to: "c2", type: "unknown" }] });
    expect(read.links.map((l) => [l.id, l.label, linkIsOn(l)])).toEqual([["l2", "unknown", true]]);
  });
});
