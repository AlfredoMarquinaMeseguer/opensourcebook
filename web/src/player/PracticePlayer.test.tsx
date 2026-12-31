import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import type { ApiClient } from "../api/client";
import type { JsonObject, Output } from "../api/types";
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

function draw(props: Partial<PlayerProps> = {}, client?: Partial<ApiClient>) {
  const all: PlayerProps = { output: output(), finish: null, sources: [{ id: "s1", name: "Motion notes" }], go: vi.fn(), ...props };
  const wrap = (node: ReactNode) => (client ? <Ctx.Provider value={{ client: client as ApiClient, formats: [], edgeKinds: [], refreshInbox: () => undefined }}>{node}</Ctx.Provider> : node);
  return render(<MemoryRouter>{wrap(<PracticePlayer {...all} />)}</MemoryRouter>);
}

describe("PracticePlayer", () => {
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
    draw({}, { editOutput });
    await userEvent.click(screen.getByRole("button", { name: "Turn off Speed" }));
    expect(editOutput).toHaveBeenCalledWith("o1", { concepts: [{ id: "c1", active: false }] });
    expect(await screen.findByRole("button", { name: "Turn on Speed" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "Links: 0 of 1 on" }));
    expect(screen.getByText("Off, as Speed is off")).toBeInTheDocument();
  });

  it("rejects a link and offers to take it back", async () => {
    const rejected: JsonObject = { ...payload, links: [{ ...(payload.links as JsonObject[])[0]!, active: false }] };
    const editOutput = vi.fn(async () => output(rejected));
    draw({}, { editOutput });
    await userEvent.click(screen.getByRole("tab", { name: /^Links/ }));
    await userEvent.click(screen.getByRole("button", { name: "Reject the link: Speed is needed for Acceleration" }));
    expect(editOutput).toHaveBeenCalledWith("o1", { links: [{ id: "l1", active: false }] });
    expect(await screen.findByText("Rejected by you")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Take back the link/ })).toBeInTheDocument();
  });

  it("says when a change could not be saved, and leaves things as they were", async () => {
    draw({}, { editOutput: vi.fn(async () => Promise.reject(new Error("No answer from the engine."))) });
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
