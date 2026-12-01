import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { UserError } from '../cli.js';

const FIVE_MINUTES_MS = 5 * 60 * 1000;

function page(title: string, text: string) {
  return (
    '<!doctype html><meta charset="utf-8"><title>Email Triage</title>' +
    '<body style="font-family: system-ui; max-width: 32rem; margin: 4rem auto; padding: 0 1rem">' +
    `<h1 style="font-size: 1.25rem">${title}</h1><p>${text}</p></body>`
  );
}

/**
 * Listens on this Mac only, on a free port, for the one redirect back from Google's sign-in page.
 * `code` resolves with the authorization code, after checking `state` matches this sign-in.
 */
export async function listenForRedirect(expectedState: string, timeoutMs = FIVE_MINUTES_MS) {
  let resolveCode!: (code: string) => void;
  let rejectCode!: (error: Error) => void;
  const code = new Promise<string>((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });
  // The caller may not be awaiting yet; the rejection still reaches it when it does.
  code.catch(() => {});

  let settled = false;
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (settled || url.pathname !== '/') {
      response.writeHead(404).end();
      return;
    }
    settled = true;
    const send = (status: number, title: string, text: string) => {
      response.writeHead(status, {
        'content-type': 'text/html; charset=utf-8',
        connection: 'close',
      });
      response.end(page(title, text));
    };

    const error = url.searchParams.get('error');
    const state = url.searchParams.get('state');
    const authCode = url.searchParams.get('code');
    if (error) {
      send(400, 'Sign-in didn’t finish', 'You can close this tab and try again from the terminal.');
      rejectCode(
        new UserError(
          error === 'access_denied'
            ? 'Sign-in was cancelled in the browser, so nothing was saved. If Google said access ' +
                'was blocked, add this Gmail address as a test user; see docs/google-cloud-setup.md.'
            : `Google’s sign-in returned an error (${error}), so nothing was saved.`,
        ),
      );
    } else if (state !== expectedState || !authCode) {
      send(400, 'Sign-in didn’t match', 'You can close this tab and try again from the terminal.');
      rejectCode(
        new UserError(
          'The response from Google didn’t match this sign-in, so nothing was saved. Run ' +
            'npm run gmail:sign-in again.',
        ),
      );
    } else {
      send(200, 'Signed in', 'You can close this tab and go back to the terminal.');
      resolveCode(authCode);
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;

  const timer = setTimeout(() => {
    settled = true;
    rejectCode(
      new UserError(
        'Sign-in timed out after waiting for the browser. Run npm run gmail:sign-in again.',
      ),
    );
  }, timeoutMs);

  const close = () => {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
  };
  void code.then(close, close);

  return { redirectUri: `http://127.0.0.1:${port}`, code, close };
}
