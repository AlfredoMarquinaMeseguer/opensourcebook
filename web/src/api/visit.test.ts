import { visitId } from "./visit";

describe("visitId", () => {
  it("stays the same through the day and a reload, and is new the next day and in another tab", async () => {
    const morning = new Date(2027, 0, 2, 9);
    const first = visitId(morning);
    expect(visitId(new Date(2027, 0, 2, 22))).toBe(first);
    expect(visitId(new Date(2027, 0, 3, 9))).not.toBe(first);
    vi.resetModules();
    expect((await import("./visit")).visitId(morning)).toBe(first);
    vi.resetModules();
    window.sessionStorage.clear();
    expect((await import("./visit")).visitId(morning)).not.toBe(first);
  });
});
