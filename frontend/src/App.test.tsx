import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./test-app";
import { createFakeBackend } from "./lib/fake";
import { REASON_TEXT } from "./lib/format";

vi.mock("@meshsdk/react", () => ({
  useWallet: () => ({ wallet: {}, connected: false }),
  CardanoWallet: () => null,
  MeshProvider: ({ children }: { children: unknown }) => children,
}));

/** Refused rows the visitor caused, apart from the demo's starting history. */
const visitorRefusals = () =>
  screen
    .queryAllByText("Refused")
    .map((e) => e.closest("tr"))
    .filter((li) => li && !li.classList.contains("seeded"));

/** The outcome box of the invoice tool, apart from the register's own rows. */
const outcome = () =>
  waitFor(() => {
    const el = [...document.querySelectorAll<HTMLElement>(".verdict")].at(-1);
    if (!el) throw new Error("no outcome yet");
    return within(el);
  });

beforeEach(() => {
  localStorage.clear();
});

describe("owner dashboard in demo mode", () => {
  it("shows the account and freezes it from the big button", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    expect(await screen.findByText("5,000 ADA")).toBeInTheDocument();
    expect(screen.getAllByText("Active")).not.toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Freeze account" }));
    expect(await screen.findAllByText("Frozen")).not.toHaveLength(0);
    expect(
      screen.getByRole("button", { name: "Unfreeze account" }),
    ).toBeInTheDocument();
  });

  it("links no activity row to the explorer, since demo hashes are random", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await screen.findAllByText("Active");
    await user.click(screen.getByRole("button", { name: "Bills" }));
    expect(screen.queryAllByText("Paid").length).toBeGreaterThan(0);
    expect(
      screen.queryAllByRole("link", { name: /opens the explorer/ }),
    ).toHaveLength(0);
  });

  it("opens a demo account from the filled-in defaults", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend({ seed: false })} />);
    await user.click(
      await screen.findByRole("button", { name: "Open account" }),
    );
    expect(await screen.findAllByText("Active")).not.toHaveLength(0);
    expect(screen.getByText("1,000 ADA")).toBeInTheDocument();
  });

  it("marks every invalid field at once", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend({ seed: false })} />);
    await user.clear(await screen.findByLabelText(/^Agent key hash/));
    await user.clear(screen.getByLabelText(/^Spending cap per period/));
    await user.clear(screen.getByLabelText("Max per invoice (ADA)"));
    await user.click(screen.getByRole("button", { name: "Open account" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("56 hex");
    expect(alert).toHaveTextContent(
      "Supplier 1: Enter a number in ADA, such as 2.5",
    );
    expect(screen.getAllByText(/Enter a number in ADA/)).toHaveLength(4);
  });

  it("keeps error text out of the field name and marks the field invalid", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend({ seed: false })} />);
    await user.clear(await screen.findByLabelText("Agent key hash"));
    await user.click(screen.getByRole("button", { name: "Open account" }));
    const agent = await screen.findByLabelText("Agent key hash");
    expect(agent).toHaveAttribute("aria-invalid", "true");
    expect(agent).toHaveAccessibleDescription(/56 hex/);
  });

  it("keeps the form when you visit another tab", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(await screen.findByRole("button", { name: "Settings" }));
    await user.click(screen.getByRole("button", { name: "Switch account" }));
    const agent = screen.getByLabelText(/^Agent key hash/);
    await user.clear(agent);
    await user.type(agent, "abc");
    await user.click(screen.getByRole("button", { name: "Bills" }));
    await user.click(screen.getByRole("button", { name: "Overview" }));
    expect(screen.getByLabelText(/^Agent key hash/)).toHaveValue("abc");
  });

  it("leaves the demo account one click away after switching", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(await screen.findByRole("button", { name: "Settings" }));
    await user.click(screen.getByRole("button", { name: "Switch account" }));
    await user.click(
      screen.getByRole("button", { name: "Go back to the demo account" }),
    );
    await user.click(screen.getByRole("button", { name: "Overview" }));
    expect(await screen.findByText("5,000 ADA")).toBeInTheDocument();
  });
});

