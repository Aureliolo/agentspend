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
const NOTICE_MS = 6_000;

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
  /** Why owner actions are off, for a button title. */
  signHint: string | undefined;
  /** True once reading the account has failed, so a page can stop saying it is reading. */
  loadFailed: boolean;
  adopt: (ref: AccountRef) => void;
  forget: () => void;
  /** Drops the saved account and goes back to the one the backend starts with. */
  reset: () => void;
  /** Agent submissions the dashboard itself made, which no chain or log holds in demo mode. */
  recordRefusal: (a: Attempt) => void;
  /** When this page opened, so earlier demo payments can be told apart from the visitor's. */
  startedAt: number;
  clearNotice: () => void;
  /** Form state that outlives a tab, in memory only. */
  kept: Map<string, unknown>;
  /** Supplier names are labels the chain does not hold, so they stay in this browser. */
  rememberNames: (
    suppliers: Pick<SupplierSetup, "supplier" | "name">[],
  ) => void;
  /** Runs an owner action, then refreshes. Resolves true on success. */
  act: (
    label: string,
    fn: (wallet: Wallet) => Promise<unknown>,
    done?: string,
  ) => Promise<boolean>;
  /** Like act, for actions on the loaded account. */
  actOn: (
    label: string,
    fn: (wallet: Wallet, account: Account) => Promise<unknown>,
    done?: string,
  ) => Promise<boolean>;
}

const SessionContext = createContext<Session | undefined>(undefined);

export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error("useSession needs a SessionProvider");
  return s;
}

const KEY_REFUSED =
  "The Blockfrost or Demeter key was refused. Check VITE_BLOCKFROST_KEY or VITE_DEMETER_API_KEY.";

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
  const storeKey = `agentspend.ref.${backend.readOnly ? "readonly" : backend.mode}`;
  const { wallet, connected } = useWallet();
  const [ref, setRef] = useState<AccountRef | undefined>(
    // Live mode keeps an account the visitor adopted. Demo mode always starts from its seed.
    () =>
      backend.mode === "live"
        ? (readRef(storeKey) ?? backend.seed)
        : (backend.seed ?? readRef(storeKey)),
  );
  const [state, setState] = useState<AccountState>();
  const [payments, setPayments] = useState<Payment[]>([]);
  const [logged, setLogged] = useState<Record<string, Attempt[]>>({});
  const [startedAt] = useState(() => backend.createdAt ?? Date.now());
  const [remote, setRemote] = useState<Attempt[]>([]);
  const [notice, setNotice] = useState<Notice>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [names, setNames] = useState(readNames);
  const [kept] = useState(() => new Map<string, unknown>());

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
          attemptsUrl
            ? fetchAttempts(attemptsUrl)
            : (account.attempts?.() ?? Promise.resolve([])),
        ]);
        if (!live) return;
        setFailed(false);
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
        const refused = backend.keyRefused ? await backend.keyRefused() : false;
        if (!live) return;
        setFailed(true);
        setNotice({
          kind: "error",
          text: refused
            ? KEY_REFUSED
            : `Could not read the ${backend.mode === "demo" ? "demo account" : "chain"}: ${message(e)}`,
        });
      }
    };
    void load();
    const id = setInterval(() => void load(), POLL_MS);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [account, attemptsUrl, tick, backend, names]);

  // A success notice has done its job after a few seconds. Errors stay until acted on.
  useEffect(() => {
    if (notice?.kind !== "ok") return;
    const id = setTimeout(() => {
      setNotice(undefined);
    }, NOTICE_MS);
    return () => {
      clearTimeout(id);
    };
  }, [notice]);

  const canSign = !backend.readOnly && (backend.mode === "demo" || connected);
  const signHint = canSign
    ? undefined
    : backend.readOnly
      ? "Read-only view: nothing is signed or submitted here"
      : "Connect the owner wallet to act";
  const loadFailed = failed || (ref !== undefined && account === undefined);

  const act = useCallback<Session["act"]>(
    async (label, fn, done) => {
      setBusy(true);
      setNotice(undefined);
      try {
        await fn(wallet);
        setNotice({ kind: "ok", text: done ?? `${label}: done` });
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

  const reset = useCallback(() => {
    localStorage.removeItem(storeKey);
    setState(undefined);
    setPayments([]);
    setFailed(false);
    setRef(backend.seed);
  }, [storeKey, backend.seed]);

  const owner = ref?.walletTokenName ?? "";
  const recordRefusal = useCallback(
    (a: Attempt) => {
      const same = (b: Attempt) =>
        b.supplier === a.supplier &&
        b.nonce === a.nonce &&
        b.amount === a.amount &&
        b.unit === a.unit &&
        b.reasons.join() === a.reasons.join();
      setLogged((l) => {
        const mine = l[owner] ?? [];
        return mine.some(same) ? l : { ...l, [owner]: [a, ...mine] };
      });
    },
    [owner],
  );

  const clearNotice = useCallback(() => {
    setNotice(undefined);
  }, []);

  const actOn = useCallback<Session["actOn"]>(
    (label, fn, done) =>
      act(
        label,
        (w) => {
          if (!account) throw new Error("No account is open");
          return fn(w, account);
        },
        done,
      ),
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

  const attempts = useMemo(
    () => [...(logged[owner] ?? []), ...remote],
    [logged, owner, remote],
  );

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
    signHint,
    loadFailed,
    adopt,
    forget,
    reset,
    recordRefusal,
    startedAt,
    clearNotice,
    kept,
    rememberNames,
    act,
    actOn,
  };
  return <SessionContext value={value}>{children}</SessionContext>;
}

/** Like useState, but the value is still there when the tab is opened again. */
export function useKept<T>(
  name: string,
  initial: () => T,
): [T, (next: T | ((prev: T) => T)) => void] {
  const { kept } = useSession();
  const [value, setValue] = useState<T>(() =>
    kept.has(name) ? (kept.get(name) as T) : initial(),
  );
  useEffect(() => {
    kept.set(name, value);
  }, [kept, name, value]);
  return [value, setValue];
}

export function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
