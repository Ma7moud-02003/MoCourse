import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ExamAiService } from './exam-ai.service';
import { GenerateExamDto } from './dtos/generate-exam.dto';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { Roles } from 'src/common/Decorators/role.decorator';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { Payload } from 'src/common/Decorators/payload.decorator';
import type { PayloadType } from 'src/utils/types/paylod.type';

@Controller('api/exam-ai/')
export class ExamAiController {
  constructor(private readonly examAi: ExamAiService) {}

  // A teacher (or an admin) describes the exam and gets the questions back to review.
  // Same roles as creating an exam by hand.
  @Roles(UserRoles.INSTRACTOR, UserRoles.ADMIN)
  @UseGuards(AuthGuard, Roleguard)
  @Post('generate')
  generate(@Payload() payload: PayloadType, @Body() body: GenerateExamDto) {
    return this.examAi.generate(payload.id, body);
  }
}
