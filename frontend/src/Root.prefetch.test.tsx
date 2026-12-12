import { render } from "@testing-library/react";
import { Root } from "./Root";
import { createFakeBackend } from "./lib/fake";

const { loaded } = vi.hoisted(() => ({ loaded: vi.fn() }));

vi.mock("./App", () => {
  loaded();
  return { App: () => null };
});

describe("the dashboard chunk", () => {
  it("is fetched after the first screen, before anyone asks for it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve({ ok: false })),
    );
    const backend = createFakeBackend();
    render(
      <Root
        load={() => Promise.resolve(backend)}
        keyed={false}
        snapshotUrl="/live-snapshot.json"
      />,
    );
    expect(loaded).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(loaded).toHaveBeenCalled();
    });
  });
});
