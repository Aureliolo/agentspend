import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createFakeBackend } from "./lib/fake";
import { REASON_TEXT } from "./lib/format";
import { App } from "./test-app";

vi.mock("@meshsdk/react", () => ({
  useWallet: () => ({ wallet: {}, connected: false }),
  CardanoWallet: () => null,
  MeshProvider: ({ children }: { children: unknown }) => children,
}));

beforeEach(() => {
  localStorage.clear();
});

const setup = () => userEvent.setup();
const demo = () => (
  <App backend={createFakeBackend()} keyed={false} initial="demo" />
);

describe("the attacks after the story", () => {
  const afterStory = async (label: string) => {
    const user = setup();
    render(demo());
    // The dashboard loads while the visitor reads, so its session is older than the story.
    await user.click(await screen.findByRole("tab", { name: "Try an attack" }));
    await screen.findByRole("button", { name: label });
    await user.click(screen.getByRole("tab", { name: "Story" }));
    await user.click(screen.getByRole("button", { name: "Play the story" }));
    await user.click(await screen.findByRole("button", { name: "Skip ahead" }));
    await user.click(screen.getByRole("tab", { name: "Try an attack" }));
    await user.click(await screen.findByRole("button", { name: label }));
    const slot = document.querySelector<HTMLElement>(".attack-slot");
    if (!slot) throw new Error("no attack card");
    return within(slot);
  };

  it("pays a valid invoice", async () => {
    const card = await afterStory("Valid invoice, 50 ADA");
    expect(await card.findByText(/Paid 50 ADA/)).toBeInTheDocument();
  });

  it("refuses an invoice over the cap", async () => {
    const card = await afterStory("Over the cap, 700 ADA");
    expect(
      await card.findByText(REASON_TEXT["over-invoice-cap"]),
    ).toBeInTheDocument();
    expect(card.queryByText(REASON_TEXT["replayed-nonce"])).toBeNull();
  });

  it("refuses an unknown supplier", async () => {
    const card = await afterStory("Unknown supplier");
    expect(
      await card.findByText(REASON_TEXT["unknown-supplier"]),
    ).toBeInTheDocument();
  });

  it("refuses the same invoice twice", async () => {
    const card = await afterStory("Same invoice twice");
    expect(
      await card.findByText(REASON_TEXT["replayed-nonce"]),
    ).toBeInTheDocument();
  });
});

describe("the supplier drawer", () => {
  it("takes focus in, closes on Escape and gives focus back to its row", async () => {
    const user = setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(await screen.findByRole("button", { name: "Suppliers" }));
    const row = await screen.findByRole("button", { name: "Northwind Cloud" });
    await user.click(row);
    const drawer = screen.getByRole("dialog", { name: "Edit supplier" });
    expect(drawer).toContainElement(document.activeElement as HTMLElement);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(row).toHaveFocus();
  });

  it("keeps a draft when Escape is pressed on another page", async () => {
    const user = setup();
    render(<App backend={createFakeBackend()} keyed={false} />);
    await user.click(await screen.findByRole("button", { name: "Suppliers" }));
    await user.click(
      await screen.findByRole("button", { name: "Northwind Cloud" }),
    );
    await user.click(screen.getByRole("button", { name: "Agent demo" }));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Suppliers" }));
    expect(screen.getByRole("dialog", { name: "Edit supplier" })).toBeVisible();
  });

  it("gives focus back to the Add button", async () => {
    const user = setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(await screen.findByRole("button", { name: "Suppliers" }));
    const add = await screen.findByRole("button", { name: "Add supplier" });
    await user.click(add);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(add).toHaveFocus();
  });

  it("names the supplier in its error", async () => {
    const user = setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(await screen.findByRole("button", { name: "Suppliers" }));
    await user.click(
      await screen.findByRole("button", { name: "Northwind Cloud" }),
    );
    const drawer = screen.getByRole("dialog", { name: "Edit supplier" });
    const max = within(drawer).getByLabelText(/^Max per invoice/);
    await user.clear(max);
    await user.type(max, "abc");
    await user.click(within(drawer).getByRole("button", { name: "Save" }));
    expect(
      await within(drawer).findByText(/^Northwind Cloud: /),
    ).toBeInTheDocument();
  });
});

describe("the bills tabs", () => {
  const bills = async () => {
    const user = setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(await screen.findByRole("button", { name: "Bills" }));
    return user;
  };

  it("keeps the chosen tab while the views change", async () => {
    const user = await bills();
    await user.click(screen.getByRole("tab", { name: "Refused" }));
    await user.click(screen.getByRole("button", { name: "Overview" }));
    await user.click(screen.getByRole("button", { name: "Bills" }));
    expect(screen.getByRole("tab", { name: "Refused" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("moves between tabs with the arrow keys", async () => {
    const user = await bills();
    screen.getByRole("tab", { name: "All" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Paid" })).toHaveFocus();
    expect(screen.getByRole("tab", { name: "Paid" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await user.keyboard("{End}");
    expect(screen.getByRole("tab", { name: "Needs co-sign" })).toHaveFocus();
  });

  it("names the filter on an empty tab and disables the export", async () => {
    const user = await bills();
    await user.click(screen.getByRole("tab", { name: "Needs co-sign" }));
    expect(
      screen.getByText("No bills need your co-signature."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeDisabled();
  });

  it("opens the refused bills from the old activity entry", async () => {
    render(<App backend={createFakeBackend()} initial="activity" />);
    expect(await screen.findByRole("tab", { name: "Refused" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("exports the reason of each refused bill", async () => {
    const user = setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(await screen.findByRole("button", { name: "Bills" }));
    await waitFor(() => {
      const href =
        screen.getByRole("link", { name: "Export CSV" }).getAttribute("href") ??
        "";
      const [header, ...rows] = decodeURIComponent(href)
        .replace("data:text/csv;charset=utf-8,", "")
        .split("\n");
      expect(header).toBe(
        '"When (UTC)","Supplier","Invoice","Amount","Status","Reason"',
      );
      expect(rows.some((r) => r.includes(REASON_TEXT["replayed-nonce"]))).toBe(
        true,
      );
    });
  });

  it("protects a CSV cell that starts like a formula", async () => {
    const user = setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(await screen.findByRole("button", { name: "Suppliers" }));
    await user.click(
      await screen.findByRole("button", { name: "Northwind Cloud" }),
    );
    const name = screen.getByLabelText(/^Name/);
    await user.clear(name);
    await user.type(name, "=1+1");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Update suppliers: done");
    await user.click(screen.getByRole("button", { name: "Bills" }));
    await waitFor(() => {
      const href =
        screen.getByRole("link", { name: "Export CSV" }).getAttribute("href") ??
        "";
      const csv = decodeURIComponent(href);
      expect(csv).toContain('"\'=1+1"');
      expect(csv).not.toContain(',"=1+1"');
    });
  });
});
