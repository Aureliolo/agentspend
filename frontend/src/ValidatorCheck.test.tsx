import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ValidatorCheck } from "./ValidatorCheck";
import type { BillResult } from "./lib/check-validators";

describe("the validator panel", () => {
  it("says the validators are not built before any press when no blueprint was built", () => {
    render(<ValidatorCheck bundled={false} />);
    expect(screen.getByText(/not built.*just build/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("names no script when the evaluator gave no hash", async () => {
    const run = vi.fn((_p: unknown, row: (r: BillResult) => void) => {
      row({
        title: "Pay",
        outcome: "refused",
        script: "",
        reasons: [],
        ms: 100,
      });
      return Promise.resolve([]);
    });
    render(<ValidatorCheck bundled run={run} />);
    await userEvent.setup().click(screen.getByRole("button"));
    expect(
      await screen.findByText(/^Refused by a validator, in/),
    ).toBeInTheDocument();
  });

  it("says the validators are not built when the run finds no blueprint", async () => {
    const run = vi.fn(() => Promise.resolve(undefined));
    render(<ValidatorCheck bundled run={run} />);
    await userEvent.setup().click(screen.getByRole("button"));
    expect(
      await screen.findByText(/not built.*just build/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows progress and each verdict with the failing script and the time", async () => {
    const rows: BillResult[] = [
      {
        title: "Pay twice",
        outcome: "refused",
        script: "mandate",
        reasons: [],
        ms: 1500,
      },
      {
        title: "Pay once",
        outcome: "accepted",
        script: "",
        reasons: [],
        ms: 900,
      },
    ];
    const run = vi.fn(
      (progress: (m: string) => void, row: (r: BillResult) => void) => {
        progress("Opening the account…");
        rows.forEach(row);
        return Promise.resolve(rows);
      },
    );
    render(<ValidatorCheck bundled run={run} />);
    await userEvent.setup().click(screen.getByRole("button"));
    expect(
      await screen.findByText(/Refused by the mandate validator, in 1.5 s/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Built and accepted, in 0.9 s/),
    ).toBeInTheDocument();
  });
});
