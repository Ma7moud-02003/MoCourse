import { BadGatewayException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import { ExamDifficulty, GenerateExamDto } from './dtos/generate-exam.dto';
import { ExamAiLimiter } from './exam-ai.limits';
import { buildExamPrompt, parseModelQuestions } from './exam-ai.prompt';
import { ExamAiService } from './exam-ai.service';
import { ExamWriter, selectWriter } from './exam-writer';

const question = (n: number, correct = 0) => ({
  question: `سؤال رقم ${n} عن الدرس`,
  choices: ['اختيار أ', 'اختيار ب', 'اختيار ج', 'اختيار د'].map((text, i) => ({
    text: `${text} ${n}`,
    isCorrect: i === correct,
  })),
});

const dto: GenerateExamDto = {
  instructions: 'عايز امتحان على الفصل الأول في الجبر',
  count: 2,
  difficulty: ExamDifficulty.MEDIUM,
};

describe('buildExamPrompt', () => {
  it('carries the teacher words, the count and the level', () => {
    const prompt = buildExamPrompt(dto);
    expect(prompt).toContain('عايز امتحان على الفصل الأول في الجبر');
    expect(prompt).toContain('عدد الأسئلة: 2');
    expect(prompt).toContain('متوسط');
  });
});

describe('parseModelQuestions', () => {
  it('turns a clean answer into questions the exam screen can take', () => {
    const raw = JSON.stringify({ questions: [question(1), question(2, 2)] });
    const out = parseModelQuestions(raw, 2);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({
      type: 'mcq',
      question: 'سؤال رقم 1 عن الدرس',
      mark: 1,
      order: 1,
      choices: [
        { text: 'اختيار أ 1', isCorrect: true, order: 1 },
        { text: 'اختيار ب 1', isCorrect: false, order: 2 },
        { text: 'اختيار ج 1', isCorrect: false, order: 3 },
        { text: 'اختيار د 1', isCorrect: false, order: 4 },
      ],
    });
    expect(out[1].choices[2].isCorrect).toBe(true);
    expect(out[1].order).toBe(2);
  });

  it('accepts a bare array too', () => {
    expect(parseModelQuestions(JSON.stringify([question(1)]), 1)).toHaveLength(1);
  });

  it('refuses a count that is not what the teacher asked for', () => {
    const raw = JSON.stringify({ questions: [question(1)] });
    expect(() => parseModelQuestions(raw, 3)).toThrow(/expected 3/);
  });

  it('refuses a question with two right answers', () => {
    const q = question(1);
    q.choices[1].isCorrect = true;
    expect(() => parseModelQuestions(JSON.stringify({ questions: [q] }), 1)).toThrow(/correct answers/);
  });

  it('refuses a question with no right answer', () => {
    const q = question(1);
    q.choices[0].isCorrect = false;
    expect(() => parseModelQuestions(JSON.stringify({ questions: [q] }), 1)).toThrow(/correct answers/);
  });

  it('refuses three choices, an empty choice and a repeated choice', () => {
    const three = question(1);
    three.choices = three.choices.slice(0, 3);
    expect(() => parseModelQuestions(JSON.stringify({ questions: [three] }), 1)).toThrow(/choices/);

    const empty = question(1);
    empty.choices[2].text = '  ';
    expect(() => parseModelQuestions(JSON.stringify({ questions: [empty] }), 1)).toThrow(/empty choice/);

    const twice = question(1);
    twice.choices[1].text = twice.choices[0].text;
    expect(() => parseModelQuestions(JSON.stringify({ questions: [twice] }), 1)).toThrow(/repeats/);
  });

  it('refuses something that is not JSON at all', () => {
    expect(() => parseModelQuestions('آسف مقدرتش', 1)).toThrow(/JSON/);
  });
});

describe('ExamAiLimiter', () => {
  it('allows 15 a minute for one teacher and refuses the sixteenth', () => {
    const limiter = new ExamAiLimiter();
    for (let i = 0; i < ExamAiLimiter.PER_MINUTE; i++) limiter.take(7, 1_000);
    expect(() => limiter.take(7, 1_000)).toThrow(HttpException);
  });

  it('opens again after the minute passes', () => {
    const limiter = new ExamAiLimiter();
    for (let i = 0; i < ExamAiLimiter.PER_MINUTE; i++) limiter.take(7, 1_000);
    expect(() => limiter.take(7, 61_000)).not.toThrow();
  });

  it('keeps one teacher from spending another teacher minute', () => {
    const limiter = new ExamAiLimiter();
    for (let i = 0; i < ExamAiLimiter.PER_MINUTE; i++) limiter.take(7, 1_000);
    expect(() => limiter.take(8, 1_000)).not.toThrow();
  });

  it('stops at 500 a day and starts over the next day', () => {
    const limiter = new ExamAiLimiter();
    const day = Date.UTC(2026, 11, 5, 9, 0, 0);
    for (let i = 0; i < ExamAiLimiter.PER_DAY; i++) limiter.take(7, day + i * 60_000);
    expect(() => limiter.take(7, day + ExamAiLimiter.PER_DAY * 60_000)).toThrow(HttpException);
    expect(() => limiter.take(7, day + 24 * 60 * 60_000)).not.toThrow();
  });
});

describe('selectWriter', () => {
  const writer = (text: string): ExamWriter => ({ generateJson: jest.fn().mockResolvedValue(text) });

  it('uses the provider named in the environment, and anthropic when nothing is named', () => {
    const gemini = writer('a');
    const anthropic = writer('b');
    expect(selectWriter(undefined, { gemini, anthropic })).toBe(anthropic);
    expect(selectWriter('Gemini', { gemini, anthropic })).toBe(gemini);
    expect(selectWriter('anthropic', { gemini, anthropic })).toBe(anthropic);
  });

  it('answers a clear error on use when the named provider does not exist', async () => {
    const picked = selectWriter('openai', { gemini: writer('a') });
    await expect(picked.generateJson('x')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe('ExamAiService', () => {
  const gemini = (text: string) => ({ generateJson: jest.fn().mockResolvedValue(text) }) as unknown as ExamWriter;

  it('returns the questions and what is left of the limits', async () => {
    const service = new ExamAiService(gemini(JSON.stringify({ questions: [question(1), question(2)] })));
    const out = await service.generate(3, dto);
    expect(out.questions).toHaveLength(2);
    expect(out.remaining.leftThisMinute).toBe(ExamAiLimiter.PER_MINUTE - 1);
    expect(out.remaining.leftToday).toBe(ExamAiLimiter.PER_DAY - 1);
  });

  it('turns a broken answer into a clear error, not a half-made exam', async () => {
    const service = new ExamAiService(gemini('{"questions":[]}'));
    await expect(service.generate(3, dto)).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('stops a teacher who is over the minute limit before calling the model', async () => {
    const client = { generateJson: jest.fn().mockResolvedValue(JSON.stringify({ questions: [question(1)] })) };
    const service = new ExamAiService(client as unknown as ExamWriter);
    for (let i = 0; i < ExamAiLimiter.PER_MINUTE; i++) await service.generate(9, { ...dto, count: 1 });
    await expect(service.generate(9, { ...dto, count: 1 })).rejects.toBeInstanceOf(HttpException);
    expect(client.generateJson).toHaveBeenCalledTimes(ExamAiLimiter.PER_MINUTE);
  });
});
