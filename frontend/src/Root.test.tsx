import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createFakeBackend } from "./lib/fake";
import { snapshotFixture } from "./lib/snapshot-fixture";
import { Root } from "./Root";

vi.mock("@meshsdk/react", () => ({
  useWallet: () => ({ wallet: {}, connected: false }),
  CardanoWallet: () => <span>wallet connect</span>,
  MeshProvider: ({ children }: { children: unknown }) => children,
}));

const loader = () => {
  const backend = createFakeBackend();
  return () => Promise.resolve(backend);
};

const offer = "View the real preprod account (read-only snapshot)";

const openDashboard = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: "Open the full dashboard" }));

async function stubSnapshot() {
  const body = await snapshotFixture();
  const fetchMock = vi.fn(() =>
    Promise.resolve({ ok: true, text: () => Promise.resolve(body) }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the entry point's choice", () => {
  it("fetches the snapshot without keys, shows it, and goes back to the demo", async () => {
    const user = userEvent.setup();
    const fetchMock = await stubSnapshot();
    render(
      <Root load={loader()} keyed={false} snapshotUrl="/live-snapshot.json" />,
    );
    await openDashboard(user);
    await user.click(await screen.findByRole("button", { name: offer }));
    expect(await screen.findByText("Preprod, read-only")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/live-snapshot.json");

    await user.click(screen.getByRole("button", { name: "Back to the demo" }));
    expect(await screen.findAllByText("Demo mode")).not.toHaveLength(0);
    expect(screen.queryByText("Preprod, read-only")).toBeNull();
  });

  it("never fetches the snapshot or offers it when keys are set", async () => {
    const fetchMock = await stubSnapshot();
    render(<Root load={loader()} keyed snapshotUrl="/live-snapshot.json" />);
    await screen.findAllByText("Demo mode");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: offer })).toBeNull();
  });
});
