import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/client.js';
import { messages } from '../db/schema.js';
import { BadReplyError, readRecruiter, RECRUITER_SCHEMA } from '../model/classification.js';
import { criteriaFrom } from '../recruiters/criteria.js';
import { recruiterLog, type LogFilters } from '../recruiters/log.js';
import { getAppSettings } from '../settings.js';
import { HttpError } from './http-error.js';

const messageId = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$' } as const;

/** The recruiter log, and corrections to its details by hand. */
export function registerRecruiterRoutes(app: FastifyInstance, db: Db) {
  app.get<{ Querystring: LogFilters }>(
    '/api/recruiters',
    {
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            q: { type: 'string', maxLength: 100 },
            match: { type: 'boolean' },
            remote: { type: 'boolean' },
            pay: { type: 'boolean' },
            inbox: { type: 'boolean' },
          },
        },
      },
    },
    async (request) => recruiterLog(db, criteriaFrom(await getAppSettings(db)), request.query),
  );

  app.post<{ Body: { messageId: string; details: unknown } }>(
    '/api/recruiters/details',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['messageId', 'details'],
          properties: { messageId, details: RECRUITER_SCHEMA },
        },
      },
    },
    async (request) => {
      let details;
      try {
        details = readRecruiter(request.body.details);
      } catch (error) {
        if (error instanceof BadReplyError) {
          throw new HttpError(400, 'Check the details: one of them isn’t valid.');
        }
        throw error;
      }
      const updated = await db
        .update(messages)
        .set({ extracted: { recruiter: details }, recruiterEdited: true, recruiterStatus: 'done' })
        .where(and(eq(messages.id, request.body.messageId), eq(messages.category, 'recruiter')))
        .returning({ id: messages.id });
      if (updated.length === 0) {
        throw new HttpError(404, 'That email isn’t in the recruiter log.');
      }
      return { saved: true };
    },
  );
}
