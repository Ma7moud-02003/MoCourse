import {
  BadGatewayException,
  BadRequestException,
  HttpException,
} from '@nestjs/common';
import { ExamAiService } from './exam-ai.service';
import { ExamAiLimiter } from './exam-ai.limits';
import { parseModelQuestions } from './exam-ai.prompt';
import { capSource, tidyText } from './pdf-text';
import { ExamDifficulty } from './dtos/generate-exam.dto';
import type { GenerateExamDto } from './dtos/generate-exam.dto';
import { pdfToText } from './pdf-text';

jest.mock('./pdf-text', () => {
  const actual = jest.requireActual('./pdf-text');
  return { ...actual, pdfToText: jest.fn() };
});

const pdfToTextMock = pdfToText as unknown as jest.Mock;

function mcq(index: number, correct = 0) {
  return {
    type: 'mcq',
    question: `سؤال رقم ${index} عن الدرس`,
    choices: [0, 1, 2, 3].map((i) => ({
      text: `اختيار ${index}-${i}`,
      isCorrect: i === correct,
    })),
  };
}

function tf(index: number, correct = true) {
  return {
    type: 'true_false',
    question: `عبارة رقم ${index} صح ولا خطأ`,
    choices: [
      { text: 'صح', isCorrect: correct },
      { text: 'خطأ', isCorrect: !correct },
    ],
  };
}

function writerReturning(payload: unknown) {
  return { generateJson: jest.fn(async () => JSON.stringify(payload)) };
}

function dto(over: Partial<GenerateExamDto> = {}): GenerateExamDto {
  return {
    count: 2,
    type: 'mcq',
    difficulty: ExamDifficulty.MEDIUM,
    ...over,
  };
}

beforeEach(() => {
  pdfToTextMock.mockReset();
  delete process.env.EXAM_AI_PER_TEACHER_DAY;
  delete process.env.EXAM_AI_GLOBAL_DAY;
  delete process.env.EXAM_AI_MAX_SOURCE_CHARS;
});

