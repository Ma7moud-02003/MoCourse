import {
  BadGatewayException,
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EXAM_WRITER } from './exam-writer';
import type { ExamWriter } from './exam-writer';
import { ExamAiLimiter } from './exam-ai.limits';
import { buildExamPrompt, parseModelQuestions } from './exam-ai.prompt';
import type { DraftQuestion } from './exam-ai.prompt';
import { capSource, pdfToText, tidyText } from './pdf-text';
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
}

@Injectable()
export class ExamAiService {
  private readonly limiter = new ExamAiLimiter();

  constructor(@Inject(EXAM_WRITER) private readonly writer: ExamWriter) {}

  // Write the exam the teacher described. Nothing is saved here: he gets the questions back,
  // edits them on screen, and only then the existing create-exam flow stores them.
  async generate(
    teacherId: number,
    dto: GenerateExamDto,
    file?: Express.Multer.File,
  ): Promise<GeneratedExam> {
    const count = Number(dto.count);
    if (!Number.isInteger(count) || count < 1 || count > 30) {
      throw new BadRequestException('عدد الأسئلة لازم يكون من 1 لـ 30');
    }
    const type = dto.type;
    if (!EXAM_QUESTION_TYPES.includes(type)) {
      throw new BadRequestException('نوع الأسئلة مش معروف');
    }

    // The lesson itself: an uploaded PDF wins over pasted text.
    let source = tidyText(dto.sourceText ?? '');
    if (file?.path) {
      try {
        source = tidyText(await pdfToText(file.path));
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

    const topic = (dto.topic ?? '').trim();
    if (!source && topic.length < 3) {
      throw new BadRequestException(
        'ارفع ملف الدرس أو اكتب الموضوع اللي الامتحان عنه',
      );
    }

    const capped = capSource(source);
    const left = this.limiter.take(teacherId);

    const promptFor = (ask: number) =>
      buildExamPrompt({
        sourceText: capped.text || undefined,
        topic: capped.text ? undefined : topic,
        grade: dto.grade,
        note: dto.note,
        count: ask,
        type,
        difficulty: dto.difficulty,
        truncated: capped.truncated,
      });

    // Small exams are one call. Bigger ones are split so no single call has to write the whole
    // exam before the function's time limit runs out.
    const asks: number[] = [];
    for (let left = count; left > 0; left -= QUESTIONS_PER_CALL) {
      asks.push(Math.min(QUESTIONS_PER_CALL, left));
    }

    const answers = await Promise.all(
      asks.map(async (ask) => {
        try {
          return await this.writer.generateJson(promptFor(ask));
        } catch (e) {
          console.error(`[exam-ai] a call for ${ask} questions failed`, e);
          return null;
        }
      }),
    );

    const usable = answers.filter((a): a is string => typeof a === 'string' && !!a.trim());
    if (!usable.length) {
      throw new ServiceUnavailableException(
        'مش قادر أكتب الامتحان دلوقتي، جرب تاني بعد شوية',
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
          questions.push(question);
        }
      } catch (e) {
        console.error('[exam-ai] a model answer had no usable question', e);
      }
    }

    if (!questions.length) {
      throw new BadGatewayException('الامتحان اللي طلع مش مظبوط. جرب تاني');
    }

    return { questions, truncated: capped.truncated, remaining: left };
  }
}
