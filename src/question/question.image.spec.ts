import { BadRequestException } from '@nestjs/common';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { QuestionService } from './question.service';
import { CreateQuestionsDto } from './dtos/question.dto';
import { UpdateQuestionDto } from './dtos/updateQuestion.dto';
import { fakeExamDb } from 'src/quiz/exam-fake-db-spec';
import { QuizService } from 'src/quiz/quiz.service';
import { QuestionImage1764000000025 } from 'src/database/migrations/1764000000025-QuestionImage';
import { parseModelQuestions } from 'src/exam-ai/exam-ai.prompt';

const URL_OK = 'https://res.cloudinary.com/demo/image/upload/v1/exam/images/abc.png';
const PID = 'exam/images/abc';

const asset = (over: any = {}) => ({ publicId: PID, secureUrl: URL_OK, bytes: 1000, format: 'png', durationSeconds: null, folder: 'exam/images', resourceType: 'image', type: 'upload', ...over });

function cloud(over: any = {}) {
  return {
    getAsset: jest.fn().mockResolvedValue(asset(over)),
    destroyAsset: jest.fn().mockResolvedValue(true),
  };
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]);
beforeEach(() => {
  (global as any).fetch = jest.fn().mockResolvedValue({ ok: true, status: 206, arrayBuffer: async () => PNG });
});

const q = (extra: any = {}) => ({
  question: 'ما هذا؟', type: 'mcq', mark: 1, order: 1,
  choices: [{ text: 'a', order: 1, isCorrect: true }, { text: 'b', order: 2, isCorrect: false }],
  ...extra,
});

function build(cl: any, saved: any[] = [], existing?: any) {
  const db = fakeExamDb({ published: false, questionIds: [1] });
  const repo: any = {
    ...db.questionRepo,
    create: jest.fn((x) => x),
    findOne: jest.fn(async () => existing ?? { id: 1, quiz: { id: 10, isPublished: false }, imagePublicId: PID }),
    manager: {
      ...db.questionRepo.manager,
      transaction: async (fn: any) => fn({
        findOne: async () => ({ id: 10, isPublished: false }),
        count: async () => 0,
        sum: async () => 1,
        update: async () => undefined,
        save: async (x: any) => { saved.push(x); return x; },
        // the exam also files each new question in the teacher's bank
        getRepository: () => ({ create: (x: any) => x, save: async (x: any) => ({ ...x, id: 900 }) }),
        remove: async (x: any) => x,
      }),
    },
  };
  const quizService: any = { verifyingInstractors: jest.fn().mockResolvedValue(true) };
  return { service: new QuestionService(repo, {} as any, quizService, cl as any), repo };
}

