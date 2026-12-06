import { Module } from '@nestjs/common';
import { CommonModule } from 'src/common/common.module';
import { ExamAiController } from './exam-ai.controller';
import { ExamAiService } from './exam-ai.service';
import { GroqClient } from './groq.client';
import { WorkersAiClient } from './workers-ai.client';
import { EXAM_WRITER, configuredWriter, selectWriter } from './exam-writer';

@Module({
  // CommonModule is what supplies the auth guard this controller uses: without it Nest cannot
  // build the guard and the whole API refuses to start.
  imports: [CommonModule],
  controllers: [ExamAiController],
  providers: [
    ExamAiService,
    GroqClient,
    WorkersAiClient,
    {
      // One line to change when another provider is added: it goes in the map below and
      // EXAM_AI_PROVIDER picks it. Nothing else in the app names a provider.
      provide: EXAM_WRITER,
      inject: [GroqClient, WorkersAiClient],
      useFactory: (groq: GroqClient, workersAi: WorkersAiClient) =>
        selectWriter(configuredWriter(), { groq, 'workers-ai': workersAi }),
    },
  ],
})
export class ExamAiModule {}
