import { subMonths } from 'date-fns';
import { and, asc, desc, eq, lt, sql } from 'drizzle-orm';
import type { Db, Executor } from '../db/client.js';
import { questions } from '../db/schema.js';

/*
 * The question queue for Ask. The web app adds questions and reads answers; the worker, the only
 * process that talks to the model, answers them. No email text is stored here: steps hold the
 * searches and counts, and sources hold each email's Gmail ID, sender, subject and date.
 */

/** The longest question accepted. */
export const QUESTION_MAX = 500;
/** How long questions and answers are kept. */
export const KEEP_MONTHS = 6;

export type AskStep =
  | { kind: 'search'; query: string; found: number }
  | { kind: 'read'; count: number }
  | { kind: 'lookup'; found: number };

/** An email an answer came from: enough to link to it and show which it is. */
export interface AskSource {
  id: string;
  threadId: string;
  fromName: string;
  fromAddress: string;
  subject: string;
  receivedAt: string;
}

export type QuestionStatus = 'queued' | 'working' | 'answered' | 'failed';

export interface QuestionRow {
  id: number;
  question: string;
  status: QuestionStatus;
  steps: AskStep[];
  answer: string | null;
  found: boolean | null;
  sources: AskSource[];
  problem: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

const columns = {
  id: questions.id,
  question: questions.question,
  status: questions.status,
  steps: questions.steps,
  answer: questions.answer,
  found: questions.found,
  sources: questions.sources,
  problem: questions.problem,
  createdAt: questions.createdAt,
  startedAt: questions.startedAt,
  finishedAt: questions.finishedAt,
};

const toRow = (row: Record<keyof typeof columns, unknown>) => row as unknown as QuestionRow;

/** Queues a question for the worker. */
export async function addQuestion(db: Executor, question: string): Promise<QuestionRow> {
  const text = question.trim();
  if (!text) throw new Error('A question can’t be empty.');
  if (text.length > QUESTION_MAX) {
    throw new Error(`A question can be at most ${QUESTION_MAX} characters.`);
  }
  const [row] = await db.insert(questions).values({ question: text }).returning(columns);
  return toRow(row!);
}

export async function getQuestion(db: Executor, id: number): Promise<QuestionRow | null> {
  const [row] = await db.select(columns).from(questions).where(eq(questions.id, id));
  return row ? toRow(row) : null;
}

/** Recent questions, newest first. */
export async function listQuestions(db: Executor, limit = 50): Promise<QuestionRow[]> {
  const rows = await db
    .select(columns)
    .from(questions)
    .orderBy(desc(questions.createdAt), desc(questions.id))
    .limit(limit);
  return rows.map(toRow);
}

export async function removeQuestion(db: Executor, id: number): Promise<boolean> {
  const removed = await db
    .delete(questions)
    .where(eq(questions.id, id))
    .returning({ id: questions.id });
  return removed.length > 0;
}

export async function removeAllQuestions(db: Executor): Promise<number> {
  const removed = await db.delete(questions).returning({ id: questions.id });
  return removed.length;
}

/** Takes the oldest waiting question for the worker to answer, or null if none is waiting. */
export async function claimNextQuestion(db: Db, now: Date): Promise<QuestionRow | null> {
  return db.transaction(async (tx) => {
    const [next] = await tx
      .select({ id: questions.id })
      .from(questions)
      .where(eq(questions.status, 'queued'))
      .orderBy(asc(questions.createdAt), asc(questions.id))
      .limit(1)
      .for('update', { skipLocked: true });
    if (!next) return null;
    const [row] = await tx
      .update(questions)
      .set({ status: 'working', startedAt: now, steps: [] })
      .where(eq(questions.id, next.id))
      .returning(columns);
    return toRow(row!);
  });
}

/** Records progress, unless the question was removed meanwhile. */
export async function saveSteps(db: Executor, id: number, steps: AskStep[]) {
  await db
    .update(questions)
    .set({ steps })
    .where(and(eq(questions.id, id), eq(questions.status, 'working')));
}

export async function saveAnswer(
  db: Executor,
  id: number,
  result: { answer: string; found: boolean; sources: AskSource[]; steps: AskStep[] },
  now: Date,
) {
  await db
    .update(questions)
    .set({ ...result, status: 'answered', finishedAt: now })
    .where(eq(questions.id, id));
}

export async function saveFailure(db: Executor, id: number, problem: string, now: Date) {
  await db
    .update(questions)
    .set({ status: 'failed', problem, finishedAt: now })
    .where(eq(questions.id, id));
}

/** Questions the worker was answering when it stopped go back in the queue. */
export async function requeueInterrupted(db: Executor): Promise<number> {
  const rows = await db
    .update(questions)
    .set({ status: 'queued', startedAt: null, steps: [] })
    .where(eq(questions.status, 'working'))
    .returning({ id: questions.id });
  return rows.length;
}

/** Removes questions older than the 6 months they're kept. */
export async function removeOldQuestions(db: Executor, now: Date): Promise<number> {
  const rows = await db
    .delete(questions)
    .where(lt(questions.createdAt, subMonths(now, KEEP_MONTHS)))
    .returning({ id: questions.id });
  return rows.length;
}

/**
 * The conversation of an email an answer gave as a source, so the reader can open it even when
 * it never reached the inbox. Null if no kept answer names it.
 */
export async function sourceThreadId(db: Executor, messageId: string): Promise<string | null> {
  const [row] = await db
    .select({ sources: questions.sources })
    .from(questions)
    .where(sql`${questions.sources} @> ${JSON.stringify([{ id: messageId }])}::jsonb`)
    .limit(1);
  const source = (row?.sources as AskSource[] | undefined)?.find((s) => s.id === messageId);
  return source?.threadId ?? null;
}
