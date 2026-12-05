import { Module } from '@nestjs/common';
import { ExamAiController } from './exam-ai.controller';
import { ExamAiService } from './exam-ai.service';
import { GeminiClient } from './gemini.client';
import { EXAM_WRITER, selectWriter } from './exam-writer';

@Module({
  controllers: [ExamAiController],
  providers: [
    ExamAiService,
    GeminiClient,
    {
      // One line to change when another provider is added: it goes in the map below and
      // EXAM_AI_PROVIDER picks it.
      provide: EXAM_WRITER,
      inject: [GeminiClient],
      useFactory: (gemini: GeminiClient) => selectWriter(process.env.EXAM_AI_PROVIDER, { gemini }),
    },
  ],
})
export class ExamAiModule {}
