import { createServer, type IncomingMessage } from 'node:http';
import { FakeMailbox, type FakeMessageInput } from './mailbox.js';
import { sampleNewMessage, seedMailbox } from './seed.js';

/*
 * The fake Gmail as a local server, for browser tests and `npm run dev:fake-gmail`. It listens on
 * this machine only and holds made-up mail in memory. Control routes let tests and the developer
 * deliver mail, archive from "Gmail's side", or make Gmail forget history.
 */

const port = Number(process.env.FAKE_GMAIL_PORT ?? 4741);
let mailbox = createMailbox();
let delivered = 0;
/** One-click unsubscribe links the app sent, newest last. */
let oneClicks: string[] = [];
/** Push notifications the app sent, standing in for Apple's push service. Encrypted, so only sizes. */
let pushes: Array<{ path: string; bytes: number; signed: boolean; encrypted: boolean }> = [];

function createMailbox() {
  const box = new FakeMailbox();
  if (process.env.FAKE_GMAIL_EMPTY !== 'true') seedMailbox(box);
  return box;
}

async function body(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`);
  const send = (status: number, payload?: unknown) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(payload === undefined ? '' : JSON.stringify(payload));
  };
  try {
    if (url.pathname === '/health') return send(200, { ok: true });

    if (url.pathname.startsWith('/control/') && request.method === 'POST') {
      const input = (await body(request)).toString('utf8');
      const data = input ? (JSON.parse(input) as Record<string, unknown>) : {};
      switch (url.pathname) {
        case '/control/reset':
          mailbox = createMailbox();
          delivered = 0;
          oneClicks = [];
          pushes = [];
          return send(200, { size: mailbox.size });
        case '/control/deliver': {
          delivered += 1;
          const message =
            (data.message as FakeMessageInput) ?? sampleNewMessage(new Date(), delivered);
          return send(200, { id: mailbox.deliver(message) });
        }
        case '/control/labels':
          mailbox.changeLabels(
            String(data.id),
            (data.add as string[]) ?? [],
            (data.remove as string[]) ?? [],
          );
          return send(200, { labels: mailbox.labels(String(data.id)) });
        case '/control/expire-history':
          mailbox.expireHistory();
          return send(200, {});
        case '/control/one-click':
          // Stands in for a sender's one-click unsubscribe page, recording the request.
          oneClicks.push(String(data.link));
          return send(200, {});
        case '/control/fail-next':
          mailbox.failNext(Number(data.status), String(data.reason), data.retryAfter as number);
          return send(200, {});
      }
      return send(404, { message: 'Unknown control route' });
    }

    if (url.pathname === '/control/labels' && request.method === 'GET') {
      return send(200, { labels: mailbox.labels(String(url.searchParams.get('id'))) });
    }
    // A stand-in for a push service: it records each notification and accepts it, as Apple does.
    if (url.pathname.startsWith('/push/') && request.method === 'POST') {
      const raw = await body(request);
      if (url.pathname === '/push/gone') return send(410, {});
      pushes.push({
        path: url.pathname,
        bytes: raw.length,
        signed: String(request.headers.authorization ?? '').startsWith('vapid '),
        encrypted: request.headers['content-encoding'] === 'aes128gcm',
      });
      return send(201, {});
    }
    if (url.pathname === '/control/pushes' && request.method === 'GET') {
      return send(200, { pushes });
    }
    if (url.pathname === '/control/one-clicks' && request.method === 'GET') {
      return send(200, { links: oneClicks });
    }
    if (url.pathname === '/control/requests' && request.method === 'GET') {
      return send(200, { requests: mailbox.requests });
    }

    const raw = await body(request);
    const answer = await mailbox.handle(
      new Request(url, {
        method: request.method,
        headers: request.headers as Record<string, string>,
        ...(raw.length > 0 && { body: new Uint8Array(raw) }),
      }),
    );
    response.writeHead(answer.status, Object.fromEntries(answer.headers));
    response.end(Buffer.from(await answer.arrayBuffer()));
  } catch (error) {
    send(500, { message: error instanceof Error ? error.message : String(error) });
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Fake Gmail with ${mailbox.size} made-up messages at http://127.0.0.1:${port}`);
});
