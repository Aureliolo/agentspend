import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createFakeBackend } from "./lib/fake";
import { snapshotFixture } from "./lib/snapshot-fixture";
import { createSnapshotBackend, parseSnapshot } from "./lib/snapshot";
import { App, openTool } from "./test-app";

vi.mock("@meshsdk/react", () => ({
  useWallet: () => ({ wallet: {}, connected: false }),
  CardanoWallet: () => null,
  MeshProvider: ({ children }: { children: unknown }) => children,
}));

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
});

describe("moving about the sidebar", () => {
  it("keeps the supplier key and the validator tab while the views change", async () => {
    const user = userEvent.setup();
    render(
      <App backend={createFakeBackend()} keyed={false} initial="overview" />,
    );
    await screen.findAllByText("Active");
    await openTool(user);
    await user.click(
      await screen.findByRole("button", {
        name: "Use demo supplier Northwind Cloud",
      }),
    );
    await user.click(screen.getByRole("tab", { name: "Real validators" }));
    await user.click(screen.getByRole("button", { name: "Bills" }));
    await user.click(screen.getByRole("button", { name: "Agent demo" }));
    expect(
      screen.getByRole("tab", { name: "Real validators" }),
    ).toHaveAttribute("aria-selected", "true");
    await user.click(screen.getByRole("tab", { name: "Try an attack" }));
    expect(
      screen.getByText("Using demo supplier Northwind Cloud."),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Public key").length).toBeGreaterThan(0);
  });

  it("keeps a typed amount in the invoice form across views", async () => {
    const user = userEvent.setup();
    render(
      <App backend={createFakeBackend()} keyed={false} initial="overview" />,
    );
    await screen.findAllByText("Active");
    await openTool(user);
    await user.click(
      await screen.findByRole("button", {
        name: "Use demo supplier Northwind Cloud",
      }),
    );
    await user.type(screen.getByLabelText(/^Amount/), "42");
    await user.click(screen.getByRole("button", { name: "Bills" }));
    await user.click(screen.getByRole("button", { name: "Agent demo" }));
    expect(screen.getByLabelText(/^Amount/)).toHaveValue("42");
  });

  it("shows one theme everywhere", async () => {
    const user = userEvent.setup();
    render(
      <App backend={createFakeBackend()} keyed={false} initial="overview" />,
    );
    await screen.findAllByText("Active");
    await user.click(screen.getByRole("button", { name: "Dark theme" }));
    for (const view of ["Agent demo", "Bills", "Overview"]) {
      await user.click(screen.getByRole("button", { name: view }));
      expect(document.documentElement).toHaveAttribute("data-theme", "dark");
      expect(
        screen.getByRole("button", { name: "Light theme" }),
      ).toBeInTheDocument();
    }
  });

  it("moves focus to the page heading when the view changes", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(await screen.findByRole("button", { name: "Settings" }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Settings",
    );
    expect(screen.getByRole("main")).toContainElement(
      document.activeElement as HTMLElement,
    );
  });

  it("orders the navigation and groups the demo pages apart", async () => {
    render(
      <App backend={createFakeBackend()} keyed={false} initial="overview" />,
    );
    const nav = await screen.findByRole("navigation", { name: "Sections" });
    const names = within(nav)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(names).toEqual([
      "Overview",
      "Bills",
      "Suppliers",
      "Settings",
      "Agent demo",
    ]);
  });

  it("stays on the snapshot when a demo page would be next", async () => {
    render(
      <App
        backend={createSnapshotBackend(parseSnapshot(await snapshotFixture()))}
        keyed={false}
        initial="overview"
      />,
    );
    await screen.findAllByText("Active");
    expect(screen.queryByRole("button", { name: "Agent demo" })).toBeNull();
  });
});

describe("the bills register", () => {
  it("keeps a co-sign wait amber, counts it and filters it", async () => {
    const user = userEvent.setup();
    render(
      <App backend={createFakeBackend()} keyed={false} initial="overview" />,
    );
    await screen.findAllByText("Active");
    await openTool(user);
    await user.click(
      await screen.findByRole("button", {
        name: "Use demo supplier Northwind Cloud",
      }),
    );
    await user.type(screen.getByLabelText(/^Amount/), "150");
    await user.click(screen.getByRole("button", { name: "Sign invoice" }));
    await user.click(
      await screen.findByRole("button", { name: "Submit as the agent" }),
    );
    await user.click(screen.getByRole("button", { name: "Bills" }));
    const tabs = screen.getByRole("tablist", { name: "Bill status" });
    expect(
      within(tabs)
        .getAllByRole("tab")
        .map((t) => t.textContent),
    ).toEqual(["All", "Paid", "Refused", "Needs co-sign"]);
    await user.click(within(tabs).getByRole("tab", { name: "Needs co-sign" }));
    const table = await screen.findByRole("table", {
      name: /Bills the agent paid/,
    });
    const pill = within(table).getByText("Needs co-sign");
    expect(pill).toHaveClass("pill", "cosign");
    expect(pill).not.toHaveClass("refused");
    expect(within(table).queryByText("Paid")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Overview" }));
    const tile = screen.getByRole("region", {
      name: "Over co-sign threshold",
    });
    expect(within(tile).getByText("1")).toBeInTheDocument();
  });

  it("exports the visible rows as CSV", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(await screen.findByRole("button", { name: "Bills" }));
    const link = screen.getByRole("link", { name: "Export CSV" });
    const csv = decodeURIComponent(link.getAttribute("href") ?? "");
    expect(csv).toContain(
      '"When (UTC)","Supplier","Invoice","Amount","Status","Reason"\n',
    );
    expect(csv.split("\n").length).toBeGreaterThan(1);
  });
});
