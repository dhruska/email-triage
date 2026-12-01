import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/client.js';
import {
  getAppSettings,
  setAppSetting,
  settingProblem,
  settingsProblem,
  type AppSettings,
} from '../settings.js';
import { getSyncState, resortStoredMessages } from '../sync/store.js';
import { HttpError } from './http-error.js';

/** The app's settings, and the model's status as the worker last found it. */
export function registerSettingsRoutes(app: FastifyInstance, db: Db) {
  async function current() {
    const [values, state] = await Promise.all([getAppSettings(db), getSyncState(db)]);
    return {
      ...values,
      modelStatus: {
        ready: state.modelReady,
        checkedAt: state.modelCheckedAt,
        problem: state.modelProblemCode
          ? { code: state.modelProblemCode, message: state.modelProblemMessage }
          : null,
      },
    };
  }

  app.get('/api/settings', current);

  app.post<{ Body: Partial<AppSettings> }>(
    '/api/settings',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          minProperties: 1,
          properties: {
            model: { type: 'string', maxLength: 100 },
            confidenceThreshold: { type: 'number' },
            retentionMonths: { type: 'integer' },
            digestMorning: { type: 'string', maxLength: 5 },
            digestEvening: { type: 'string', maxLength: 5 },
            alertVip: { type: 'boolean' },
            alertSecurity: { type: 'boolean' },
            alertBills: { type: 'boolean' },
            alertPriority: { type: 'boolean' },
            billDueDays: { type: 'integer' },
            alertRecruiter: { type: 'boolean' },
            recruiterMinPay: { type: ['integer', 'null'] },
            recruiterCurrency: { type: 'string', maxLength: 10 },
            recruiterLocations: {
              type: 'array',
              maxItems: 20,
              items: { type: 'string', maxLength: 60 },
            },
            recruiterRemoteOk: { type: 'boolean' },
            pushVip: { type: 'boolean' },
            pushSecurity: { type: 'boolean' },
            pushBills: { type: 'boolean' },
            pushPriority: { type: 'boolean' },
            pushRecruiter: { type: 'boolean' },
            quietHours: { type: 'boolean' },
            quietStart: { type: 'string', maxLength: 5 },
            quietEnd: { type: 'string', maxLength: 5 },
          },
        },
      },
    },
    async (request) => {
      // Places are saved trimmed, without blanks or repeats.
      if (request.body.recruiterLocations) {
        request.body.recruiterLocations = [
          ...new Set(request.body.recruiterLocations.map((place) => place.trim()).filter(Boolean)),
        ];
      }
      if (request.body.recruiterCurrency) {
        request.body.recruiterCurrency = request.body.recruiterCurrency.trim().toUpperCase();
      }
      const changes = Object.entries(request.body) as Array<
        [keyof AppSettings, AppSettings[keyof AppSettings]]
      >;
      for (const [key, value] of changes) {
        const problem = settingProblem(key, value);
        if (problem) throw new HttpError(400, problem);
      }
      const combined = settingsProblem({ ...(await getAppSettings(db)), ...request.body });
      if (combined) throw new HttpError(400, combined);
      for (const [key, value] of changes) await setAppSetting(db, key, value);
      // A new threshold changes which of the model's answers are used.
      if ('confidenceThreshold' in request.body) await resortStoredMessages(db);
      return current();
    },
  );
}
