import type { FastifyInstance } from 'fastify';
import {
  addQuestion,
  getQuestion,
  listQuestions,
  QUESTION_MAX,
  removeAllQuestions,
  removeQuestion,
  type QuestionRow,
} from '../ask/store.js';
import type { Db } from '../db/client.js';
import { HttpError } from './http-error.js';

/*
 * The Ask tab: questions go into a queue that the worker answers with the local model. The web
 * app never talks to the model itself; it only adds questions and reads answers.
 */

const view = (row: QuestionRow) => ({
  id: row.id,
  question: row.question,
  status: row.status,
  steps: row.steps,
  answer: row.answer,
  found: row.found,
  sources: row.sources,
  problem: row.problem,
  createdAt: row.createdAt.toISOString(),
  finishedAt: row.finishedAt?.toISOString() ?? null,
});

const idBody = {
  type: 'object',
  additionalProperties: false,
  required: ['id'],
  properties: { id: { type: 'integer', minimum: 1 } },
} as const;

export function registerAskRoutes(app: FastifyInstance, db: Db) {
  app.get('/api/questions', async (_request, reply) => {
    // Answers can quote mail, so they aren't cached.
    reply.header('cache-control', 'no-store');
    return { questions: (await listQuestions(db)).map(view) };
  });

  app.get<{ Params: { id: number } }>(
    '/api/questions/:id',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'integer', minimum: 1 } },
        },
      },
    },
    async (request, reply) => {
      const row = await getQuestion(db, request.params.id);
      if (!row) throw new HttpError(404, 'That question has been removed.');
      reply.header('cache-control', 'no-store');
      return { question: view(row) };
    },
  );

  app.post<{ Body: { question: string } }>(
    '/api/questions',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['question'],
          properties: { question: { type: 'string', maxLength: QUESTION_MAX + 100 } },
        },
      },
    },
    async (request) => {
      const text = request.body.question.trim();
      if (!text) throw new HttpError(400, 'Type a question first.');
      if (text.length > QUESTION_MAX) {
        throw new HttpError(400, `Keep the question under ${QUESTION_MAX} characters.`);
      }
      return { question: view(await addQuestion(db, text)) };
    },
  );

  app.post<{ Body: { id: number } }>(
    '/api/questions/remove',
    { schema: { body: idBody } },
    async (request) => ({ removed: await removeQuestion(db, request.body.id) }),
  );

  app.post('/api/questions/clear', async () => ({ removed: await removeAllQuestions(db) }));
}
