/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * `mock` (default) runs the app against `src/data/mock/client.ts`; `http`
   * runs it against `/api/v1`. This is the ONLY switch between them — see
   * src/data/client.ts.
   */
  readonly VITE_API_MODE?: "mock" | "http";
  readonly VITE_API_BASE?: string;
  readonly VITE_API_ORIGIN?: string;
  /** 0..1 — makes the mock client fail sometimes, to develop error states. */
  readonly VITE_MOCK_FAIL_RATE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** Injected by vite.config.ts at build time — see the note there. */ //
declare const __APP_VERSION__: string;
declare const __APP_COMMIT__: string;
