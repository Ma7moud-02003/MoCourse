import { BadGatewayException, Inject, Injectable } from '@nestjs/common';
import { EXAM_WRITER } from './exam-writer';
import type { ExamWriter } from './exam-writer';
import { ExamAiLimiter } from './exam-ai.limits';
import { buildExamPrompt, parseModelQuestions } from './exam-ai.prompt';
import { GenerateExamDto } from './dtos/generate-exam.dto';

@Injectable()
export class ExamAiService {
  private readonly limiter = new ExamAiLimiter();

  constructor(@Inject(EXAM_WRITER) private readonly writer: ExamWriter) {}

  // Write the exam the teacher described. Nothing is saved here: he gets the questions back,
  // edits them on screen, and only then the existing create-exam flow stores them.
  async generate(teacherId: number, dto: GenerateExamDto) {
    const left = this.limiter.take(teacherId);
    const raw = await this.writer.generateJson(buildExamPrompt(dto));

    try {
      const questions = parseModelQuestions(raw, dto.count);
      return { questions, remaining: left };
    } catch {
      // A question with two right answers or a missing choice is never shown as if it were fine.
      throw new BadGatewayException('الامتحان اللي رجع مش مظبوط. جرب تاني');
    }
  }
}
