import { http, HttpResponse } from 'msw';
import { OAuth2Client } from 'google-auth-library';
import { describe, expect, it } from 'vitest';
import { google, TOKEN_URL } from '../test/google.js';

describe('the fake Google', () => {
  it('answers requests from Google’s own libraries', async () => {
    google.use(
      http.post(TOKEN_URL, () => HttpResponse.json({ access_token: 'from-fake', expires_in: 60 })),
    );
    const oauth = new OAuth2Client({ clientId: 'id', clientSecret: 'secret' });
    oauth.setCredentials({ refresh_token: 'refresh' });
    expect((await oauth.getAccessToken()).token).toBe('from-fake');
  });

  it('fails any request it has no handler for, so tests never reach Google', async () => {
    const oauth = new OAuth2Client({ clientId: 'id', clientSecret: 'secret' });
    oauth.setCredentials({ refresh_token: 'refresh' });
    await expect(oauth.getAccessToken()).rejects.toThrow();
  });
});
