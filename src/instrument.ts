// Loaded first in main.ts and api/index.ts. Sentry only starts when SENTRY_DSN is set.
import * as Sentry from '@sentry/nestjs';

if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    tracesSampleRate: 0,
    // @sentry/nestjs v11 replaced sendDefaultPii with dataCollection: collect nothing
    // that could hold passwords or personal data (bodies, headers, cookies, query, user, DB data).
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    },
  });
}
