import { UnauthorizedException } from '@nestjs/common';

export interface GoogleProfile {
  email: string;
  name: string;
  /** when Google made the token (seconds since 1970), 0 if Google did not say */
  issuedAt: number;
}

const GOOGLE_ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];

/**
 * Checks a Google sign-in token (the "credential" the Google button gives the browser).
 * Google itself verifies the signature and expiry (tokeninfo endpoint); we then check that
 * the token was made for OUR app (aud = GOOGLE_CLIENT_ID), came from Google, and that the email is confirmed.
 * `fetchFn` is only a parameter so tests do not call the real Google.
 */
export async function verifyGoogleToken(
  credential: string,
  clientId: string,
  fetchFn: typeof fetch = fetch,
): Promise<GoogleProfile> {
  const bad = new UnauthorizedException('Invalid Google sign-in');
  let data: any;
  try {
    const res = await fetchFn(
      'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(credential),
    );
    if (!res.ok) throw bad;
    data = await res.json();
  } catch {
    throw bad;
  }
  const verified = data?.email_verified === true || data?.email_verified === 'true';
  const notExpired = Number(data?.exp) * 1000 > Date.now();
  if (
    data?.aud !== clientId ||
    !GOOGLE_ISSUERS.includes(data?.iss) ||
    !verified ||
    !notExpired ||
    typeof data?.email !== 'string' ||
    !data.email
  ) {
    throw bad;
  }
  const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim() : data.email.split('@')[0];
  return { email: data.email.trim(), name: name.slice(0, 100), issuedAt: Number(data.iat) || 0 };
}
