/**
 * The API and the web app are being built in parallel with this suite. Until they
 * exist, the end-to-end journeys below cannot run.
 *
 * They are written as tests that FAIL, not tests that skip. A skipped test is
 * indistinguishable from a passing one on a dashboard, and a suite that is green
 * before the feature exists teaches everybody to trust green for the wrong reason.
 * These fail with a message that names exactly what is missing, so the failure is a
 * to-do list rather than noise.
 *
 * Deleting a `notImplemented(...)` call is the intended way to make a step real.
 */
export class NotImplementedYet extends Error {
  constructor(step: string, needs: string) {
    super(
      `NOT IMPLEMENTED YET — ${step}\n` +
        `  needs: ${needs}\n` +
        `  This journey is a skeleton. Replace this call with the real interaction ` +
        `once the piece above exists.`,
    );
    this.name = 'NotImplementedYet';
  }
}

/** Fails the current step, loudly, naming what has to exist first. */
export function notImplemented(step: string, needs: string): never {
  throw new NotImplementedYet(step, needs);
}

/**
 * Reads a URL from the environment, failing with a useful message rather than
 * silently testing against `undefined`.
 */
export function requiredUrl(name: string, fallback: string): string {
  const value = process.env[name] ?? fallback;
  if (!/^https?:\/\//.test(value)) {
    throw new Error(`${name} must be an http(s) URL; got "${value}"`);
  }
  return value;
}