describe("first screen and notices", () => {
  it("shows the account at a glance and links to the bills", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    expect(
      await screen.findByText(/agent can pay approved suppliers/i),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Overview",
    );
    await user.click(screen.getByRole("button", { name: "View all" }));
    expect(
      screen.getByRole("heading", { level: 1, name: "Bills" }),
    ).toBeInTheDocument();
  });

  it("clears a notice when the tab changes", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(
      await screen.findByRole("button", { name: "Freeze account" }),
    );
    expect(await screen.findByText("Account frozen")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Bills" }));
    expect(screen.queryByText("Account frozen")).not.toBeInTheDocument();
  });

  it("gives a reason for funding input that is not a number", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(await screen.findByRole("button", { name: "Settings" }));
    await user.type(await screen.findByLabelText(/^Amount \(ADA\)/), "abc");
    expect(screen.getByText(/Enter a number in ADA/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fund account" })).toBeDisabled();
  });

  it("names the reference scripts in plain words", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(await screen.findByRole("button", { name: "Settings" }));
    expect(await screen.findByText("Period spending cap")).toBeInTheDocument();
    expect(screen.queryByText("periodLimit")).not.toBeInTheDocument();
  });

  it("stops a supplier in the drawer and saves it", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(await screen.findByRole("button", { name: "Suppliers" }));
    await user.click(
      await screen.findByRole("button", { name: "Northwind Cloud" }),
    );
    const drawer = screen.getByRole("dialog", { name: "Edit supplier" });
    const save = within(drawer).getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await user.click(
      within(drawer).getByRole("button", { name: "Set limits to zero" }),
    );
    expect(
      within(drawer).getByText(/Stopped: every limit is zero/),
    ).toBeInTheDocument();
    await user.click(save);
    expect(
      await screen.findByText("Update suppliers: done"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: "Edit supplier" }),
    ).not.toBeInTheDocument();
  });

  it("adds a supplier from the top bar and cancels without saving", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(await screen.findByRole("button", { name: "Suppliers" }));
    await user.click(
      await screen.findByRole("button", { name: "Add supplier" }),
    );
    expect(
      screen.getByRole("dialog", { name: "New supplier" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      screen.queryByRole("dialog", { name: "New supplier" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Update suppliers/)).not.toBeInTheDocument();
  });
});

