import type { AccountRef } from "agentspend-off-chain";
import { useState, type SubmitEvent } from "react";
import { DEMO_NETWORK, LIVE_NETWORK } from "./lib/backend";
import { parseAda } from "./lib/format";
import { parseAccountRef } from "./lib/ref";
import { SupplierEditor, termsFrom, type SupplierRow } from "./SupplierEditor";
import { message, useSession } from "./session";
import { Card, Field } from "./ui";

const DAY_MS = 86_400_000;

export function Onboarding() {
  const { backend, adopt, canSign, act, busy, rememberNames } = useSession();
  const [error, setError] = useState<string>();
  const [pasted, setPasted] = useState("");
  const [rows, setRows] = useState<SupplierRow[]>([]);
  const [f, setF] = useState({
    agent: "",
    ada: "1.2",
    days: "1",
    period: "1000",
    fee: "2",
    assets: "",
    funds: "0",
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    setF({ ...f, [k]: e.target.value });
  };

  const open = async (e: SubmitEvent) => {
    e.preventDefault();
    const suppliers = termsFrom(rows);
    const [perOutput, period, fee, funds] = [
      f.ada,
      f.period,
      f.fee,
      f.funds,
    ].map(parseAda);
    const days = Number(f.days);
    if (!/^[0-9a-f]{56}$/.test(f.agent)) {
      setError("The agent key hash must be 56 hex characters");
      return;
    }
    if (typeof suppliers === "string") {
      setError(suppliers);
      return;
    }
    if (suppliers.length === 0) {
      setError("Add at least one supplier");
      return;
    }
    if (
      perOutput === undefined ||
      period === undefined ||
      fee === undefined ||
      funds === undefined
    ) {
      {
        setError("Amounts must be numbers in ADA");
        return;
      }
    }
    if (!Number.isFinite(days) || days <= 0) {
      setError("The period must be a positive number of days");
      return;
    }
    setError(undefined);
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
      setError(`That is not an account file: ${message(e)}`);
      return;
    }
    if (backend.mode === "live" && ref.network === DEMO_NETWORK) {
      setError("This is a demo account file, it only works in demo mode.");
      return;
    }
    if (backend.mode === "live" && ref.network !== LIVE_NETWORK) {
      setError(
        `This dashboard is on ${LIVE_NETWORK}, but the account is on ${ref.network}.`,
      );
      return;
    }
    adopt(ref);
    setError(undefined);
  };

  return (
    <div className="stack">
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
            hint="The payment key hash of the key your agent signs with."
          >
            <input
              className="mono"
              value={f.agent}
              spellCheck={false}
              onChange={set("agent")}
            />
          </Field>
          <h3>Approved suppliers</h3>
          <SupplierEditor rows={rows} onChange={setRows} />
          <h3>Limits</h3>
          <div className="grid">
            <Field label="Spending cap per period (ADA)">
              <input
                inputMode="decimal"
                value={f.period}
                onChange={set("period")}
              />
            </Field>
            <Field label="Period length (days)">
              <input
                inputMode="decimal"
                value={f.days}
                onChange={set("days")}
              />
            </Field>
            <Field label="Fee cap (ADA)">
              <input inputMode="decimal" value={f.fee} onChange={set("fee")} />
            </Field>
            <Field label="ADA sent with a token payment">
              <input inputMode="decimal" value={f.ada} onChange={set("ada")} />
            </Field>
            <Field
              label="Other allowed assets"
              hint="Comma separated, each as policy id plus asset name hex. ADA needs no entry."
            >
              <input value={f.assets} onChange={set("assets")} />
            </Field>
            <Field label="Fund it now (ADA)">
              <input
                inputMode="decimal"
                value={f.funds}
                onChange={set("funds")}
              />
            </Field>
          </div>
          {error ? (
            <p role="alert" className="error">
              {error}
            </p>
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
