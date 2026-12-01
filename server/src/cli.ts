import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * A problem the person can fix. Its message is shown as is, without a stack. The optional code,
 * such as SIGN_IN_EXPIRED, lets the app show the right help.
 */
export class UserError extends Error {
  override name = 'UserError';
  constructor(
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

const secrets = new Set<string>();

/**
 * Registers a value, such as a token, that must never appear in anything the command prints.
 * Real secrets are long; short values are ignored so ordinary words are never blanked out.
 */
export function keepSecret(value: string | null | undefined) {
  if (value && value.length >= 8) secrets.add(value);
}

/** Replaces every registered secret in the text. */
export function redact(text: string): string {
  let result = text;
  for (const secret of secrets) result = result.split(secret).join('[redacted]');
  return result;
}

/** True when the module at this URL is the script Node was asked to run. */
export function isMain(moduleUrl: string): boolean {
  const script = process.argv[1];
  if (!script) return false;
  try {
    return realpathSync(script) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
}

/** Runs a command, printing a problem's message (with secrets removed) and exiting 1 if it fails. */
export function runCli(main: () => Promise<void>) {
  main().then(
    () => process.exit(0),
    (error: unknown) => {
      if (error instanceof UserError) {
        console.error(redact(error.message));
      } else {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Something went wrong: ${redact(message)}`);
      }
      process.exit(1);
    },
  );
}
