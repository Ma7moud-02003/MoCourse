import {
  BadGatewayException,
  BadRequestException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { EXAM_WRITER } from './exam-writer';
import type { ExamWriter } from './exam-writer';
import { ExamAiLimiter } from './exam-ai.limits';
import { buildExamPrompt, parseModelQuestions } from './exam-ai.prompt';
import type { DraftQuestion } from './exam-ai.prompt';
import { capSource, pdfToText, tidyText } from './pdf-text';
import { EXAM_QUESTION_TYPES, GenerateExamDto } from './dtos/generate-exam.dto';
import type { ExamQuestionType } from './dtos/generate-exam.dto';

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

    const raw = await this.writer.generateJson(
      buildExamPrompt({
        sourceText: capped.text || undefined,
        topic: capped.text ? undefined : topic,
        grade: dto.grade,
        note: dto.note,
        count,
        type,
        difficulty: dto.difficulty,
        truncated: capped.truncated,
      }),
    );

    try {
      const questions = parseModelQuestions(raw, { count, type });
      return { questions, truncated: capped.truncated, remaining: left };
    } catch (e) {
      // A question with two right answers or a missing choice is never shown as if it were fine.
      console.error('[exam-ai] the model answer did not fit the exam shape', e);
      throw new BadGatewayException('الامتحان اللي رجع مش مظبوط. جرب تاني');
    }
  }
}
