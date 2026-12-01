import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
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