describe("supplier tool and the activity feed", () => {
  async function signDemoInvoice(
    user: ReturnType<typeof userEvent.setup>,
    amount: string,
  ) {
    await user.click(screen.getByRole("button", { name: "Bills" }));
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
    await screen.findAllByText("Active");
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
    await user.click(screen.getByRole("button", { name: "Bills" }));
    const row = (await screen.findAllByRole("row")).find((r) =>
      within(r).queryByText("#3"),
    );
    if (!row) throw new Error("payment row missing");
    expect(within(row).queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText(/starting history/)).toBeInTheDocument();
    expect(
      screen.queryByRole("columnheader", { name: "Receipt" }),
    ).not.toBeInTheDocument();
  });

  it("shows why an invoice is refused while frozen, in the activity feed", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(
      await screen.findByRole("button", { name: "Freeze account" }),
    );
    await screen.findAllByText("Frozen");
    await signDemoInvoice(user, "50");
    await user.click(
      await screen.findByRole("button", { name: "Submit as the agent" }),
    );

    await user.click(screen.getByRole("button", { name: "Bills" }));
    await waitFor(() => {
      expect(visitorRefusals()).toHaveLength(1);
    });
    const refused = visitorRefusals()[0];
    expect(refused).toHaveTextContent("The owner has frozen the account.");
  });

  it("does not list a check as something the agent did", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(
      await screen.findByRole("button", { name: "Freeze account" }),
    );
    await screen.findAllByText("Frozen");
    await signDemoInvoice(user, "50");
    await user.click(
      await screen.findByRole("button", { name: "Check against the account" }),
    );
    await user.click(screen.getByRole("button", { name: "Bills" }));
    expect(visitorRefusals()).toHaveLength(0);
    expect(document.body.textContent).not.toMatch(/Updates every few seconds/);
  });

  it("says why submitting a refused invoice failed and lists the refusal once", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(
      await screen.findByRole("button", { name: "Freeze account" }),
    );
    await screen.findAllByText("Frozen");
    await signDemoInvoice(user, "50");
    await user.click(
      await screen.findByRole("button", { name: "Check against the account" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Submit as the agent" }),
    );
    expect(
      (await outcome()).getAllByText(/owner has frozen the account/),
    ).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Bills" }));
    await waitFor(() => {
      expect(visitorRefusals()).toHaveLength(1);
    });
  });

  it("keeps the submit button off after a refusal the owner's signature cannot change", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(
      await screen.findByRole("button", { name: "Freeze account" }),
    );
    await screen.findAllByText("Frozen");
    await signDemoInvoice(user, "50");
    const submit = screen.getByRole("button", { name: "Submit as the agent" });
    expect(submit).toHaveClass("primary");
    await user.click(submit);
    (await outcome()).getByText(/owner has frozen the account/);
    expect(submit).toBeDisabled();
    expect(submit).not.toHaveClass("primary");

    await user.click(screen.getByLabelText(/Also sign as the owner/));
    expect(submit).toBeDisabled();
  });

  it("keeps a cap refusal when the owner ticks the co-sign box", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await signDemoInvoice(user, "700");
    const submit = screen.getByRole("button", { name: "Submit as the agent" });
    await user.click(submit);
    await screen.findAllByText(/Refused/);
    await user.click(screen.getByLabelText(/Also sign as the owner/));
    expect(screen.getAllByText(/Refused/).length).toBeGreaterThan(0);
    expect(submit).toBeDisabled();
  });

  it("keeps a freeze refusal when the co-sign box is ticked beside the co-sign reason", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(
      await screen.findByRole("button", { name: "Freeze account" }),
    );
    await screen.findAllByText("Frozen");
    await signDemoInvoice(user, "150");
    const submit = screen.getByRole("button", { name: "Submit as the agent" });
    await user.click(submit);
    (await outcome()).getByText(/owner has frozen the account/);
    expect(submit).toBeDisabled();
    await user.click(screen.getByLabelText(/Also sign as the owner/));
    expect(
      screen.getAllByText(/owner has frozen the account/).length,
    ).toBeGreaterThan(0);
    expect(submit).toBeDisabled();
    expect(submit).not.toHaveClass("primary");
  });

  it("clears a co-sign refusal when the owner ticks the box", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await signDemoInvoice(user, "150");
    const submit = screen.getByRole("button", { name: "Submit as the agent" });
    await user.click(submit);
    (await outcome()).getByText("Refused");
    await user.click(screen.getByLabelText(/Also sign as the owner/));
    expect(document.querySelector(".verdict.no")).toBeNull();
    expect(submit).toBeEnabled();
    expect(submit).toHaveClass("primary");
  });

  it("does not show the co-sign reason in a check once the owner has ticked the box", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(
      await screen.findByRole("button", { name: "Freeze account" }),
    );
    await screen.findAllByText("Frozen");
    await signDemoInvoice(user, "150");
    await user.click(
      screen.getByRole("button", { name: "Check against the account" }),
    );
    await screen.findByText("Would be refused");
    expect(screen.getByText(/needs the owner to co-sign/)).toBeInTheDocument();
    await user.click(screen.getByLabelText(/Also sign as the owner/));
    expect(
      screen.getAllByText(/owner has frozen the account/).length,
    ).toBeGreaterThan(0);
    expect(
      screen.queryByText(/needs the owner to co-sign/),
    ).not.toBeInTheDocument();
  });

  it("reads a check after a payment as would-be-refused, not refused", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await signDemoInvoice(user, "50");
    await user.click(
      await screen.findByRole("button", { name: "Submit as the agent" }),
    );
    await screen.findByText(/^Paid 50 ADA/);
    await user.click(
      screen.getByRole("button", { name: "Check against the account" }),
    );
    const box = await outcome();
    expect(await box.findByText("Would be refused")).toBeInTheDocument();
    expect(box.queryByText("Refused")).not.toBeInTheDocument();
    expect(box.getByText(/already paid, or is older/)).toBeInTheDocument();
  });

  it("does not call a new invoice refused because an earlier one was", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(
      await screen.findByRole("button", { name: "Freeze account" }),
    );
    await screen.findAllByText("Frozen");
    await signDemoInvoice(user, "50");
    const submit = screen.getByRole("button", { name: "Submit as the agent" });
    await user.click(submit);
    (await outcome()).getByText(/owner has frozen the account/);
    const amount = screen.getByLabelText(/^Amount/);
    await user.clear(amount);
    await user.type(amount, "60");
    await user.click(screen.getByRole("button", { name: "Sign invoice" }));
    await user.click(
      await screen.findByRole("button", { name: "Check against the account" }),
    );
    const box = await outcome();
    expect(await box.findByText("Would be refused")).toBeInTheDocument();
    expect(box.queryByText("Refused")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Submit as the agent" }),
    ).toBeEnabled();
  });

  it("keeps the submit button off when a check follows a refused submission", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(
      await screen.findByRole("button", { name: "Freeze account" }),
    );
    await screen.findAllByText("Frozen");
    await signDemoInvoice(user, "50");
    const submit = screen.getByRole("button", { name: "Submit as the agent" });
    await user.click(submit);
    (await outcome()).getByText(/owner has frozen the account/);
    await user.click(
      screen.getByRole("button", { name: "Check against the account" }),
    );
    expect(submit).toBeDisabled();
    expect(submit).not.toHaveClass("primary");
  });

  it("explains and lists a refusal when the owner also signs", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(
      await screen.findByRole("button", { name: "Freeze account" }),
    );
    await screen.findAllByText("Frozen");
    await signDemoInvoice(user, "50");
    await user.click(screen.getByLabelText(/Also sign as the owner/));
    await user.click(
      await screen.findByRole("button", { name: "Submit as the agent" }),
    );
    expect(
      (await outcome()).getAllByText(/owner has frozen the account/),
    ).not.toHaveLength(0);
    expect(screen.queryByText(/refuses this payment: frozen/)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Bills" }));
    await waitFor(() => {
      expect(visitorRefusals()).toHaveLength(1);
    });
    const refused = visitorRefusals()[0];
    expect(refused).toHaveTextContent("The owner has frozen the account.");
  });

  it("moves the invoice number on after a payment and shows the result by the button", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await screen.findAllByText("Active");
    await signDemoInvoice(user, "50");
    await user.click(
      screen.getByRole("button", { name: "Check against the account" }),
    );
    expect(screen.getByText(/would accept/)).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Submit as the agent" }),
    );
    expect(
      await screen.findByText(/Paid 50 ADA to Northwind Cloud, invoice #3/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/would accept/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Invoice number/)).toHaveValue("4");

    await user.click(screen.getByRole("button", { name: "Overview" }));
    await user.click(screen.getByRole("button", { name: "Bills" }));
    expect(screen.getByLabelText(/^Invoice number/)).toHaveValue("4");
    expect(screen.getByLabelText(/^Amount/)).toHaveValue("50");

    await user.click(screen.getByRole("button", { name: "Sign invoice" }));
    await user.click(
      screen.getByRole("button", { name: "Submit as the agent" }),
    );
    expect(
      await screen.findByText(/Paid 50 ADA to Northwind Cloud, invoice #4/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/^Invoice number/)).toHaveValue("5");
  });

  it("always switches to the demo supplier, even after a key was generated and not saved", async () => {
    const user = userEvent.setup();
    vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<App backend={createFakeBackend()} />);
    await screen.findAllByText("Active");
    await user.click(screen.getByRole("button", { name: "Bills" }));
    await user.click(screen.getByText("Advanced: sign by hand"));
    await user.click(screen.getByRole("button", { name: "Generate a key" }));
    await user.click(screen.getByRole("button", { name: "Sign invoice" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/amount/);
    await user.click(
      screen.getByRole("button", { name: "Use demo supplier Atlas Freight" }),
    );
    expect(
      screen.getByText("Using demo supplier Atlas Freight."),
    ).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      screen.queryByText(/not on the account's approved list/),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Use demo supplier Northwind Cloud" }),
    );
    expect(
      screen.getByText(/Using demo supplier Northwind Cloud/),
    ).toBeVisible();
    expect(screen.getByLabelText(/^Invoice number/)).toHaveValue("3");
  });

  it("clears the signed invoice when signing fails, so nothing stale can be submitted", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await screen.findAllByText("Active");
    await signDemoInvoice(user, "10");
    expect(screen.getByLabelText("Signed invoice JSON")).toBeInTheDocument();
    const payee = screen.getByLabelText(/^Pay to/);
    await user.clear(payee);
    await user.type(payee, "addr_test1notanaddress");
    await user.click(screen.getByRole("button", { name: "Sign invoice" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Pay to is not a valid address",
    );
    expect(screen.queryByLabelText("Signed invoice JSON")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Submit as the agent" }),
    ).toBeNull();
  });

  it("clears the signed invoice when any field is edited afterwards", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await screen.findAllByText("Active");
    await signDemoInvoice(user, "10");
    expect(screen.getByLabelText("Signed invoice JSON")).toBeInTheDocument();
    const amount = screen.getByLabelText(/^Amount/);
    await user.clear(amount);
    await user.type(amount, "20");
    expect(screen.queryByLabelText("Signed invoice JSON")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Submit as the agent" }),
    ).toBeNull();
  });

  it("refuses a stake address before signing", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await screen.findAllByText("Active");
    await signDemoInvoice(user, "10");
    const payee = screen.getByLabelText(/^Pay to/);
    await user.clear(payee);
    await user.type(
      payee,
      "stake_test1uqfu74w3wh4gfzu8m6e7j987h4lq9r3t7ef5gaw497uu85qsqfy27",
    );
    await user.click(screen.getByRole("button", { name: "Sign invoice" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Pay to is not a valid address",
    );
    expect(screen.queryByLabelText("Signed invoice JSON")).toBeNull();
  });

  it("names the amount problem, not only a missing amount", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await screen.findAllByText("Active");
    await signDemoInvoice(user, "1e3");
    expect(screen.getByRole("alert")).toHaveTextContent(/plain number/);
    await user.clear(screen.getByLabelText(/^Amount/));
    await user.type(screen.getByLabelText(/^Amount/), "0");
    await user.click(screen.getByRole("button", { name: "Sign invoice" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/above zero/);
  });

  it("offers the same invoice again as an attack, which the account refuses", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await screen.findAllByText("Active");
    expect(
      screen.queryByRole("button", { name: /same invoice again/ }),
    ).not.toBeInTheDocument();
    await signDemoInvoice(user, "50");
    await user.click(
      screen.getByRole("button", { name: "Submit as the agent" }),
    );
    await screen.findByText(/Paid 50 ADA/);
    const again = screen.getByRole("button", {
      name: /Submit the same invoice again/,
    });
    await user.click(again);
    expect(
      await (
        await outcome()
      ).findByText(
        "This invoice number was already paid, or is older than one that was.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/The account refused this invoice/)).toBeVisible();
    await user.click(again);

    await user.click(screen.getByRole("button", { name: "Bills" }));
    await waitFor(() => {
      expect(visitorRefusals()).toHaveLength(1);
    });
  });

  it("labels the demo history as seeded and the visitor's payment as paid", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await screen.findAllByText("Active");
    await signDemoInvoice(user, "50");
    await user.click(
      screen.getByRole("button", { name: "Submit as the agent" }),
    );
    await screen.findByText(/Paid 50 ADA/);
    await user.click(screen.getByRole("button", { name: "Bills" }));
    expect(
      await screen.findAllByText(/starting history/, { selector: "p" }),
    ).toHaveLength(1);
    const items = screen
      .getAllByRole("row")
      .filter((li) => li.classList.contains("feed-item"));
    expect(items.filter((li) => li.classList.contains("seeded"))).toHaveLength(
      6,
    );
    expect(items.filter((li) => !li.classList.contains("seeded"))).toHaveLength(
      1,
    );
    expect(items.filter((li) => li.classList.contains("refused"))).toHaveLength(
      3,
    );
  });

  it("keeps an account's refusals when you leave it and come back", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(
      await screen.findByRole("button", { name: "Freeze account" }),
    );
    await screen.findAllByText("Frozen");
    await signDemoInvoice(user, "5");
    await user.click(
      await screen.findByRole("button", { name: "Submit as the agent" }),
    );
    (await outcome()).getByText(/owner has frozen the account/);
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(screen.getByRole("button", { name: "Switch account" }));
    await user.click(
      screen.getByRole("button", { name: "Go back to the demo account" }),
    );
    await screen.findAllByText("Frozen");
    await user.click(screen.getByRole("button", { name: "Bills" }));
    await waitFor(() => {
      expect(visitorRefusals()).toHaveLength(1);
    });
  });

  it("does not suggest a co-signature for an invoice above the supplier cap", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await screen.findAllByText("Active");
    await signDemoInvoice(user, "700");
    await user.click(
      screen.getByRole("button", { name: "Check against the account" }),
    );
    expect(
      await (
        await outcome()
      ).findByText(
        "The amount is above what the owner allows this supplier per invoice.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/the owner must sign/)).not.toBeInTheDocument();
  });

  it("does not carry an invoice, a paid message or a refusal to another account", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(
      await screen.findByRole("button", { name: "Freeze account" }),
    );
    await screen.findAllByText("Frozen");
    await signDemoInvoice(user, "5");
    await user.click(
      await screen.findByRole("button", { name: "Submit as the agent" }),
    );
    (await outcome()).getByText(/owner has frozen the account/);

    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(screen.getByRole("button", { name: "Switch account" }));
    await user.click(
      await screen.findByRole("button", { name: /^Open account/ }),
    );
    await screen.findAllByText("Active");

    await user.click(screen.getByRole("button", { name: "Bills" }));
    expect(screen.queryByLabelText("Signed invoice JSON")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Submit as the agent" }),
    ).toBeNull();
    await user.click(screen.getByRole("button", { name: "Bills" }));
    expect(visitorRefusals()).toHaveLength(0);
  });
});

describe("the one-press scenarios", () => {
  const press = async (label: string) => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} keyed={false} initial="demo" />);
    await user.click(await screen.findByRole("tab", { name: "Try an attack" }));
    await user.click(await screen.findByRole("button", { name: label }));
    const slot = document.querySelector<HTMLElement>(".attack-slot");
    if (!slot) throw new Error("no attack card");
    return within(slot);
  };

  it("pays a valid invoice", async () => {
    const card = await press("Valid invoice, 50 ADA");
    expect(await card.findByText(/Paid 50 ADA/)).toBeInTheDocument();
  });

  it("refuses an invoice over the cap", async () => {
    const card = await press("Over the cap, 700 ADA");
    expect(
      await card.findByText(REASON_TEXT["over-invoice-cap"]),
    ).toBeInTheDocument();
  });

  it("refuses the same invoice a second time without paying a new one first", async () => {
    const card = await press("Same invoice twice");
    expect(
      await card.findByText(REASON_TEXT["replayed-nonce"]),
    ).toBeInTheDocument();
    expect(card.queryByText(/^Paid/)).toBeNull();
  });

  it("refuses an unknown supplier", async () => {
    const card = await press("Unknown supplier");
    expect(
      await card.findByText(REASON_TEXT["unknown-supplier"]),
    ).toBeInTheDocument();
  });

  it("pays a new scenario after a refusal without calling it refused", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} keyed={false} initial="demo" />);
    await user.click(await screen.findByRole("tab", { name: "Try an attack" }));
    await user.click(
      await screen.findByRole("button", { name: "Over the cap, 700 ADA" }),
    );
    (await outcome()).getByText("Refused");
    await user.click(
      screen.getByRole("button", { name: "Valid invoice, 50 ADA" }),
    );
    await screen.findByText(/^Paid 50 ADA/);
    expect((await outcome()).queryByText("Refused")).not.toBeInTheDocument();
  });
});

