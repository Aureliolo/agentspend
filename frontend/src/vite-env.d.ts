/// <reference types="vite/client" />

declare const __BLUEPRINT_BUILT__: boolean;

interface ImportMetaEnv {
  readonly VITE_BLOCKFROST_KEY?: string;
  readonly VITE_DEMETER_API_KEY?: string;
  readonly VITE_ATTEMPTS_URL?: string;
}
