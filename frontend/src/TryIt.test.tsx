import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createFakeBackend } from "./lib/fake";
import { REASON_TEXT } from "./lib/format";
import { Root } from "./Root";

vi.mock("@meshsdk/react", () => ({
  useWallet: () => ({ wallet: {}, connected: false }),
  CardanoWallet: () => null,
}));

const root = () => (
  <Root
    first={createFakeBackend()}
    keyed={false}
    snapshotUrl="/live-snapshot.json"
  />
);

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve({ ok: false })),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the first screen of demo mode", () => {
  it("shows three plain steps and plays the story with cards, details hidden", async () => {
    const user = userEvent.setup();
    render(root());
    expect(screen.getByText("Press play.")).toBeInTheDocument();
    expect(screen.getByText("Watch the agent try to pay.")).toBeInTheDocument();
    expect(
      screen.getByText("See what was refused and why."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Play the story" }));
    await screen.findByText(/^Paid: /);
    await user.click(screen.getByRole("button", { name: "Skip ahead" }));

    const cards = screen
      .getAllByRole("listitem")
      .filter((li) => li.classList.contains("story-card"));
    expect(cards.map((c) => c.className)).toEqual([
      "story-card paid",
      "story-card refused",
      "story-card refused",
      "story-card refused",
      "story-card note",
      "story-card refused",
    ]);
    expect(
      screen.getByText(`Refused. ${REASON_TEXT["unknown-supplier"]}`),
    ).toBeInTheDocument();
    for (const d of document.querySelectorAll("details"))
      expect(d).not.toHaveAttribute("open");
    const names = screen
      .getAllByText(/^Details/, { selector: "summary" })
      .map((s) => s.textContent);
    expect(new Set(names).size).toBe(names.length);
  });

  it("goes back to the story from the dashboard", async () => {
    const user = userEvent.setup();
    render(root());
    await user.click(
      screen.getByRole("button", { name: "Open the full dashboard" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Watch the story" }),
    );
    expect(
      await screen.findByRole("button", { name: "Play the story" }),
    ).toBeInTheDocument();
  });

  it("opens the unchanged dashboard in one click", async () => {
    const user = userEvent.setup();
    render(root());
    await user.click(
      screen.getByRole("button", { name: "Open the full dashboard" }),
    );
    expect(await screen.findAllByText("Demo mode")).not.toHaveLength(0);
    expect(
      await screen.findByRole("region", { name: "How to try AgentSpend" }),
    ).toBeInTheDocument();
  });
});
