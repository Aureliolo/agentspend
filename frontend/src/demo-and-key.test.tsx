import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./test-app";
import type { Backend } from "./lib/backend";
import { createFakeBackend } from "./lib/fake";

vi.mock("@meshsdk/react", () => ({
  useWallet: () => ({ wallet: {}, connected: false }),
  CardanoWallet: () => null,
  MeshProvider: ({ children }: { children: unknown }) => children,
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
  await user.click(screen.getByRole("button", { name: "Bills" }));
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
    await user.click(screen.getByRole("button", { name: "Overview" }));
    await user.click(screen.getByRole("button", { name: "Bills" }));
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

    // jsdom cannot navigate to a download, and says so in the test output.
    const download = screen.getByRole("link", { name: "Download key file" });
    download.addEventListener("click", (e) => {
      e.preventDefault();
    });
    await user.click(download);
    await user.click(
      screen.getByRole("button", { name: "Generate a new key" }),
    );
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});

describe("the demo's attack hint and the supplier's limits", () => {
  it("names the cap and shows the selected supplier's three limits", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(await screen.findByRole("button", { name: "Bills" }));
    expect(
      await screen.findByText(/sign more than 600 ADA, its cap per invoice/),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Use demo supplier Northwind Cloud" }),
    );
    for (const [label, value] of [
      ["Max per invoice", "600 ADA"],
      ["Owner co-signs above", "100 ADA"],
      ["Max per period", "2,000 ADA"],
    ] as const)
      expect(screen.getByText(label).nextElementSibling).toHaveTextContent(
        value,
      );
  });
});

describe("demo mode is unmistakable", () => {
  it("shows a banner that stays on every tab", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await screen.findByText("Active");
    for (const tab of ["Bills", "Agent activity", "Settings"]) {
      await user.click(screen.getByRole("button", { name: tab }));
      expect(screen.getByRole("note")).toHaveTextContent(/demo/i);
    }
  });

  it("does not link demo receipts to an explorer", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await screen.findByText("Active");
    await user.click(screen.getByRole("button", { name: "Bills" }));
    const rows = await screen.findAllByRole("row");
    expect(rows.length).toBeGreaterThan(1);
    expect(
      within(screen.getByRole("main"))
        .queryAllByRole("link")
        .filter((a) => a.getAttribute("href")?.includes("cardanoscan")),
    ).toHaveLength(0);
    expect(screen.getByText(/so they carry no receipt/)).toBeInTheDocument();
  });

  it("names downloads demo and never says the chain did something", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await screen.findByText("Active");
    await user.click(screen.getByRole("button", { name: "Settings" }));
    expect(
      screen.getByRole("link", { name: "Download account file" }),
    ).toHaveAttribute("download", expect.stringMatching(/^demo-/));
    expect(document.body.textContent).not.toMatch(/the chain/i);
    await user.click(screen.getByRole("button", { name: "Agent activity" }));
    expect(document.body.textContent).not.toMatch(/the chain/i);
    await user.click(screen.getByRole("button", { name: "Bills" }));
    await user.click(
      screen.getByRole("button", { name: "Use demo supplier Northwind Cloud" }),
    );
    await user.type(screen.getByLabelText(/^Amount/), "5");
    await user.click(screen.getByRole("button", { name: "Sign invoice" }));
    expect(
      screen.getByRole("link", { name: "Download" }).getAttribute("download"),
    ).toMatch(/^demo-/);
  });
});

describe("a demo account file", () => {
  it("says it is a demo and live mode refuses it", async () => {
    const user = userEvent.setup();
    const demo = createFakeBackend();
    const seed = demo.seed;
    if (!seed) throw new Error("no seed");
    expect(seed.network).toBe("demo");
    const live = {
      ...demo,
      mode: "live",
      seed: undefined,
    } as unknown as Backend;
    render(<App backend={live} />);
    fireEvent.change(await screen.findByLabelText(/Account file/), {
      target: { value: JSON.stringify(seed) },
    });
    await user.click(screen.getByRole("button", { name: "Load account" }));
    expect(await screen.findByText(/demo account file/)).toHaveTextContent(
      "This is a demo account file, it only works in demo mode.",
    );
    expect(document.body.textContent).not.toMatch(/Cannot read/);
  });

  it("names the field that is wrong in a file that cannot be read", async () => {
    const user = userEvent.setup();
    const demo = createFakeBackend();
    const seed = demo.seed;
    if (!seed) throw new Error("no seed");
    render(<App backend={createFakeBackend({ seed: false })} />);
    fireEvent.change(await screen.findByLabelText(/Account file/), {
      target: { value: JSON.stringify({ ...seed, owner: "nope" }) },
    });
    await user.click(screen.getByRole("button", { name: "Load account" }));
    expect(await screen.findByText(/Cannot read/)).toHaveTextContent(
      "Cannot read that account file: owner is missing or malformed",
    );
    expect(document.body.textContent).not.toMatch(/not an account file/);
  });
});
