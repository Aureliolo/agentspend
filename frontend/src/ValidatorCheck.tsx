import { useState } from "react";
import type { BillResult } from "./lib/check-validators";

type Run = (
  progress: (message: string) => void,
  row: (r: BillResult) => void,
) => Promise<BillResult[] | undefined>;

// The ledger and the compiled validators load only when the button is pressed.
const runLazily: Run = async (progress, row) =>
  (await import("./lib/check-validators")).runValidatorChecks(progress, row);

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

function verdict(r: BillResult): string {
  if (r.outcome === "accepted") return "Built and accepted";
  if (r.outcome === "refused")
    return r.script === ""
      ? "Refused by a validator"
      : `Refused by the ${r.script} validator`;
  return "The run failed, which is not a rule's verdict";
}

export function ValidatorCheck({
  run = runLazily,
  bundled = __BLUEPRINT_BUILT__,
}: {
  run?: Run;
  bundled?: boolean;
}) {
  const [built, setBuilt] = useState(bundled);
  const [rows, setRows] = useState<BillResult[]>([]);
  const [progress, setProgress] = useState("");
  const [running, setRunning] = useState(false);
  const [failed, setFailed] = useState(false);

  const start = () => {
    if (running) return;
    setRunning(true);
    setFailed(false);
    setRows([]);
    run(setProgress, (r) => {
      setRows((all) => [...all, r]);
    })
      .then((done) => {
        setBuilt(done !== undefined);
      })
      .catch(() => {
        setFailed(true);
      })
      .finally(() => {
        setRunning(false);
        setProgress("");
      });
  };

  return (
    <section className="card fill" aria-labelledby="validator-check-title">
      <header className="card-head">
        <h2 id="validator-check-title">Check it on the real validators</h2>
      </header>
      <div className="card-body">
        {built ? (
          <>
            <p className="muted">
              This runs bills like the story's on an in-browser ledger with the
              off-chain check skipped, so only the compiled validators decide.
              The freeze switch is not part of it.
            </p>
            <p>
              <button
                type="button"
                className="btn primary"
                aria-disabled={running}
                onClick={start}
              >
                {running ? "Checking…" : "Run the validators"}
              </button>
            </p>
            {progress ? <p role="status">{progress}</p> : null}
            {failed ? (
              <p role="alert" className="error">
                The check could not run.
              </p>
            ) : null}
            {rows.length > 0 ? (
              <table className="grid-table verdict-rows">
                <caption className="sr-only">Validator verdicts</caption>
                <thead>
                  <tr>
                    <th scope="col">Bill</th>
                    <th scope="col">Verdict</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.title} className={r.outcome}>
                      <td>{r.title}</td>
                      <td className="verdict-line">
                        {verdict(r)}, in {seconds(r.ms)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </>
        ) : (
          <p className="muted">
            The validators are not built in this copy. Run just build, then
            start the dashboard again.
          </p>
        )}
      </div>
    </section>
  );
}
