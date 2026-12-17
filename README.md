<p align="center">
  <img src="assets/mocourse-logo.svg" alt="MoCourse logo" width="360" />
</p>

# MoCourse backend

API for MoCourse, an Arabic e-learning platform where teachers publish courses and students buy, watch and get tested on them. Built with **NestJS 11**, **PostgreSQL** and **TypeORM**.

[![CI](https://github.com/Ma7moud-02003/MoCourse/actions/workflows/ci.yml/badge.svg)](https://github.com/Ma7moud-02003/MoCourse/actions/workflows/ci.yml)

## Stack

- NestJS 11, TypeScript
- PostgreSQL with TypeORM, schema managed by versioned migrations (no synchronize in production)
- JWT auth with bcryptjs, custom auth and role guards (student, teacher, assistant, admin)
- Cloudinary for images, Bunny for video, PDF generation with pdfkit
- Web push (VAPID) for phone notifications
- Sentry for error reporting
- Jest + Supertest

## What it covers

- **Accounts:** register, login, email verification, profile and avatar, account deletion that also removes the user's Cloudinary files while keeping payment records for accounting
- **Teaching:** categories, courses with school grade and thumbnail, sections, lessons (video, file or text), lesson notes, books library, teacher public page with intro video and a free lesson
- **Learning:** enrollments, progress tracking, subscription codes, course invites, homework and corrections, badges
- **Assessment:** quizzes with questions and choices, attempts, question bank, optional AI exam generation
- **Money:** purchases paid by transfer proof, instructor payout details, platform commission and monthly invoices, admin review of transfers
- **Communication:** in-app messages and announcements, lesson community questions and answers, feedback, web push notifications
- **Admin:** users, teachers, courses, categories, reviews, transfers, commission, assistants, feedback, announcements, action log
- **Publish gates:** a course cannot be published without payout details or without a school grade, because the student list filters by grade

## Where the code lives

```
src/
  User/                          accounts, auth, email verification, avatar
  course/ section/ lesson/       the course tree, publish gates
  category/                      course categories
  enrollment/ progress/          who is in a course and how far they got
  subscription-code/ course-invite/
  quiz/ quiz-attempt/ question/ choice/ student-answer/ question-bank/
  exam-ai/                       optional AI question generation
  certificate/                   PDF certificates and the public verification page
  review/                        course reviews
  homework/                      homework, student solutions, corrections
  books/                         PDF library
  lesson-community/ lesson-notes/ badges/
  Purchase/                      purchases and transfer proofs
  instructor-payment-info/ commission/
  messages/ announcements/ notifications/ push/ feedback/
  teacher-page/ teacher-assistant/ admin/ reports/
  common/                        guards, Cloudinary, Bunny, shared services
  database/                      data source, migrations, drift check, reports, one-off scripts
  utils/                         enums, constants, shared types
```

## Running it

```bash
npm install
npm run start:dev          # http://localhost:3000, loads .env.development
```

## Environment

The app loads `.env.<NODE_ENV>`, for example `.env.development` when running `start:dev`.

Required:

```env
DB_HOST=
DB_PORT=
DB_USERNAME=
DB_PASSWORD=
DB_DATABASE=
JWT_SECRETKEY=
JWT_EXPIREDIN=
```

Neon or any managed Postgres needs `DB_SSL=true`. `DB_POOL_MAX` caps the pool (default 5) because serverless instances would otherwise exhaust the connections.

Optional features switch on with their own keys: `CLOUDINARY_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` for uploads; `BUNNY_LIBRARY_ID`, `BUNNY_LIBRARY_API_KEY`, `BUNNY_TOKEN_KEY`, `BUNNY_CDN_HOSTNAME` for video; `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` for web push; `GROQ_API_KEY` for AI exam generation; `SENTRY_DSN` for error reporting; `CORS_ORIGIN`, `PORT`, `CRON_SECRET`, `COMMISSION_ENABLED`, `COMMISSION_START_AT`, `EMAIL_VERIFICATION`.

## Migrations

Schema changes are migrations, and production never syncs the schema by itself.

```bash
npm run migration:show    # what is applied and what is pending
npm run migration:run     # apply what is pending
npm run migration:revert  # undo the last one
npm run migration:drift   # compare the entities against the real database
```

A new migration goes in `src/database/migrations/` with a timestamp one step above the newest, and its class name is what TypeORM records. Run `migration:run` against production yourself after a deploy; the deploy does not touch the schema.

## Scripts

```bash
npm run start:dev        # watch mode
npm run build            # compile to dist/
npm run start:prod       # run the compiled app
npm test                 # unit tests
npm run test:e2e         # end-to-end tests
npm run lint             # ESLint with auto-fix
npm run cleanup:cloudinary-orphans   # one-off: delete files left by accounts deleted before this cleanup existed (dry run unless --apply)
```

## Tests

Jest, with the suite growing with the project. As of December 2026 it is 113 suites and 1069 tests, all passing, plus a clean `npm run build`. Every PR runs both in GitHub Actions.

## Deployment

The API runs on Vercel against a Neon Postgres database, with the frontend at https://mocourse-frontend.vercel.app. After a deploy that adds a migration, run `npm run migration:run` from a machine that can reach the database.

### Account-deletion regression test

Use a fresh, disposable local PostgreSQL database named `mocourse_account_delete_test`.
Set `DB_HOST` to `127.0.0.1` or a local PostgreSQL socket directory, set the other `DB_*`
connection variables and a test-only `JWT_SECRETKEY`, then run:

```sh
npm run migration:run
npm run test:account-deletion
```

The test uses the built application with schema sync off, and writes test accounts and
payment records. Drop the disposable database when done.