describe('question picture', () => {
  it('saves a question with its picture and returns it', async () => {
    const cl = cloud(); const saved: any[] = [];
    const { service, repo } = build(cl, saved);
    await service.addQuestins(3, { quizId: 10, questions: [q({ imageUrl: URL_OK, imagePublicId: PID })] } as any);
    expect(cl.getAsset).toHaveBeenCalledWith(PID, 'image');
    expect(repo.create.mock.calls[0][0]).toMatchObject({ imageUrl: URL_OK, imagePublicId: PID });
    expect(saved[0][0]).toMatchObject({ imageUrl: URL_OK, imagePublicId: PID });
  });

  it('leaves a question without a picture unaffected', async () => {
    const cl = cloud(); const saved: any[] = [];
    const { service, repo } = build(cl, saved);
    await service.addQuestins(3, { quizId: 10, questions: [q()] } as any);
    expect(cl.getAsset).not.toHaveBeenCalled();
    expect(repo.create.mock.calls[0][0]).toMatchObject({ imageUrl: null, imagePublicId: null });
  });

  it('refuses a picture that is not in the question folder, and deletes it', async () => {
    const cl = cloud({ folder: 'course/images', publicId: 'course/images/abc' });
    const { service } = build(cl);
    await expect(service.addQuestins(3, { quizId: 10, questions: [q({ imageUrl: URL_OK, imagePublicId: 'course/images/abc' })] } as any)).rejects.toBeInstanceOf(BadRequestException);
    expect(cl.destroyAsset).toHaveBeenCalled();
  });

  it('refuses an imageUrl that is not the uploaded picture', async () => {
    const cl = cloud();
    const { service } = build(cl);
    await expect(service.addQuestins(3, { quizId: 10, questions: [q({ imageUrl: 'https://evil.example/x.png', imagePublicId: PID })] } as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a picture sent with only one of the two fields', async () => {
    const { service } = build(cloud());
    await expect(service.addQuestins(3, { quizId: 10, questions: [q({ imageUrl: URL_OK })] } as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('deletes the picture at Cloudinary when its question is deleted', async () => {
    const cl = cloud();
    const { service } = build(cl);
    await service.deleteQuestions(1, 3);
    expect(cl.destroyAsset).toHaveBeenCalledWith(PID);
  });

  it('deletes nothing at Cloudinary when the question had no picture', async () => {
    const cl = cloud();
    const { service } = build(cl, [], { id: 1, quiz: { id: 10, isPublished: false }, imagePublicId: null });
    await service.deleteQuestions(1, 3);
    expect(cl.destroyAsset).not.toHaveBeenCalled();
  });

  it('removes the old picture when the teacher removes it in an edit', async () => {
    const cl = cloud();
    const { service } = build(cl, [], { id: 1, mark: 1, quiz: { id: 10 }, choices: [], type: 'mcq', imageUrl: URL_OK, imagePublicId: PID });
    // choices rule is not under test here: keep the existing (empty) set valid
    jest.spyOn(require('./question-rules'), 'validateChoices').mockImplementation(() => undefined);
    const saved: any = await service.updateQuestion(3, 1, { imageUrl: null, imagePublicId: null } as any);
    expect(saved.imageUrl).toBeNull();
    expect(cl.destroyAsset).toHaveBeenCalledWith(PID);
  });
});

describe('question picture validation', () => {
  it('rejects an invalid URL on create', async () => {
    const dto = plainToInstance(CreateQuestionsDto, { quizId: 1, questions: [q({ imageUrl: 'not a url', imagePublicId: 'x' })] });
    const errors = await validate(dto);
    expect(JSON.stringify(errors)).toContain('imageUrl');
  });
  it('rejects a non-https URL on update', async () => {
    const errors = await validate(plainToInstance(UpdateQuestionDto, { imageUrl: 'http://x.example/a.png', imagePublicId: 'x' }));
    expect(errors.length).toBeGreaterThan(0);
  });
  it('accepts null (remove) and a good https URL on update', async () => {
    expect(await validate(plainToInstance(UpdateQuestionDto, { imageUrl: null, imagePublicId: null }))).toHaveLength(0);
    expect(await validate(plainToInstance(UpdateQuestionDto, { imageUrl: URL_OK, imagePublicId: PID }))).toHaveLength(0);
  });
  it('accepts a question without a picture', async () => {
    expect(await validate(plainToInstance(CreateQuestionsDto, { quizId: 1, questions: [q()] }))).toHaveLength(0);
  });
});

describe('QuestionImage migration', () => {
  it('adds two nullable columns and drops them on down', async () => {
    const m = new QuestionImage1764000000025();
    const query = jest.fn(async () => []);
    await m.up({ query } as any);
    const up = query.mock.calls.map((c: any) => c[0]).join('\n');
    expect(up).toContain('"imageUrl" text');
    expect(up).toContain('"imagePublicId" character varying(255)');
    expect(up).not.toContain('NOT NULL');
    query.mockClear();
    await m.down({ query } as any);
    expect(query).toHaveBeenCalledTimes(2);
  });
});

describe('AI generator', () => {
  it('ignores any picture field the model writes', () => {
    const raw = JSON.stringify({ questions: [{ question: 'ما عاصمة مصر؟', imageUrl: 'https://x.example/a.png', imagePublicId: 'exam/images/zzz', choices: [{ text: 'القاهرة', isCorrect: true }, { text: 'الإسكندرية', isCorrect: false }, { text: 'أسوان', isCorrect: false }, { text: 'الأقصر', isCorrect: false }] }] });
    const out: any[] = parseModelQuestions(raw, { count: 1, type: 'mcq' as any });
    expect(out).toHaveLength(1);
    expect(out[0].imageUrl).toBeUndefined();
    expect(out[0].imagePublicId).toBeUndefined();
  });
});
