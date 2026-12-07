import {
  BadGatewayException,
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EXAM_WRITER, ExamWriterTimeout } from './exam-writer';
import type { ExamWriter } from './exam-writer';
import { ExamAiLimiter } from './exam-ai.limits';
import { buildExamPrompt, parseModelQuestions, sameQuestion } from './exam-ai.prompt';
import type { DraftQuestion } from './exam-ai.prompt';
import {
  assessText,
  maxChunks,
  normalizeArabic,
  parsePages,
  pdfOutline,
  pdfToText,
  splitSource,
  tidyText,
} from './pdf-text';
import { EXAM_QUESTION_TYPES, GenerateExamDto } from './dtos/generate-exam.dto';
import type { ExamQuestionType } from './dtos/generate-exam.dto';

// How many questions one model call is asked for. A call that asks for ten questions on a long
// lesson can run past the function's time limit, so a bigger exam is written as a few calls in
// parallel and the answers are joined. Five keeps each call well inside the limit.
export const QUESTIONS_PER_CALL = 5;

export interface GeneratedExam {
  questions: DraftQuestion[];
  // True when the lesson was longer than the model can take and the end was dropped.
  truncated: boolean;
  remaining: { leftToday: number; leftForEveryoneToday: number };
  // The pages the questions came from, when the teacher picked some ("2,3,4").
  pagesUsed?: string;
}

@Injectable()
export class ExamAiService {
  private readonly limiter = new ExamAiLimiter();

  constructor(@Inject(EXAM_WRITER) private readonly writer: ExamWriter) {}

  // Write the exam the teacher described. Nothing is saved here: he gets the questions back,
  // edits them on screen, and only then the existing create-exam flow stores them.
  async outline(file?: Express.Multer.File) {
    if (!file?.path) throw new BadRequestException('ارفع ملف PDF');
    try {
      return await pdfOutline(file.path);
    } catch (e) {
      console.error('[exam-ai] could not read the PDF', e);
      throw new BadRequestException('مش قادر أقرا الملف ده. جرب PDF تاني');
    }
  }

