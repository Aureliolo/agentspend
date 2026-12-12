/** A setting the user must fix. `fix` says which ways forward are true for this error. */
export class ConfigError extends Error {
  constructor(
    message: string,
    readonly fix: { env: boolean; sim: boolean },
  ) {
    super(message);
  }
}

export const SIM_BASE = "Simulated chain: the ledger lives in memory and no chain is contacted. The scripts are the real compiled validators. ";
