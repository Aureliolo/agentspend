import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./App";
import { createFakeBackend } from "./lib/fake";

vi.mock("@meshsdk/react", () => ({
  useWallet: () => ({ wallet: {}, connected: false }),
  CardanoWallet: () => null,
}));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

function stored(): string {
  return JSON.stringify([
    ...Object.entries(localStorage),
    ...Object.entries(sessionStorage),
  ]);
}

async function generate(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Supplier tool" }));
  await user.click(screen.getByRole("button", { name: "Generate a key" }));
  return screen.getByText(/^Public key$/).nextElementSibling?.textContent ?? "";
}

describe("the supplier secret key", () => {
  it("is never written to browser storage", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await screen.findByText("Active");
    await generate(user);
    expect(stored()).not.toMatch(/[0-9a-f]{64}/);
  });

  it("survives a change of tab, downloads as a key file and loads back", async () => {
    const user = userEvent.setup();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<App backend={createFakeBackend()} />);
    await screen.findByText("Active");
    const pub = await generate(user);
    await user.click(screen.getByRole("button", { name: "Account" }));
    await user.click(screen.getByRole("button", { name: "Supplier tool" }));
    expect(screen.getByText(pub)).toBeInTheDocument();

    const link = screen.getByRole("link", { name: "Download key file" });
    const href = link.getAttribute("href") ?? "";
    const body = JSON.parse(
      decodeURIComponent(href.slice(href.indexOf(",") + 1)),
    ) as { secretKey: string; publicKey: string };
    expect(body.publicKey).toBe(pub);
    expect(link.getAttribute("download")).toMatch(/key.*\.json$/);

    await user.click(
      screen.getByRole("button", { name: "Generate a new key" }),
    );
    expect(screen.queryByText(pub)).not.toBeInTheDocument();
    const file = new File([JSON.stringify(body)], "key.json", {
      type: "application/json",
    });
    await user.upload(screen.getByLabelText("Load a key file"), file);
    expect(await screen.findByText(pub)).toBeInTheDocument();
  });

  it("asks before a new key replaces one that was not saved", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<App backend={createFakeBackend()} />);
    await screen.findByText("Active");
    const pub = await generate(user);
    await user.click(
      screen.getByRole("button", { name: "Generate a new key" }),
    );
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(screen.getByText(pub)).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Download key file" }));
    await user.click(
      screen.getByRole("button", { name: "Generate a new key" }),
    );
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});

describe("demo mode is unmistakable", () => {
  it("shows a banner that stays on every tab", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await screen.findByText("Active");
    for (const tab of ["Payments", "Agent activity", "Supplier tool"]) {
      await user.click(screen.getByRole("button", { name: tab }));
      expect(screen.getByRole("note")).toHaveTextContent(/demo/i);
    }
  });

  it("does not link demo receipts to an explorer", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await screen.findByText("Active");
    await user.click(screen.getByRole("button", { name: "Payments" }));
    const rows = await screen.findAllByRole("row");
    expect(rows.length).toBeGreaterThan(1);
    expect(
      within(screen.getByRole("main")).queryAllByRole("link"),
    ).toHaveLength(0);
    expect(screen.getAllByText(/demo, no receipt/).length).toBeGreaterThan(0);
  });

  it("names downloads demo and never says the chain did something", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await screen.findByText("Active");
    expect(
      screen.getByRole("link", { name: "Download account file" }),
    ).toHaveAttribute("download", expect.stringMatching(/^demo-/));
    expect(document.body.textContent).not.toMatch(/the chain/i);
    await user.click(screen.getByRole("button", { name: "Agent activity" }));
    expect(document.body.textContent).not.toMatch(/the chain/i);
    await user.click(screen.getByRole("button", { name: "Supplier tool" }));
    await user.click(
      screen.getByRole("button", { name: "Use demo supplier Northwind Cloud" }),
    );
    await user.type(screen.getByLabelText("Pay to (address)"), "addr_test1q");
    await user.type(screen.getByLabelText(/^Amount/), "5");
    await user.click(screen.getByRole("button", { name: "Sign invoice" }));
    expect(
      screen.getByRole("link", { name: "Download" }).getAttribute("download"),
    ).toMatch(/^demo-/);
  });
});