  async generate(
    teacherId: number,
    dto: GenerateExamDto,
    file?: Express.Multer.File,
  ): Promise<GeneratedExam> {
    const startedAt = Date.now();
    const count = Number(dto.count);
    if (!Number.isInteger(count) || count < 1 || count > 30) {
      throw new BadRequestException('عدد الأسئلة لازم يكون من 1 لـ 30');
    }
    const type = dto.type;
    if (!EXAM_QUESTION_TYPES.includes(type)) {
      throw new BadRequestException('نوع الأسئلة مش معروف');
    }

    // The lesson itself: an uploaded PDF wins over pasted text.
    let pagesUsed: string | undefined;
    let source = tidyText(normalizeArabic(dto.sourceText ?? ''));
    if (file?.path) {
      try {
        const wanted = (dto.pages ?? '').trim();
        if (wanted) {
          let total: number;
          try {
            total = (await pdfOutline(file.path)).pages;
          } catch (e) {
            console.error('[exam-ai] could not read the PDF', e);
            throw new BadRequestException('مش قادر أقرا الملف ده. جرب PDF تاني');
          }
          let list: number[];
          try {
            list = parsePages(wanted, total);
          } catch {
            throw new BadRequestException(
              `الصفحات لازم تكون من 1 لـ ${total}، زي 2-7 أو 1,3-5`,
            );
          }
          pagesUsed = list.join(',');
          source = tidyText(await pdfToText(file.path, list));
        } else {
          source = tidyText(await pdfToText(file.path));
        }
      } catch (e) {
        console.error('[exam-ai] could not read the PDF', e);
        throw new BadRequestException('مش قادر أقرا الملف ده. جرب PDF تاني');
      }
      if (!source) {
        throw new BadRequestException(
          'الملف مش فيه نص مقروء. لو ده سكانر، اكتب المحتوى في الخانة بدل الملف',
        );
      }
    }

    if (source) {
      const quality = assessText(source);
      if (!quality.readable) {
        console.error('[exam-ai] lesson text refused', quality);
        throw new BadRequestException(
          file?.path
            ? 'الملف ده مش بيتقرا كنص (الحروف طالعة مقطّعة أو ملخبطة). جرّب نسخة تانية من الـ PDF، أو الصق نص الدرس في الخانة'
            : 'النص ده مش مفهوم. الصق نص الدرس بشكل سليم',
        );
      }
    }

    const topic = (dto.topic ?? '').trim();
    if (!source && topic.length < 3) {
      throw new BadRequestException(
        'ارفع ملف الدرس أو اكتب الموضوع اللي الامتحان عنه',
      );
    }

    // A long lesson is read in pieces, not cut: each piece gets its share of the questions.
    const all = splitSource(source);
    const limit = maxChunks();
    const droppedPieces = all.length > limit;
    // More pieces than the limit: keep evenly spaced ones so the whole lesson is still covered.
    const pieces = droppedPieces
      ? Array.from({ length: limit }, (_, i) => all[Math.floor((i * all.length) / limit)])
      : all;
    const left = this.limiter.take(teacherId);

    const promptFor = (
      piece: string | undefined,
      ask: number,
      focus: { part: number; of: number },
    ) =>
      buildExamPrompt({
        sourceText: piece || undefined,
        topic: piece ? undefined : topic,
        grade: dto.grade,
        note: dto.note,
        count: ask,
        type,
        difficulty: dto.difficulty,
        truncated: false,
        focus,
      });

    // Questions are shared across the pieces, and each call asks for at most 5 so none runs past
    // the function's time limit.
    const usedPieces = pieces.length ? pieces.slice(0, Math.min(pieces.length, count)) : [undefined];
    const calls: { piece: string | undefined; ask: number; focus: { part: number; of: number } }[] = [];
    usedPieces.forEach((piece, i) => {
      let share = Math.floor(count / usedPieces.length) + (i < count % usedPieces.length ? 1 : 0);
      const parts = Math.ceil(share / QUESTIONS_PER_CALL);
      for (let part = 1; share > 0; part++) {
        const ask = Math.min(QUESTIONS_PER_CALL, share);
        calls.push({ piece, ask, focus: { part, of: parts } });
        share -= ask;
      }
    });

    // A call that failed is kept with its reason: a model that ran past the deadline reads
    // differently to the teacher than a provider that refused.
    const answers = await Promise.all(
      calls.map(async ({ piece, ask, focus }) => {
        try {
          const text = await this.writer.generateJson(promptFor(piece, ask, focus));
          return { text, error: undefined as unknown };
        } catch (e) {
          console.error(`[exam-ai] a call for ${ask} questions failed`, e);
          return { text: null as string | null, error: e as unknown };
        }
      }),
    );

    const usable = answers
      .map((a) => a.text)
      .filter((a): a is string => typeof a === 'string' && !!a.trim());
    if (!usable.length) {
      // Every call ran out of time: saying "try again later" hides what he can change.
      const timedOut = answers.some((a) => a.error instanceof ExamWriterTimeout);
      throw new ServiceUnavailableException(
        timedOut
          ? 'التوليد خد وقت أطول من المسموح. جرب تاني، ولو الدرس طويل جرّب تقلّل عدد الأسئلة'
          : 'مش قادر أكتب الامتحان دلوقتي، جرب تاني بعد شوية',
      );
    }

    // Each answer is checked on its own, and the good questions are kept. A broken question is
    // dropped instead of failing the whole exam; only an answer with nothing usable is an error.
    const questions: DraftQuestion[] = [];
    for (const raw of usable) {
      try {
        for (const question of parseModelQuestions(raw, {
          count: count - questions.length,
          type,
        })) {
          if (questions.length >= count) break;
          // Two calls on the same text can write the same question; keep the first.
          if (questions.some((q) => sameQuestion(q.question, question.question))) continue;
          questions.push(question);
        }
      } catch (e) {
        console.error('[exam-ai] a model answer had no usable question', e);
      }
    }

    // Duplicates were dropped, so the exam may be short. One more call fills the gap, but only when
    // there is time left: the whole request must stay well inside the function's limit.
    if (questions.length && questions.length < count && Date.now() - startedAt < 22000) {
      const missing = Math.min(QUESTIONS_PER_CALL, count - questions.length);
      try {
        const extra = await this.writer.generateJson(
          buildExamPrompt({
            sourceText: pieces[0] || undefined,
            topic: pieces[0] ? undefined : topic,
            grade: dto.grade,
            note: dto.note,
            count: missing,
            type,
            difficulty: dto.difficulty,
            avoid: questions.map((q) => q.question),
          }),
        );
        for (const question of parseModelQuestions(extra, { count: missing, type })) {
          if (questions.length >= count) break;
          if (questions.some((q) => sameQuestion(q.question, question.question))) continue;
          questions.push(question);
        }
      } catch (e) {
        console.error('[exam-ai] the top-up call failed', e);
      }
    }

    if (!questions.length) {
      throw new BadGatewayException('الامتحان اللي طلع مش مظبوط. جرب تاني');
    }

    return { questions, truncated: droppedPieces, remaining: left, pagesUsed };
  }
}