describe('ExamAiService', () => {
  it('writes questions from the lesson text and says nothing was dropped', async () => {
    const writer = writerReturning({ questions: [mcq(1), mcq(2)] });
    const service = new ExamAiService(writer);

    const result = await service.generate(
      7,
      dto({ sourceText: 'الدرس بيتكلم عن الويب والـ HTML' }),
    );

    expect(result.questions).toHaveLength(2);
    expect(result.questions[0].type).toBe('mcq');
    expect(result.questions[0].choices).toHaveLength(4);
    expect(result.questions[0].mark).toBe(1);
    expect(result.truncated).toBe(false);

    const prompt = writer.generateJson.mock.calls[0][0] as string;
    expect(prompt).toContain('الدرس بيتكلم عن الويب والـ HTML');
    expect(prompt).toContain('ممنوع تعتمد على العنوان');
  });

  it('takes the text out of an uploaded PDF', async () => {
    pdfToTextMock.mockResolvedValue('محتوى الدرس من الملف');
    const writer = writerReturning({ questions: [mcq(1), mcq(2)] });
    const service = new ExamAiService(writer);

    await service.generate(7, dto(), { path: '/tmp/x.pdf' } as any);

    expect(pdfToTextMock).toHaveBeenCalledWith('/tmp/x.pdf');
    expect(writer.generateJson.mock.calls[0][0]).toContain(
      'محتوى الدرس من الملف',
    );
  });

  it('refuses a PDF with no readable text', async () => {
    pdfToTextMock.mockResolvedValue('   ');
    const writer = writerReturning({ questions: [] });
    const service = new ExamAiService(writer);

    await expect(
      service.generate(7, dto(), { path: '/tmp/x.pdf' } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(writer.generateJson).not.toHaveBeenCalled();
  });

  it('needs a file or a topic', async () => {
    const writer = writerReturning({ questions: [] });
    const service = new ExamAiService(writer);

    await expect(service.generate(7, dto())).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(writer.generateJson).not.toHaveBeenCalled();
  });

  it('falls back to the topic and grade when there is no file', async () => {
    const writer = writerReturning({ questions: [mcq(1), mcq(2)] });
    const service = new ExamAiService(writer);

    await service.generate(
      7,
      dto({ topic: 'أساسيات الويب', grade: 'تانية ثانوي' }),
    );

    const prompt = writer.generateJson.mock.calls[0][0] as string;
    expect(prompt).toContain('الموضوع: أساسيات الويب');
    expect(prompt).toContain('الصف الدراسي: تانية ثانوي');
  });

  it('cuts a very long lesson and says it was cut', async () => {
    process.env.EXAM_AI_MAX_SOURCE_CHARS = '100';
    const writer = writerReturning({ questions: [mcq(1), mcq(2)] });
    const service = new ExamAiService(writer);

    const result = await service.generate(
      7,
      dto({ sourceText: 'Z'.repeat(500) }),
    );

    expect(result.truncated).toBe(true);
    const prompt = writer.generateJson.mock.calls[0][0] as string;
    expect((prompt.match(/Z/g) ?? []).length).toBeLessThanOrEqual(100);
    expect(prompt).toMatch(/مختصر|قص|اقتطع|أول جزء/);
    delete process.env.EXAM_AI_MAX_SOURCE_CHARS;
  });

  it('writes true/false questions with two choices', async () => {
    const writer = writerReturning({ questions: [tf(1), tf(2, false)] });
    const service = new ExamAiService(writer);

    const result = await service.generate(
      7,
      dto({ type: 'true_false', topic: 'الويب' }),
    );

    expect(result.questions[0].type).toBe('true_false');
    expect(result.questions[0].choices.map((c) => c.text)).toEqual([
      'صح',
      'خطأ',
    ]);
  });

  it('mixes the two kinds when the teacher asks for mixed', async () => {
    const writer = writerReturning({ questions: [mcq(1), tf(2)] });
    const service = new ExamAiService(writer);

    const result = await service.generate(
      7,
      dto({ type: 'mixed', topic: 'الويب' }),
    );

    expect(result.questions.map((q) => q.type)).toEqual(['mcq', 'true_false']);
  });

  it('drops the broken question and still gives the teacher the good ones', async () => {
    const bad = {
      questions: [
        mcq(1, 0),
        {
          ...mcq(2),
          choices: mcq(2).choices.map((c) => ({ ...c, isCorrect: true })),
        },
      ],
    };
    const service = new ExamAiService(writerReturning(bad));

    const result = await service.generate(7, dto({ topic: 'الويب' }));

    expect(result.questions).toHaveLength(1);
    expect(result.questions[0].question).toBe(mcq(1).question);
  });

  it('fails clearly when nothing in the answer is usable', async () => {
    const nothingUsable = {
      questions: [
        {
          ...mcq(1),
          choices: mcq(1).choices.map((c) => ({ ...c, isCorrect: true })),
        },
      ],
    };
    const service = new ExamAiService(writerReturning(nothingUsable));

    await expect(
      service.generate(7, dto({ topic: 'الويب' })),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('splits a big exam into small calls so none runs past the time limit', async () => {
    const writer = { generateJson: jest.fn(async () => JSON.stringify({ questions: [mcq(1)] })) };
    const service = new ExamAiService(writer);

    await service.generate(7, dto({ count: 10, topic: 'الويب' }));

    expect(writer.generateJson).toHaveBeenCalledTimes(2);
  });

  it('stops a teacher at the daily cap with a 429', async () => {
    process.env.EXAM_AI_PER_TEACHER_DAY = '2';
    const writer = writerReturning({ questions: [mcq(1), mcq(2)] });
    const service = new ExamAiService(writer);

    await service.generate(9, dto({ topic: 'الويب' }));
    await service.generate(9, dto({ topic: 'الويب' }));
    await expect(
      service.generate(9, dto({ topic: 'الويب' })),
    ).rejects.toMatchObject({ status: 429 });

    // another teacher is unaffected
    await expect(
      service.generate(10, dto({ topic: 'الويب' })),
    ).resolves.toBeTruthy();
  });

  it('stops the whole platform at the global cap', async () => {
    process.env.EXAM_AI_GLOBAL_DAY = '1';
    const writer = writerReturning({ questions: [mcq(1), mcq(2)] });
    const service = new ExamAiService(writer);

    await service.generate(1, dto({ topic: 'الويب' }));
    await expect(
      service.generate(2, dto({ topic: 'الويب' })),
    ).rejects.toMatchObject({ status: 429 });
  });
});

describe('ExamAiLimiter', () => {
  it('counts per teacher per day and resets on a new day', () => {
    const limiter = new ExamAiLimiter();
    const now = Date.UTC(2026, 11, 6, 9, 0, 0);

    for (let i = 0; i < ExamAiLimiter.perTeacherDay(); i++)
      limiter.take(3, now);
    expect(() => limiter.take(3, now)).toThrow(HttpException);

    expect(limiter.take(3, now + 24 * 3600 * 1000).leftToday).toBe(
      ExamAiLimiter.perTeacherDay() - 1,
    );
  });

  it('counts the platform total across teachers', () => {
    const limiter = new ExamAiLimiter();
    const now = Date.UTC(2026, 11, 6, 9, 0, 0);
    const cap = ExamAiLimiter.globalDay();

    for (let i = 0; i < cap; i++) limiter.take(100 + i, now);
    expect(() => limiter.take(999, now)).toThrow(HttpException);
  });
});

describe('parseModelQuestions', () => {
  it('keeps the questions it got when the model wrote fewer than asked', () => {
    expect(
      parseModelQuestions(JSON.stringify({ questions: [mcq(1)] }), {
        count: 2,
        type: 'mcq',
      }),
    ).toHaveLength(1);
  });

  it('reads JSON the model wrapped in fences or in a sentence', () => {
    const fenced = 'هنا الأسئلة:\n```json\n' + JSON.stringify({ questions: [mcq(1)] }) + '\n```';
    expect(parseModelQuestions(fenced, { count: 1, type: 'mcq' })).toHaveLength(1);
  });

  it('refuses a question with two right answers', () => {
    const two = {
      ...mcq(1),
      choices: mcq(1).choices.map((c) => ({ ...c, isCorrect: true })),
    };
    expect(() =>
      parseModelQuestions(JSON.stringify({ questions: [two] }), {
        count: 1,
        type: 'mcq',
      }),
    ).toThrow();
  });

  it('refuses a repeated choice', () => {
    const dup = {
      ...mcq(1),
      choices: [0, 1, 2, 3].map((i) => ({
        text: 'نفس الاختيار',
        isCorrect: i === 0,
      })),
    };
    expect(() =>
      parseModelQuestions(JSON.stringify({ questions: [dup] }), {
        count: 1,
        type: 'mcq',
      }),
    ).toThrow();
  });

  it('refuses true/false questions that are not two choices', () => {
    const broken = {
      ...tf(1),
      choices: [...tf(1).choices, { text: 'مش متأكد', isCorrect: false }],
    };
    expect(() =>
      parseModelQuestions(JSON.stringify({ questions: [broken] }), {
        count: 1,
        type: 'true_false',
      }),
    ).toThrow();
  });

  it('refuses anything that is not JSON', () => {
    expect(() =>
      parseModelQuestions('مرحبا', { count: 1, type: 'mcq' }),
    ).toThrow();
  });
});

describe('pdf-text helpers', () => {
  it('tidies the ragged whitespace a PDF leaves behind', () => {
    expect(tidyText('سطر   فيه\tمسافات\n\n\n\nسطر تاني  ')).toBe(
      'سطر فيه مسافات\n\nسطر تاني',
    );
  });

  it('caps long text and says when it did', () => {
    expect(capSource('abc', 10)).toEqual({ text: 'abc', truncated: false });
    expect(capSource('abcdefghijkl', 10)).toEqual({
      text: 'abcdefghij',
      truncated: true,
    });
  });
});
