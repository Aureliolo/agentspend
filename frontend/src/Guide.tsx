export function Guide({ go }: { go: (to: "invoice") => void }) {
  return (
    <section className="card guide" aria-label="How to try AgentSpend">
      <p className="lead">
        AgentSpend is a spending account for an AI agent. The agent can pay only
        invoices that approved suppliers signed, within the limits, and never
        while the account is frozen.
      </p>
      <ol>
        <li>
          <button
            type="button"
            className="link"
            onClick={() => {
              go("invoice");
            }}
          >
            Sign an invoice as a supplier
          </button>
          , using one of the demo suppliers.
        </li>
        <li>
          <button
            type="button"
            className="link"
            onClick={() => {
              go("invoice");
            }}
          >
            Pay it as the agent
          </button>
          , in the agent card below the signed invoice.
        </li>
        <li>
          <a href="#account-status">Freeze the account</a> and pay again, or try
          an attack: sign an amount above the supplier's limit, or use a key
          that is not approved.
        </li>
      </ol>
    </section>
  );
}