describe("notices and the fund field", () => {
  it("lets a success notice go after a few seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<App backend={createFakeBackend()} />);
      await user.click(
        await screen.findByRole("button", { name: "Freeze account" }),
      );
      expect(await screen.findByText("Account frozen")).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(7_000));
      expect(screen.queryByText("Account frozen")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says the same thing for zero and a negative fund amount", async () => {
    const user = userEvent.setup();
    render(<App backend={createFakeBackend()} />);
    await user.click(await screen.findByRole("button", { name: "Settings" }));
    const field = await screen.findByLabelText(/^Amount \(ADA\)/);
    await user.type(field, "-5");
    expect(screen.getByText("Enter an amount above zero.")).toBeInTheDocument();
    await user.clear(field);
    await user.type(field, "0");
    expect(screen.getByText("Enter an amount above zero.")).toBeInTheDocument();
  });

  it("lists each supplier's caps beside the recent activity", async () => {
    render(<App backend={createFakeBackend()} />);
    const spend = await screen.findByRole("heading", {
      name: "Spend by supplier this period",
    });
    const section = spend.closest("section");
    if (!section) throw new Error("card missing");
    const table = within(section).getByRole("table");
    expect(within(table).getByText("Northwind Cloud")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Recent activity" }),
    ).toBeInTheDocument();
  });
});
