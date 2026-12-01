/*
 * With the fake Gmail (development and browser tests), one-click requests go to the fake Gmail
 * server, which records them, instead of the internet. getFakeGmailUrl() accepts only addresses
 * on this machine.
 */
export function fakeOneClick(fakeGmailUrl: string) {
  return async (link: string) => {
    const response = await fetch(new URL('/control/one-click', fakeGmailUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ link }),
    });
    if (!response.ok) throw new Error(`The fake Gmail refused the one-click (${response.status}).`);
  };
}
