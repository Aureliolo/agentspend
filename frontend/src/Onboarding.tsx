import type { AccountRef } from "agentspend-off-chain";
import { useState, type SubmitEvent } from "react";
import { DEMO_AGENT, DEMO_SUPPLIERS } from "./lib/fake";
import { DEMO_NETWORK, LIVE_NETWORK } from "./lib/backend";
import { parseAda } from "./lib/format";
import { parseAccountRef } from "./lib/ref";
import {
  blankRow,
  checkRows,
  SupplierEditor,
  termsFrom,
  type RowErrors,
  type SupplierRow,
} from "./SupplierEditor";
import { message, useKept, useSession } from "./session";
import { Card, Field } from "./ui";

const DAY_MS = 86_400_000;

interface Form {
  agent: string;
  ada: string;
  days: string;
  period: string;
  fee: string;
  assets: string;
  funds: string;
}

const AMOUNT_ERROR = "Enter a number in ADA, such as 2.5";

function demoRow(): SupplierRow {
  const [first] = DEMO_SUPPLIERS;
  return {
    ...blankRow(),
    supplier: first?.publicKey ?? "",
    name: first?.name ?? "",
    max: "300",
    cosign: "200",
    period: "1000",
  };
}

export function Onboarding() {
  const { backend, adopt, canSign, act, busy, rememberNames, clearNotice } =
    useSession();
  const demo = backend.mode === "demo";
  const [problems, setProblems] = useState<string[]>([]);
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [rowErrors, setRowErrors] = useState<RowErrors[]>([]);
  const [pasted, setPasted] = useKept("onboarding.pasted", () => "");
  const [rows, setRows] = useKept<SupplierRow[]>("onboarding.rows", () =>
    demo ? [demoRow()] : [],
  );
  const [f, setF] = useKept<Form>("onboarding.form", () => ({
    agent: demo ? DEMO_AGENT : "",
    ada: "1.2",
    days: "1",
    period: "1000",
    fee: "2",
    assets: "",
    funds: demo ? "1000" : "0",
  }));
  const set = (k: keyof Form) => (e: { target: { value: string } }) => {
    setF({ ...f, [k]: e.target.value });
  };

  const open = async (e: SubmitEvent) => {
    e.preventDefault();
    const suppliers = termsFrom(rows);
    const checkedRows = checkRows(rows);
    const [perOutput, period, fee, funds] = [
      f.ada,
      f.period,
      f.fee,
      f.funds,
    ].map(parseAda);
    const days = Number(f.days);
    const found: Partial<Record<keyof Form, string>> = {};
    if (!/^[0-9a-f]{56}$/.test(f.agent))
      found.agent = "The agent key hash must be 56 hex characters";
    if (perOutput === undefined) found.ada = AMOUNT_ERROR;
    if (period === undefined) found.period = AMOUNT_ERROR;
    if (fee === undefined) found.fee = AMOUNT_ERROR;
    if (funds === undefined) found.funds = AMOUNT_ERROR;
    if (!Number.isFinite(days) || days <= 0)
      found.days = "Enter a number of days above zero";
    const all = [
      ...Object.values(found),
      ...(rows.length === 0 ? ["Add at least one supplier"] : []),
      ...checkedRows.flatMap((r, n) =>
        Object.values(r).map((m) => `Supplier ${(n + 1).toString()}: ${m}`),
      ),
    ];
    setErrors(found);
    setRowErrors(checkedRows);
    setProblems(all);
    if (
      all.length > 0 ||
      typeof suppliers === "string" ||
      perOutput === undefined ||
      period === undefined ||
      fee === undefined ||
      funds === undefined
    )
      return;
    await act("Open account", async (owner) => {
      const { ref } = await backend.open(
        {
          agentKeyHash: f.agent,
          suppliers,
          adaPerOutput: perOutput,
          periodMs: Math.round(days * DAY_MS),
          periodMaxLovelace: period,
          feeCap: fee,
          allowedAssets: f.assets
            .split(",")
            .map((a) => a.trim())
            .filter((a) => a !== "" && a !== "lovelace"),
          initialFunds:
            funds > 0n ? [{ unit: "lovelace", quantity: funds }] : [],
        },
        owner,
      );
      rememberNames(suppliers);
      adopt(ref);
    });
  };

  const load = () => {
    let ref: AccountRef;
    try {
      ref = parseAccountRef(pasted);
    } catch (e) {
      setProblems([`That is not an account file: ${message(e)}`]);
      return;
    }
    if (backend.mode === "live" && ref.network === DEMO_NETWORK) {
      setProblems(["This is a demo account file, it only works in demo mode."]);
      return;
    }
    if (backend.mode === "live" && ref.network !== LIVE_NETWORK) {
      setProblems([
        `This dashboard is on ${LIVE_NETWORK}, but the account is on ${ref.network}.`,
      ]);
      return;
    }
    adopt(ref);
    setProblems([]);
  };

  return (
    <div className="stack">
      {backend.seed ? (
        <p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              clearNotice();
              if (backend.seed) adopt(backend.seed);
            }}
          >
            Go back to the demo account
          </button>
        </p>
      ) : null}
      <Card title="Open an account">
        <p className="muted">
          The account holds the funds. Your agent can spend from it only as the
          rules below allow.{" "}
          {backend.mode === "demo"
            ? "In demo mode the rules are only simulated."
            : "The chain checks every rule. Opening takes several transactions, and your wallet asks you to sign each one."}
        </p>
        <form className="form" onSubmit={(e) => void open(e)}>
          <Field
            label="Agent key hash"
            hint={
              demo
                ? "A made-up key for the demo agent. Keep it or paste your own."
                : "The payment key hash of the key your agent signs with."
            }
            error={errors.agent}
          >
            <input
              className="mono"
              value={f.agent}
              spellCheck={false}
              onChange={set("agent")}
            />
          </Field>
          <h3>Approved suppliers</h3>
          <SupplierEditor rows={rows} errors={rowErrors} onChange={setRows} />
          <h3>Limits</h3>
          <div className="grid">
            <Field label="Spending cap per period (ADA)" error={errors.period}>
              <input
                inputMode="decimal"
                value={f.period}
                onChange={set("period")}
              />
            </Field>
            <Field label="Period length (days)" error={errors.days}>
              <input
                inputMode="decimal"
                value={f.days}
                onChange={set("days")}
              />
            </Field>
            <Field label="Fee cap (ADA)" error={errors.fee}>
              <input inputMode="decimal" value={f.fee} onChange={set("fee")} />
            </Field>
            <Field label="ADA sent with a token payment" error={errors.ada}>
              <input inputMode="decimal" value={f.ada} onChange={set("ada")} />
            </Field>
            <Field
              label="Other allowed assets"
              hint="Comma separated, each as policy id plus asset name hex. ADA needs no entry."
            >
              <input value={f.assets} onChange={set("assets")} />
            </Field>
            <Field label="Fund it now (ADA)" error={errors.funds}>
              <input
                inputMode="decimal"
                value={f.funds}
                onChange={set("funds")}
              />
            </Field>
          </div>
          {problems.length > 0 ? (
            <div role="alert" className="error">
              <ul>
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <button
            className="btn primary"
            type="submit"
            disabled={busy || !canSign}
          >
            {canSign ? "Open account" : "Connect a wallet to open an account"}
          </button>
        </form>
      </Card>
      <Card title="Use an account you already have">
        <Field
          label="Account file (JSON)"
          hint="The file you downloaded when the account was opened."
        >
          <textarea
            className="mono"
            rows={4}
            value={pasted}
            onChange={(e) => {
              setPasted(e.target.value);
            }}
          />
        </Field>
        <button
          className="btn"
          type="button"
          onClick={load}
          disabled={pasted.trim() === ""}
        >
          Load account
        </button>
      </Card>
    </div>
  );
}
