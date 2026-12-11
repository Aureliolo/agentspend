import { useWallet } from "@meshsdk/react";
import type {
  AccountRef,
  AccountState,
  Payment,
  SupplierSetup,
} from "agentspend-off-chain";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { fetchAttempts, type Attempt } from "./lib/attempts";
import type { Account, Backend, Wallet } from "./lib/backend";

const POLL_MS = 10_000;

export interface Notice {
  kind: "ok" | "error";
  text: string;
}

export interface Session {
  backend: Backend;
  ref: AccountRef | undefined;
  account: Account | undefined;
  state: AccountState | undefined;
  payments: Payment[];
  attempts: Attempt[];
  notice: Notice | undefined;
  busy: boolean;
  canSign: boolean;
  adopt: (ref: AccountRef) => void;
  forget: () => void;
  recordRefusal: (a: Attempt) => void;
  /** Supplier names are labels the chain does not hold, so they stay in this browser. */
  rememberNames: (
    suppliers: Pick<SupplierSetup, "supplier" | "name">[],
  ) => void;
  /** Runs an owner action, then refreshes. Resolves true on success. */
  act: (
    label: string,
    fn: (wallet: Wallet) => Promise<unknown>,
  ) => Promise<boolean>;
  /** Like act, for actions on the loaded account. */
  actOn: (
    label: string,
    fn: (wallet: Wallet, account: Account) => Promise<unknown>,
  ) => Promise<boolean>;
}

const SessionContext = createContext<Session | undefined>(undefined);

export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error("useSession needs a SessionProvider");
  return s;
}

const NAMES_KEY = "agentspend.names";

function readNames(): Record<string, string> {
  const raw = localStorage.getItem(NAMES_KEY);
  return raw ? (JSON.parse(raw) as Record<string, string>) : {};
}

function readRef(key: string): AccountRef | undefined {
  const raw = localStorage.getItem(key);
  return raw ? (JSON.parse(raw) as AccountRef) : undefined;
}

export function SessionProvider({
  backend,
  attemptsUrl,
  children,
}: {
  backend: Backend;
  attemptsUrl?: string | undefined;
  children: ReactNode;
}) {
  const storeKey = `agentspend.ref.${backend.mode}`;
  const { wallet, connected } = useWallet();
  const [ref, setRef] = useState<AccountRef | undefined>(
    () => backend.seed ?? readRef(storeKey),
  );
  const [state, setState] = useState<AccountState>();
  const [payments, setPayments] = useState<Payment[]>([]);
  const [logged, setLogged] = useState<Attempt[]>([]);
  const [remote, setRemote] = useState<Attempt[]>([]);
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState(false);
  const [names, setNames] = useState(readNames);

  const account = useMemo(() => {
    if (!ref) return undefined;
    try {
      return backend.load(ref);
    } catch {
      return undefined;
    }
  }, [backend, ref]);

  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!account) return;
    let live = true;
    const load = async () => {
      try {
        const [s, p, r] = await Promise.all([
          account.state(),
          account.history(),
          attemptsUrl ? fetchAttempts(attemptsUrl) : Promise.resolve([]),
        ]);
        if (!live) return;
        setState({
          ...s,
          suppliers: s.suppliers.map((t) => {
            const name = names[t.supplier] ?? t.name;
            return name === undefined ? t : { ...t, name };
          }),
        });
        setPayments(p);
        setRemote(r);
      } catch (e) {
        if (live)
          setNotice({
            kind: "error",
            text: `Could not read the ${backend.mode === "demo" ? "demo account" : "chain"}: ${message(e)}`,
          });
      }
    };
    void load();
    const id = setInterval(() => void load(), POLL_MS);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [account, attemptsUrl, tick, backend.mode, names]);

  const canSign = backend.mode === "demo" || connected;

  const act = useCallback<Session["act"]>(
    async (label, fn) => {
      setBusy(true);
      setNotice(undefined);
      try {
        await fn(wallet);
        setNotice({ kind: "ok", text: `${label}: done` });
        setTick((t) => t + 1);
        return true;
      } catch (e) {
        setNotice({ kind: "error", text: `${label} failed: ${message(e)}` });
        return false;
      } finally {
        setBusy(false);
      }
    },
    [wallet],
  );

  const adopt = useCallback(
    (next: AccountRef) => {
      localStorage.setItem(storeKey, JSON.stringify(next));
      setState(undefined);
      setPayments([]);
      setRef(next);
    },
    [storeKey],
  );

  const forget = useCallback(() => {
    localStorage.removeItem(storeKey);
    setState(undefined);
    setRef(undefined);
  }, [storeKey]);

  const recordRefusal = useCallback((a: Attempt) => {
    // Checking and then submitting the same invoice is one refusal, not two.
    const same = (b: Attempt) =>
      b.supplier === a.supplier &&
      b.nonce === a.nonce &&
      b.reasons.join() === a.reasons.join();
    setLogged((l) => [a, ...l.filter((b) => !same(b))]);
  }, []);

  const actOn = useCallback<Session["actOn"]>(
    (label, fn) =>
      act(label, (w) => {
        if (!account) throw new Error("No account is open");
        return fn(w, account);
      }),
    [act, account],
  );

  const rememberNames = useCallback<Session["rememberNames"]>((suppliers) => {
    setNames((prev) => {
      const next = { ...prev };
      for (const s of suppliers) {
        if (s.name !== undefined && s.name !== "") next[s.supplier] = s.name;
      }
      localStorage.setItem(NAMES_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const attempts = useMemo(() => [...logged, ...remote], [logged, remote]);

  const value: Session = {
    backend,
    ref,
    account,
    state,
    payments,
    attempts,
    notice,
    busy,
    canSign,
    adopt,
    forget,
    recordRefusal,
    rememberNames,
    act,
    actOn,
  };
  return <SessionContext value={value}>{children}</SessionContext>;
}

export function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
