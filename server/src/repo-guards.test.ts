import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/*
 * Checks for rules in CLAUDE.md that code review could miss: the app never sends or deletes mail,
 * and the repo holds only made-up email addresses.
 */

const repo = fileURLToPath(new URL('../..', import.meta.url));
const serverSrc = fileURLToPath(new URL('.', import.meta.url));

/** Tracked files plus new ones not yet added, minus ignored files. */
function repoFiles(): string[] {
  return execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
    cwd: repo,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);
}

function sourceFiles(): string[] {
  const prefix = relative(repo, serverSrc);
  return repoFiles().filter(
    (file) =>
      file.startsWith(`${prefix}/`) &&
      /\.ts$/.test(file) &&
      !/\.test\.ts$/.test(file) &&
      !file.includes('/test/'),
  );
}

/** Source code without comments, so a comment warning against something doesn't count as doing it. */
function code(file: string): string {
  return readFileSync(join(repo, file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/.*$/gm, '$1');
}

describe('the app never sends or deletes mail', () => {
  const forbidden: Array<[string, RegExp]> = [
    ['sending a message', /\bmessages\s*\.\s*send\b|\/messages\/send\b/],
    ['drafts', /\.\s*drafts\b|\/drafts\b/],
    ['trashing', /\.\s*(un)?trash\s*\(|\/(un)?trash\b/],
    ['deleting messages or threads', /\b(messages|threads)\s*\.\s*delete\b|\bbatchDelete\b/],
    ['HTTP DELETE requests', /method:\s*['"]DELETE['"]/i],
  ];

  it.each(forbidden)('has no code for %s', (_name, pattern) => {
    const offenders = sourceFiles().filter((file) => pattern.test(code(file)));
    expect(offenders).toEqual([]);
  });

  it('changes labels only through src/gmail/api.ts', () => {
    const changers = sourceFiles().filter((file) =>
      /\b(batchModify|messages\s*\.\s*modify)\s*\(/.test(code(file)),
    );
    expect(changers).toEqual(['server/src/gmail/api.ts']);
  });

  it('reaches the Gmail API only through src/gmail/api.ts', () => {
    const importers = sourceFiles().filter((file) =>
      // Type-only imports can't make calls, so they're allowed anywhere.
      /^import\s+(?!type\b)[^;]*?from\s+['"](@googleapis\/gmail|googleapis)['"]/m.test(code(file)),
    );
    expect(importers).toEqual(['server/src/gmail/api.ts']);
  });
});

describe('email text goes only to the local model, and only from the worker', () => {
  const importsOf = (file: string) =>
    [...code(file).matchAll(/^import\s+(?!type\b)[^;]*?from\s+['"]([^'"]+)['"]/gm)].map(
      (m) => m[1]!,
    );

  it('reaches Ollama only through src/model/ollama.ts', () => {
    const importers = sourceFiles().filter((file) => importsOf(file).includes('ollama'));
    expect(importers).toEqual(['server/src/model/ollama.ts']);
  });

  it('keeps the model client out of the web app, even indirectly', () => {
    // Follows the web app's imports from its entry point; none may lead to the model client.
    const reached = new Set<string>();
    const visit = (file: string) => {
      if (reached.has(file)) return;
      reached.add(file);
      for (const from of importsOf(file)) {
        if (!from.startsWith('.')) continue;
        visit(join(dirname(file), from).replace(/\.js$/, '.ts'));
      }
    };
    visit('server/src/index.ts');
    expect(reached.has('server/src/app.ts')).toBe(true);
    expect([...reached].filter((file) => file.startsWith('server/src/model/'))).not.toContain(
      'server/src/model/ollama.ts',
    );
    expect([...reached].filter((file) => file.includes('fake-ollama'))).toEqual([]);
  });
});

describe('requests to addresses from emails go only through the one-click module', () => {
  it('sends HTTP requests only from known places', () => {
    // Google's and Ollama's libraries make their own requests; everything else is listed here.
    // Calling fetch, or picking up the global one to call later (`options.fetch ?? fetch`).
    const fetchers = sourceFiles().filter((file) =>
      /(^|[^.\w])fetch\s*\(|\?\?\s*(globalThis\.)?fetch\b|globalThis\.fetch\b/m.test(code(file)),
    );
    expect(fetchers.sort()).toEqual(
      [
        'server/src/model/ollama.ts', // the local model, only at its address on this Mac
        'server/src/push/send.ts', // push notifications, only to the platforms' push services
        'server/src/unsubscribe/fake-one-click.ts', // the fake Gmail, on this machine
      ].sort(),
    );
    const pushers = sourceFiles().filter((file) =>
      /^import\s+(?!type\b)[^;]*?from\s+['"]web-push['"]/m.test(code(file)),
    );
    expect(pushers.sort()).toEqual(['server/src/push/keys.ts', 'server/src/push/send.ts']);
    const httpImporters = sourceFiles().filter((file) =>
      /^import\s+(?!type\b)[^;]*?from\s+['"](node:)?(https?|http2|net|tls|undici)['"]/m.test(
        code(file),
      ),
    );
    expect(httpImporters.sort()).toEqual(
      [
        'server/src/fake-gmail/server.ts', // the fake Gmail, on this machine
        'server/src/fake-ollama/server.ts', // the fake Ollama, on this machine
        'server/src/gmail/loopback.ts', // receives Google's sign-in redirect on 127.0.0.1
        'server/src/unsubscribe/one-click.ts', // one-click unsubscribe, with its checks
      ].sort(),
    );
  });

  it('keeps the address checks in the one-click request', () => {
    const oneClick = code('server/src/unsubscribe/one-click.ts');
    expect(oneClick).toMatch(/resolvePublic\(url\.hostname/);
    expect(oneClick).toMatch(/lookup: pinned/);
    expect(oneClick).toMatch(/checkLink\(link\)/);
  });
});

describe('other programs run only from known places', () => {
  it('runs programs only from known places', () => {
    const runners = sourceFiles().filter((file) =>
      /^import\s+(?!type\b)[^;]*?from\s+['"](node:)?child_process['"]/m.test(code(file)),
    );
    expect(runners.sort()).toEqual(
      [
        'server/src/backup.ts', // Postgres's backup tools
        'server/src/gmail-sign-in.ts', // opens the browser to sign in
        'server/src/gmail/keychain.ts', // the Keychain's command line tool
        'server/src/update/updater.ts', // git and launchctl, for Settings' Update button
      ].sort(),
    );
  });

  it('starts the update job only from the updater, with fixed commands', () => {
    const launchers = sourceFiles().filter((file) => /launchctl/.test(code(file)));
    expect(launchers).toEqual(['server/src/update/updater.ts']);
    // The update routes take no input that could reach a command.
    expect(code('server/src/routes/update.ts')).not.toMatch(/request\.(body|query|params)/);
  });
});

describe('the repo holds only made-up email addresses', () => {
  it('uses example.com, example.org, example.net or .example for every address', () => {
    const allowed = /(^|\.)(example\.(com|org|net)|[a-z0-9-]+\.example)$/i;
    const found: string[] = [];
    for (const file of repoFiles()) {
      if (file === 'package-lock.json') continue;
      let text: string;
      try {
        text = readFileSync(join(repo, file), 'utf8');
      } catch {
        continue;
      }
      for (const [, domain] of text.matchAll(
        /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})\b/g,
      )) {
        if (!allowed.test(domain!)) found.push(`${file}: …@${domain}`);
      }
    }
    expect(found).toEqual([]);
  });
});
