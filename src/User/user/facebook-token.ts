import { UnauthorizedException } from '@nestjs/common';

export interface FacebookProfile {
  id: string;
  name: string;
  /** null when the person did not share an email or has none */
  email: string | null;
}

const GRAPH = 'https://graph.facebook.com/v26.0';

/**
 * Checks a Facebook login token (the access token the Facebook button gives the browser).
 * Step 1: Facebook's debug_token says the token is valid, not expired, and was made for OUR app (app_id).
 * Step 2: we read the profile with that token and check it is the same person (user_id).
 * `fetchFn` is only a parameter so tests do not call the real Facebook.
 */
export async function verifyFacebookToken(
  accessToken: string,
  appId: string,
  appSecret: string,
  fetchFn: typeof fetch = fetch,
): Promise<FacebookProfile> {
  const bad = new UnauthorizedException('Invalid Facebook sign-in');
  const getJson = async (url: string) => {
    try {
      const res = await fetchFn(url);
      if (!res.ok) throw bad;
      return await res.json();
    } catch {
      throw bad;
    }
  };
  const dbg = (
    await getJson(
      `${GRAPH}/debug_token?input_token=${encodeURIComponent(accessToken)}&access_token=${encodeURIComponent(appId + '|' + appSecret)}`,
    )
  )?.data;
  const stillValid = dbg?.expires_at === 0 || dbg?.expires_at === undefined || Number(dbg.expires_at) * 1000 > Date.now();
  if (dbg?.is_valid !== true || String(dbg?.app_id) !== String(appId) || !dbg?.user_id || !stillValid) throw bad;
  const me = await getJson(`${GRAPH}/me?fields=id,name,email&access_token=${encodeURIComponent(accessToken)}`);
  if (!me || String(me.id) !== String(dbg.user_id)) throw bad;
  const email = typeof me.email === 'string' && me.email.includes('@') ? me.email.trim() : null;
  const name = typeof me.name === 'string' && me.name.trim() ? me.name.trim().slice(0, 100) : 'Facebook user';
  return { id: String(me.id), name, email };
}
