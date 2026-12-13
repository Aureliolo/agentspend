import type { CheckResult, SignedInvoice } from "agentspend-off-chain";
import { useRef, useState, useEffect, type RefObject } from "react";
import {
  formatAmount,
  invoiceUnit,
  REASON_TEXT,
  supplierLabel,
  withoutCosignHint,
} from "./lib/format";
import { message, useKept, useSession } from "./session";

// A module-level clock read, so the render-purity lint sees an event handler's time, not render's.
const stamp = (): number => Date.now();

/**
 * Checks an invoice against the account and has the agent pay it. A check only looks.
 * Submitting is what the agent does, so only that logs a refusal.
 */
export function useInvoiceFlow(paidKey: string, cosign = false) {
  const { account, state, recordRefusal, actOn } = useSession();
  const [paid, setPaid] = useKept<string | undefined>(paidKey, () => undefined);
  const [verdict, setVerdict] = useState<CheckResult>();
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string>();

  const test = async (
    inv: SignedInvoice | undefined,
    submitting: boolean,
  ): Promise<CheckResult | undefined> => {
    if (!inv || !account) return undefined;
    try {
      const checked = await account.check([inv]);
      // The owner's signature answers the co-sign rule, as in the fake account's pay.
      const result: CheckResult = {
        ...checked,
        perInvoice: checked.perInvoice.map((p) => {
          const reasons = withoutCosignHint(p.reasons, cosign);
          return { ...p, reasons, ok: reasons.length === 0 };
        }),
      };
      result.ok = result.perInvoice.every((p) => p.ok);
      setVerdict(result);
      // A check after a refused submission is still that refusal, so Submit stays off.
      setSubmitted(submitting || (submitted && !result.ok));
      const refused = result.perInvoice[0];
      if (submitting && refused && !refused.ok) {
        recordRefusal({
          id: `demo-${stamp().toString()}`,
          time: stamp(),
          supplier: inv.invoice.supplier,
          nonce: inv.invoice.nonce,
          amount: inv.invoice.amount,
          unit: invoiceUnit(inv.invoice),
          reasons: refused.reasons,
        });
      }
      return result;
    } catch (e) {
      setError(message(e));
      return undefined;
    }
  };

  const pay = async (inv: SignedInvoice | undefined) => {
    if (!inv) return;
    setPaid(undefined);
    await test(inv, true).then(async (r) => {
      if (!r?.ok) return;
      const ok = await actOn("Pay invoice", (wallet, acc) =>
        acc.pay([inv], wallet, cosign ? wallet : undefined),
      );
      if (ok) {
        setVerdict(undefined);
        setSubmitted(false);
        setPaid(
          `Paid ${formatAmount(invoiceUnit(inv.invoice), inv.invoice.amount)} to ${supplierLabel(state?.suppliers, inv.invoice.supplier)}, invoice #${inv.invoice.nonce.toString()}. See it under Bills and Agent activity.`,
        );
      }
    });
  };

  const clear = () => {
    setPaid(undefined);
    setVerdict(undefined);
    setSubmitted(false);
    setError(undefined);
  };

  return {
    paid,
    setPaid,
    verdict,
    setVerdict,
    submitted,
    setSubmitted,
    error,
    setError,
    test,
    pay,
    clear,
  };
}

/** What the last submission came to: paid, or the verdict with the rule behind each refusal. */
export function Outcome({
  paid,
  verdict,
  submitted,
  cosign = false,
  again,
}: {
  paid: string | undefined;
  verdict: CheckResult | undefined;
  submitted: boolean;
  /** The owner also signs, so the co-sign rule is no reason to list on a check. */
  cosign?: boolean;
  /** Offers to send the same invoice a second time, which the account refuses. */
  again?: (() => void) | undefined;
}) {
  const result: RefObject<HTMLDivElement | null> = useRef(null);
  useEffect(() => {
    result.current?.scrollIntoView({ block: "center" });
    result.current?.focus();
  }, [verdict, paid]);
  return (
    <>
      {paid !== undefined ? (
        <div role="status" className="verdict ok" ref={result} tabIndex={-1}>
          <p className="verdict-title">Paid</p>
          {paid}
        </div>
      ) : null}
      {paid !== undefined && again ? (
        <p>
          <button type="button" className="btn" onClick={again}>
            Submit the same invoice again (an attack)
          </button>
        </p>
      ) : null}
      {verdict ? (
        <div
          role="status"
          className={verdict.ok ? "verdict ok" : "verdict no"}
          ref={result}
          tabIndex={-1}
        >
          <p className="verdict-title">
            {verdict.ok
              ? "Accepted"
              : submitted
                ? "Refused"
                : "Would be refused"}
          </p>
          {verdict.ok ? (
            "The account would accept this invoice."
          ) : (
            <>
              <p>
                The account {submitted ? "refused" : "would refuse"} this
                invoice:
              </p>
              <ul>
                {verdict.perInvoice
                  .flatMap((p) => p.reasons)
                  .filter(
                    (r) => submitted || !cosign || r !== "needs-owner-cosign",
                  )
                  .map((r) => (
                    <li key={r}>{REASON_TEXT[r]}</li>
                  ))}
              </ul>
            </>
          )}
        </div>
      ) : null}
    </>
  );
}
