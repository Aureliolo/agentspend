import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createFakeBackend } from "./lib/fake";

const { loaded } = vi.hoisted(() => ({ loaded: vi.fn() }));

const fakeApp = () => {
  loaded();
  return { App: () => null };
};

async function mount() {
  vi.resetModules();
  vi.doMock("./App", fakeApp);
  loaded.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve({ ok: false })),
  );
  const { Root } = await import("./Root");
  const backend = createFakeBackend();
  render(
    <Root
      load={() => Promise.resolve(backend)}
      keyed={false}
      snapshotUrl="/live-snapshot.json"
    />,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the dashboard chunk", () => {
  it("is fetched after the first screen, before anyone asks for it", async () => {
    await mount();
    expect(loaded).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(loaded).toHaveBeenCalled();
    });
  });

  it("waits for an idle browser", async () => {
    let idle: (() => void) | undefined;
    vi.stubGlobal("requestIdleCallback", (fn: () => void) => {
      idle = fn;
      return 1;
    });
    vi.stubGlobal("cancelIdleCallback", vi.fn());
    await mount();
    await vi.waitFor(() => {
      expect(idle).toBeDefined();
    });
    expect(loaded).not.toHaveBeenCalled();
    idle?.();
    await vi.waitFor(() => {
      expect(loaded).toHaveBeenCalled();
    });
  });

  it("is not fetched while a story is playing", async () => {
    const user = userEvent.setup();
    await mount();
    await user.click(
      await screen.findByRole("button", { name: "Play the story" }),
    );
    await new Promise((r) => setTimeout(r, 600));
    expect(loaded).not.toHaveBeenCalled();
  });
});
