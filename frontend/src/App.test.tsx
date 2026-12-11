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
});

describe("owner dashboard in demo mode", () => {
  it("shows the account and freezes it from the big button", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    expect(await screen.findByText("5,000 ADA")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Freeze account" }));
    expect(await screen.findByText("Frozen")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Unfreeze account" }),
    ).toBeInTheDocument();
  });

  it("opens a new account from the form", async () => {
    const user = userEvent.setup();
    const backend = createFakeBackend({ seed: false });
    render(<App backend={backend} />);

    await user.type(screen.getByLabelText(/^Agent key hash/), "a".repeat(56));
    await user.click(screen.getByRole("button", { name: "Add a supplier" }));
    await user.type(
      screen.getByLabelText("Public key (Ed25519, hex)"),
      "b".repeat(64),
    );
    await user.type(screen.getByLabelText("Max per invoice (ADA)"), "250");
    await user.type(screen.getByLabelText(/^Owner co-signs above/), "100");
    await user.type(screen.getByLabelText("Max per period (ADA)"), "500");
    await user.type(screen.getByLabelText("Fund it now (ADA)"), "100");
    await user.click(screen.getByRole("button", { name: "Open account" }));

    expect(await screen.findByText("Active")).toBeInTheDocument();
    expect(screen.getByText("100 ADA")).toBeInTheDocument();
  });

  it("explains a bad form instead of opening", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend({ seed: false })} />);
    await user.click(screen.getByRole("button", { name: "Open account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("56 hex");
  });
});

describe("supplier tool and the activity feed", () => {
  async function signDemoInvoice(
    user: ReturnType<typeof userEvent.setup>,
    amount: string,
  ) {
    await user.click(screen.getByRole("button", { name: "Supplier tool" }));
    await user.click(
      screen.getByRole("button", { name: "Use demo supplier Northwind Cloud" }),
    );
    await user.type(screen.getByLabelText(/^Amount/), amount);
    await user.type(screen.getByLabelText(/^What it is for/), "Hosting");
    await user.click(screen.getByRole("button", { name: "Sign invoice" }));
  }

  it("signs an invoice and lets the agent pay it, then lists the payment", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await screen.findByText("Active");
    await signDemoInvoice(user, "50");
    const json = JSON.parse(
      (await screen.findByLabelText<HTMLTextAreaElement>("Signed invoice JSON"))
        .value,
    ) as {
      invoice: { amount: string; nonce: string };
      signature: string;
    };
    expect(json.invoice.amount).toBe("50000000");
    expect(json.signature).toMatch(/^[0-9a-f]{128}$/);

    await user.click(
      screen.getByRole("button", { name: "Submit as the agent" }),
    );
    await user.click(screen.getByRole("button", { name: "Payments" }));
    const row = (await screen.findAllByRole("row")).find((r) =>
      within(r).queryByText("#3"),
    );
    if (!row) throw new Error("payment row missing");
    expect(within(row).queryByRole("link")).not.toBeInTheDocument();
    expect(within(row).getByText(/demo, no receipt/)).toBeInTheDocument();
  });

  it("shows why an invoice is refused while frozen, in the activity feed", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(
      await screen.findByRole("button", { name: "Freeze account" }),
    );
    await screen.findByText("Frozen");
    await signDemoInvoice(user, "50");
    await user.click(
      await screen.findByRole("button", { name: "Check against the account" }),
    );

    await user.click(screen.getByRole("button", { name: "Agent activity" }));
    const refused = (await screen.findByText("Refused")).closest("li");
    expect(refused).toHaveTextContent("Account is frozen");
  });

  it("says why submitting a refused invoice failed and lists the refusal once", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(
      await screen.findByRole("button", { name: "Freeze account" }),
    );
    await screen.findByText("Frozen");
    await signDemoInvoice(user, "50");
    await user.click(
      await screen.findByRole("button", { name: "Check against the account" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Submit as the agent" }),
    );
    expect(await screen.findAllByText(/Account is frozen/)).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Agent activity" }));
    expect(await screen.findAllByText("Refused")).toHaveLength(1);
  });

  it("explains and lists a refusal when the owner also signs", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(
      await screen.findByRole("button", { name: "Freeze account" }),
    );
    await screen.findByText("Frozen");
    await signDemoInvoice(user, "50");
    await user.click(screen.getByLabelText(/Also sign as the owner/));
    await user.click(
      await screen.findByRole("button", { name: "Submit as the agent" }),
    );
    expect(await screen.findAllByText(/Account is frozen/)).not.toHaveLength(0);
    expect(screen.queryByText(/refuses this payment: frozen/)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Agent activity" }));
    const refused = (await screen.findByText("Refused")).closest("li");
    expect(refused).toHaveTextContent("Account is frozen");
  });
});
