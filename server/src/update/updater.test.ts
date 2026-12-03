import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createUpdater, type Run } from './updater.js';

const SEP = '\x1f';
const line = (commit: string, date: string, title: string) =>
  [commit, date, title].join(SEP) + '\n';

let stateDir: string;
beforeEach(async () => {
  stateDir = await mkdtemp(join(tmpdir(), 'updater-test-'));
});
afterEach(() => rm(stateDir, { recursive: true, force: true }));

/** A fake git and launchctl that record what they were asked to run. */
function fakeRun(answers: Record<string, string | Error>) {
  const calls: string[] = [];
  const run: Run = async (command, args) => {
    const key = [command, ...args].join(' ');
    calls.push(key);
    const match = Object.entries(answers).find(([prefix]) => key.startsWith(prefix));
    if (!match) throw new Error(`Unexpected command: ${key}`);
    if (match[1] instanceof Error) throw match[1];
    return match[1];
  };
  return { run, calls };
}

describe('createUpdater', () => {
  it('is unavailable without the update job’s label, as when developing', () => {
    expect(createUpdater({ run: fakeRun({}).run, stateDir }).available).toBe(false);
  });

  it('says which version is running', async () => {
    const { run } = fakeRun({ 'git log -1': line('abc1234def', '2026-12-01T10:00:00Z', 'Fix it') });
    expect(await createUpdater({ run, stateDir }).current()).toEqual({
      commit: 'abc1234def',
      date: '2026-12-01T10:00:00Z',
      title: 'Fix it',
    });
  });

  it('fetches from GitHub, then lists the commits not running yet', async () => {
    const { run, calls } = fakeRun({
      'git fetch': '',
      'git log --format': [
        line('c2', '2026-12-03T10:00:00Z', 'Add an Update button'),
        line('c1', '2026-12-02T10:00:00Z', 'Fix a typo'),
      ].join(''),
    });
    const updater = createUpdater({ label: 'com.example.updater', run, stateDir });
    expect((await updater.check()).map((commit) => commit.title)).toEqual([
      'Add an Update button',
      'Fix a typo',
    ]);
    expect(calls).toEqual([
      'git fetch --quiet',
      `git log --format=%H${SEP}%cI${SEP}%s HEAD..@{upstream}`,
    ]);
  });

  it('says it’s up to date when nothing is new', async () => {
    const { run } = fakeRun({ 'git fetch': '', 'git log --format': '' });
    expect(await createUpdater({ label: 'l', run, stateDir }).check()).toEqual([]);
  });

  it('explains when GitHub can’t be reached, without any password in the address', async () => {
    const error = Object.assign(new Error('Command failed'), {
      stderr:
        "fatal: unable to access 'https://someone:secret-token@git.example.com/x/y.git/': Could not resolve host\n",
    });
    const { run } = fakeRun({ 'git fetch': error });
    const check = createUpdater({ label: 'l', run, stateDir }).check();
    await expect(check).rejects.toThrow(/^Can’t get updates from GitHub: .*Could not resolve host/);
    await expect(check).rejects.not.toThrow(/secret-token/);
  });

  it('starts the update job through launchd, by its label only', async () => {
    const { run, calls } = fakeRun({ '/bin/launchctl kickstart': '' });
    await createUpdater({ label: 'com.example.updater', run, stateDir, uid: 501 }).start();
    expect(calls).toEqual(['/bin/launchctl kickstart gui/501/com.example.updater']);
  });

  it('says how to install the update job when launchd doesn’t know it', async () => {
    const error = Object.assign(new Error('failed'), {
      stderr: 'Could not find service "com.example.updater" in domain for user gui: 501\n',
    });
    const { run } = fakeRun({ '/bin/launchctl': error });
    await expect(
      createUpdater({ label: 'com.example.updater', run, stateDir }).start(),
    ).rejects.toThrow(/run deploy\/update\.sh once/);
  });

  it('reads the update script’s progress', async () => {
    await writeFile(
      join(stateDir, 'update-status.json'),
      JSON.stringify({
        state: 'succeeded',
        step: 'start',
        from: 'aaa',
        to: 'bbb',
        startedAt: '2026-12-03T10:00:00Z',
        finishedAt: '2026-12-03T10:02:00Z',
        onPreviousVersion: false,
      }),
    );
    const updater = createUpdater({ label: 'l', run: fakeRun({}).run, stateDir });
    expect(await updater.status()).toMatchObject({ state: 'succeeded', from: 'aaa', to: 'bbb' });
    expect(await updater.running()).toBe(false);
  });

  it('knows an update is running while its process holds the lock', async () => {
    await writeFile(join(stateDir, 'update.lock'), `${process.pid}\n`);
    await writeFile(
      join(stateDir, 'update-status.json'),
      JSON.stringify({ state: 'running', step: 'build', from: 'aaa', to: 'bbb', startedAt: 'x' }),
    );
    const updater = createUpdater({ label: 'l', run: fakeRun({}).run, stateDir });
    expect(await updater.running()).toBe(true);
    expect(await updater.status()).toMatchObject({ state: 'running', step: 'build' });
  });

  it('reports an update that stopped without finishing as failed', async () => {
    // A process ID that can't be running.
    await writeFile(join(stateDir, 'update.lock'), '99999999\n');
    await writeFile(
      join(stateDir, 'update-status.json'),
      JSON.stringify({ state: 'running', step: 'install', from: 'aaa', to: null, startedAt: 'x' }),
    );
    const updater = createUpdater({ label: 'l', run: fakeRun({}).run, stateDir });
    expect(await updater.running()).toBe(false);
    expect(await updater.status()).toMatchObject({ state: 'failed', step: 'install' });
  });

  it('ignores a status file it can’t make sense of', async () => {
    await writeFile(join(stateDir, 'update-status.json'), '{"state":"exploded"}');
    expect(await createUpdater({ label: 'l', stateDir }).status()).toBeNull();
  });
});
