import { Module } from '@nestjs/common';
import { ExamAiController } from './exam-ai.controller';
import { ExamAiService } from './exam-ai.service';
import { GeminiClient } from './gemini.client';
import { AnthropicClient } from './anthropic.client';
import { EXAM_WRITER, selectWriter } from './exam-writer';

@Module({
  controllers: [ExamAiController],
  providers: [
    ExamAiService,
    GeminiClient,
    AnthropicClient,
    {
      // One line to change when another provider is added: it goes in the map below and
      // EXAM_AI_PROVIDER picks it. Nothing else in the app names a provider.
      provide: EXAM_WRITER,
      inject: [GeminiClient, AnthropicClient],
      useFactory: (gemini: GeminiClient, anthropic: AnthropicClient) =>
        selectWriter(process.env.EXAM_AI_PROVIDER, { gemini, anthropic }),
    },
  ],
})
export class ExamAiModule {}
