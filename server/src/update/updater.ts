import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UserError } from '../cli.js';
import { appSupportDir, displayPath } from '../paths.js';

/*
 * Settings' Update button. The web app can't update itself, because updating restarts it, so it
 * asks launchd to start a separate job (installed by deploy/install-service.sh) that runs
 * deploy/update.sh. That script records its progress in a status file, which this reads.
 *
 * Every command here is fixed: nothing from a request is passed to git or launchctl.
 */

/** Runs a program with fixed arguments and returns what it printed. */
export type Run = (command: string, args: string[]) => Promise<string>;

export interface Commit {
  commit: string;
  /** When it was committed, as an ISO date. */
  date: string;
  title: string;
}

/** The steps deploy/update.sh records, in order. */
export const UPDATE_STEPS = [
  'backup',
  'pull',
  'install',
  'build',
  'migrate',
  'restart',
  'start',
  'rollback',
] as const;
export type UpdateStep = (typeof UPDATE_STEPS)[number];

export interface UpdateStatus {
  state: 'running' | 'succeeded' | 'failed';
  step: UpdateStep;
  /** The commit it started from, and the one it pulled (null until it has). */
  from: string;
  to: string | null;
  startedAt: string;
  finishedAt: string | null;
  /** After a failure: whether the version it started from is running again. */
  onPreviousVersion: boolean;
}

export interface Updater {
  /** False when developing: the update job is only installed on the always-on Mac. */
  available: boolean;
  /** Where the update job's log is, for messages. */
  logPath: string | null;
  current(): Promise<Commit | null>;
  /** Commits on GitHub that aren't running yet, from the last fetch. */
  pending(): Promise<Commit[]>;
  /** Fetches from GitHub, then lists what's new. */
  check(): Promise<Commit[]>;
  status(): Promise<UpdateStatus | null>;
  running(): Promise<boolean>;
  start(): Promise<void>;
}

const REPO = fileURLToPath(new URL('../../..', import.meta.url));

export const runCommand: Run = (command, args) =>
  new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        cwd: REPO,
        timeout: 60_000,
        // Fail rather than wait for a password nobody can type.
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      },
      (error, stdout, stderr) => {
        if (error) reject(Object.assign(error, { stderr: String(stderr) }));
        else resolve(String(stdout));
      },
    );
  });

const SEPARATOR = '\x1f';
const LOG_FORMAT = `--format=%H${SEPARATOR}%cI${SEPARATOR}%s`;

function parseLog(output: string): Commit[] {
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [commit = '', date = '', title = ''] = line.split(SEPARATOR);
      return { commit, date, title };
    });
}

/** The last line a failed command printed, without any password in an address. */
function problemLine(error: unknown): string {
  const stderr = (error as { stderr?: string }).stderr ?? '';
  const line =
    stderr
      .split('\n')
      .map((text) => text.trim())
      .filter(Boolean)
      .at(-1) ?? (error instanceof Error ? error.message : String(error));
  return line.replace(/\/\/[^/@\s]+@/g, '//').slice(0, 300);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means it exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function parseStatus(text: string): UpdateStatus | null {
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const { state, step, from, to, startedAt, finishedAt, onPreviousVersion } = value;
  if (!['running', 'succeeded', 'failed'].includes(state as string)) return null;
  if (!UPDATE_STEPS.includes(step as UpdateStep)) return null;
  if (typeof from !== 'string' || typeof startedAt !== 'string') return null;
  return {
    state: state as UpdateStatus['state'],
    step: step as UpdateStep,
    from,
    to: typeof to === 'string' ? to : null,
    startedAt,
    finishedAt: typeof finishedAt === 'string' ? finishedAt : null,
    onPreviousVersion: onPreviousVersion === true,
  };
}

export interface UpdaterOptions {
  /** The update job's launchd label; without one, updates aren't available. */
  label?: string;
  run?: Run;
  /** Where deploy/update.sh keeps its status file and lock. */
  stateDir?: string;
  /** The user ID whose launchd jobs to start. */
  uid?: number;
}

export function createUpdater(options: UpdaterOptions = {}): Updater {
  const run = options.run ?? runCommand;
  const stateDir = options.stateDir ?? appSupportDir();
  const label = options.label;
  const logPath = label
    ? displayPath(join(homedir(), 'Library', 'Logs', 'EmailTriage', `${label}.log`))
    : null;

  async function lockedBy(): Promise<number | null> {
    try {
      const pid = Number((await readFile(join(stateDir, 'update.lock'), 'utf8')).trim());
      return Number.isInteger(pid) && pid > 0 ? pid : null;
    } catch {
      return null;
    }
  }

  async function running() {
    const pid = await lockedBy();
    return pid !== null && isAlive(pid);
  }

  async function pending() {
    try {
      return parseLog(await run('git', ['log', LOG_FORMAT, 'HEAD..@{upstream}']));
    } catch (error) {
      throw new UserError(`Can’t compare with GitHub: ${problemLine(error)}`);
    }
  }

  return {
    available: label !== undefined,
    logPath,

    async current() {
      try {
        return parseLog(await run('git', ['log', '-1', LOG_FORMAT]))[0] ?? null;
      } catch {
        return null;
      }
    },

    pending,

    async check() {
      try {
        await run('git', ['fetch', '--quiet']);
      } catch (error) {
        throw new UserError(`Can’t get updates from GitHub: ${problemLine(error)}`);
      }
      return pending();
    },

    async status() {
      let status: UpdateStatus | null;
      try {
        status = parseStatus(await readFile(join(stateDir, 'update-status.json'), 'utf8'));
      } catch {
        return null;
      }
      // An update that was stopped partway, such as by a restart, left no result of its own.
      if (status?.state === 'running' && !(await running())) {
        return { ...status, state: 'failed', finishedAt: null, onPreviousVersion: false };
      }
      return status;
    },

    running,

    async start() {
      if (!label) throw new UserError('Updates run only on the always-on Mac.');
      const uid = options.uid ?? process.getuid?.() ?? 0;
      try {
        await run('/bin/launchctl', ['kickstart', `gui/${uid}/${label}`]);
      } catch (error) {
        throw new UserError(
          `Can’t start the update (${problemLine(error)}). On the Mac, run deploy/update.sh once, which installs the updater.`,
        );
      }
    },
  };
}
