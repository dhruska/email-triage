import { createServer, type IncomingMessage } from 'node:http';
import { FakeOllama, type FakeOllamaMode } from './fake.js';

/*
 * The fake Ollama as a local server, for browser tests and `npm run dev:fake-gmail`. It listens on
 * this machine only and sorts made-up mail by keywords. Control routes let tests make it go
 * offline, answer badly, or answer a particular way.
 */

const port = Number(process.env.FAKE_OLLAMA_PORT ?? 4842);
const fake = new FakeOllama();

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : undefined;
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`);
  const send = (status: number, payload: unknown) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(payload));
  };
  try {
    if (url.pathname === '/health') return send(200, { ok: true });
    if (url.pathname === '/control/chats') return send(200, { chats: fake.chats });
    if (url.pathname.startsWith('/control/') && request.method === 'POST') {
      const data = ((await readBody(request)) ?? {}) as Record<string, unknown>;
      switch (url.pathname) {
        case '/control/reset':
          fake.reset();
          return send(200, {});
        case '/control/mode':
          fake.mode = String(data.mode) as FakeOllamaMode;
          return send(200, {});
        case '/control/answer':
          fake.answers.set(String(data.subject), {
            category: data.category as never,
            confidence: Number(data.confidence),
          });
          return send(200, {});
      }
      return send(404, { error: 'Unknown control route' });
    }

    const reply = fake.handle(request.method ?? 'GET', url.pathname, await readBody(request));
    // Offline: drop the connection, as when nothing is listening.
    if (!reply) return request.socket.destroy();
    send(reply.status, reply.body);
  } catch {
    send(500, { error: 'The fake Ollama couldn’t handle that request' });
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Fake Ollama, sorting made-up mail by keywords, on http://127.0.0.1:${port}`);
});
