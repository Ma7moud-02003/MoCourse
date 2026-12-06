import {
  Body,
  Controller,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ExamAiService } from './exam-ai.service';
import { GenerateExamDto } from './dtos/generate-exam.dto';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { Roles } from 'src/common/Decorators/role.decorator';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { Payload } from 'src/common/Decorators/payload.decorator';
import type { PayloadType } from 'src/utils/types/paylod.type';
import {
  BoundedTempUploadInterceptor,
  tempDiskStorage,
} from 'src/common/upload/temp-upload';
import { pdfMaxBytes } from 'src/common/upload/upload.config';

@Controller('api/exam-ai/')
export class ExamAiController {
  constructor(private readonly examAi: ExamAiService) {}

  // A teacher (or an admin) sends the lesson (a PDF or pasted text) and what he wants,
  // and gets the questions back to review. Same roles as creating an exam by hand.
  // The PDF is written to a temp file and deleted on every exit by the bounded-upload interceptor.
  @Roles(UserRoles.INSTRACTOR, UserRoles.ADMIN)
  @UseGuards(AuthGuard, Roleguard)
  @UseInterceptors(
    BoundedTempUploadInterceptor,
    FileInterceptor('file', {
      storage: tempDiskStorage,
      limits: {
        get fileSize() {
          return pdfMaxBytes();
        },
      },
    }),
  )
  @Post('generate')
  generate(
    @Payload() payload: PayloadType,
    @Body() body: GenerateExamDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.examAi.generate(payload.id, body, file);
  }

  // The page count and the lessons inside a PDF, so the teacher can pick which pages to use.
  // Nothing is generated and nothing counts against the daily limit.
  @Roles(UserRoles.INSTRACTOR, UserRoles.ADMIN)
  @UseGuards(AuthGuard, Roleguard)
  @UseInterceptors(
    BoundedTempUploadInterceptor,
    FileInterceptor('file', {
      storage: tempDiskStorage,
      limits: {
        get fileSize() {
          return pdfMaxBytes();
        },
      },
    }),
  )
  @Post('outline')
  outline(@UploadedFile() file?: Express.Multer.File) {
    return this.examAi.outline(file);
  }
}
