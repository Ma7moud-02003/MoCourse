import { IsIn, IsString, Length } from 'class-validator';

export const FEEDBACK_TYPES = ['complaint', 'suggestion'] as const;

export class SendFeedbackDto {
  @IsIn(FEEDBACK_TYPES)
  type!: (typeof FEEDBACK_TYPES)[number];

  @IsString()
  @Length(3, 150)
  subject!: string;

  @IsString()
  @Length(10, 2000)
  body!: string;
}

export class ReplyFeedbackDto {
  @IsString()
  @Length(1, 2000)
  reply!: string;
}

export class FeedbackStatusDto {
  @IsIn(['read', 'resolved'])
  status!: 'read' | 'resolved';
}
