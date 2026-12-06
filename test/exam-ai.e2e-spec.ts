import {
  ExecutionContext,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { join } from 'path';
import { ExamAiController } from '../src/exam-ai/exam-ai.controller';
import { ExamAiService } from '../src/exam-ai/exam-ai.service';
import { EXAM_WRITER } from '../src/exam-ai/exam-writer';
import type { ExamWriter } from '../src/exam-ai/exam-writer';
import { AuthGuard } from '../src/common/Guards/auth.guard';
import { Roleguard } from '../src/common/Guards/role.guard';

// What the endpoint answers, as the teacher's screen reads it.
interface GeneratedBody {
  questions: {
    type: string;
    question: string;
    choices: { text: string; isCorrect: boolean }[];
  }[];
  truncated: boolean;
  remaining: { leftToday: number; leftForEveryoneToday: number };
}

// The real HTTP surface of the exam writer, with the AI provider swapped for a stub: a PDF really
// goes through multer, the temp file, pdf-parse and the prompt, and only the model call is faked.
describe('POST /api/exam-ai/generate (e2e)', () => {
  let app: INestApplication;
  const prompts: string[] = [];

  const writer: ExamWriter = {
    // eslint-disable-next-line @typescript-eslint/require-await
    generateJson: async (prompt: string) => {
      prompts.push(prompt);
      const count = Number(/عدد الأسئلة: (\d+)/.exec(prompt)?.[1] ?? '1');
      return JSON.stringify({
        questions: Array.from({ length: count }, (_, i) => ({
          type: 'mcq',
          question: `سؤال رقم ${i + 1} عن الدرس`,
          choices: [
            { text: 'اختيار صحيح', isCorrect: true },
            { text: 'اختيار غلط 1', isCorrect: false },
            { text: 'اختيار غلط 2', isCorrect: false },
            { text: 'اختيار غلط 3', isCorrect: false },
          ],
        })),
      });
    },
  };

  // A fresh app means a fresh limiter, so a cap test never inherits another test's counts.
  async function createApp(): Promise<INestApplication> {
    const moduleRef = await Test.createTestingModule({
      controllers: [ExamAiController],
      providers: [ExamAiService, { provide: EXAM_WRITER, useValue: writer }],
    })
      .overrideGuard(AuthGuard)
      .useValue({
        canActivate: (ctx: ExecutionContext) => {
          ctx.switchToHttp().getRequest().user = {
            id: 7,
            role: 'INSTRACTOR',
          };
          return true;
        },
      })
      .overrideGuard(Roleguard)
      .useValue({ canActivate: () => true })
      .compile();

    const fresh = moduleRef.createNestApplication();
    fresh.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }),
    );
    await fresh.init();
    return fresh;
  }

  beforeAll(async () => {
    app = await createApp();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    prompts.length = 0;
    delete process.env.EXAM_AI_PER_TEACHER_DAY;
    delete process.env.EXAM_AI_GLOBAL_DAY;
  });

  it('reads an uploaded PDF and writes questions from its text', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/exam-ai/generate')
      .field('count', '2')
      .field('type', 'mcq')
      .field('difficulty', 'medium')
      .attach('file', join(__dirname, 'fixtures/lesson.pdf'))
      .expect(201);

    const body = res.body as GeneratedBody;
    expect(body.questions).toHaveLength(2);
    expect(body.truncated).toBe(false);
    expect(body.remaining.leftToday).toBe(4);
    // The lesson itself reached the prompt, so the questions come from the file and not the title.
    expect(prompts[0]).toContain('Photosynthesis is the process plants use');
  });

  it('accepts pasted lesson text instead of a file', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/exam-ai/generate')
      .send({
        sourceText: 'المتغير هو رمز بيمثل قيمة ممكن تتغير في المعادلة.',
        count: 1,
        type: 'mcq',
        difficulty: 'easy',
      })
      .expect(201);

    expect((res.body as GeneratedBody).questions).toHaveLength(1);
    expect(prompts[0]).toContain('المتغير هو رمز بيمثل قيمة');
  });

  it('refuses a request with neither a file nor a topic', async () => {
    await request(app.getHttpServer())
      .post('/api/exam-ai/generate')
      .send({ count: 3, type: 'mcq', difficulty: 'easy' })
      .expect(400);
  });

  it('refuses a question count outside 1 to 30', async () => {
    await request(app.getHttpServer())
      .post('/api/exam-ai/generate')
      .send({ topic: 'الجبر', count: 50, type: 'mcq', difficulty: 'easy' })
      .expect(400);
  });

  it('says 429 when the teacher is over his daily cap', async () => {
    process.env.EXAM_AI_PER_TEACHER_DAY = '1';
    const fresh = await createApp();
    const body = { topic: 'الجبر', count: 1, type: 'mcq', difficulty: 'easy' };
    await request(fresh.getHttpServer())
      .post('/api/exam-ai/generate')
      .send(body)
      .expect(201);
    const second = await request(fresh.getHttpServer())
      .post('/api/exam-ai/generate')
      .send(body)
      .expect(429);
    expect((second.body as { message: string }).message).toContain(
      'حد توليد الامتحانات',
    );
    await fresh.close();
  });

  it('says 429 when the whole platform is over its daily cap', async () => {
    process.env.EXAM_AI_GLOBAL_DAY = '1';
    const fresh = await createApp();
    const body = { topic: 'الجبر', count: 1, type: 'mcq', difficulty: 'easy' };
    await request(fresh.getHttpServer())
      .post('/api/exam-ai/generate')
      .send(body)
      .expect(201);
    const second = await request(fresh.getHttpServer())
      .post('/api/exam-ai/generate')
      .send(body)
      .expect(429);
    expect((second.body as { message: string }).message).toContain(
      'حده النهارده على المنصة',
    );
    await fresh.close();
  });

  it('answers 502 when the model returns something that is not exam JSON', async () => {
    const bad = jest
      .spyOn(writer, 'generateJson')
      .mockResolvedValueOnce('{"questions":[]}');
    await request(app.getHttpServer())
      .post('/api/exam-ai/generate')
      .send({ topic: 'الجبر', count: 2, type: 'mcq', difficulty: 'easy' })
      .expect(502);
    bad.mockRestore();
  });
});
