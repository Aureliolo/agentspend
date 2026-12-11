/** A setting the user must fix. `fix` says which ways forward are true for this error. */
export class ConfigError extends Error {
  constructor(
    message: string,
    readonly fix: { env: boolean; sim: boolean },
  ) {
    super(message);
  }
}
