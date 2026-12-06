import { Module } from '@nestjs/common';
import { ExamAiController } from './exam-ai.controller';
import { ExamAiService } from './exam-ai.service';
import { GroqClient } from './groq.client';
import { EXAM_WRITER, selectWriter } from './exam-writer';

@Module({
  controllers: [ExamAiController],
  providers: [
    ExamAiService,
    GroqClient,
    {
      // One line to change when another provider is added: it goes in the map below and
      // EXAM_AI_PROVIDER picks it. Nothing else in the app names a provider.
      provide: EXAM_WRITER,
      inject: [GroqClient],
      useFactory: (groq: GroqClient) =>
        selectWriter(process.env.EXAM_AI_PROVIDER, { groq }),
    },
  ],
})
export class ExamAiModule {}
