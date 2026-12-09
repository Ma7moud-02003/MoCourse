import { Body, Controller, Delete, Get, Headers, HttpCode, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Payload } from 'src/common/Decorators/payload.decorator';
import * as payloadType from 'src/utils/types/paylod.type';
import { PushService } from './push.service';
import { SubscribePushDto, UnsubscribePushDto } from './push.dto';

/**
 * Web push for the logged-in user's own devices.
 *
 * Nothing here takes a user id from the request: every route works on the caller's own rows only,
 * so one account can never subscribe or unsubscribe a device of another account.
 */
@Controller('api/push')
@UseGuards(AuthGuard)
export class PushController {
  constructor(private readonly push: PushService) {}

  /** The browser asks for the public key before it subscribes. enabled=false = push is off on the server. */
  @Get('key')
  key() {
    return this.push.publicKey();
  }

  /** The browser saved a subscription after the user allowed notifications. */
  @Post('subscribe')
  subscribe(
    @Body() dto: SubscribePushDto,
    @Payload() payload: payloadType.PayloadType,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.push.subscribe(payload.id, dto, userAgent);
  }

  /** The user turned notifications off on this device. */
  @Delete('subscribe')
  @HttpCode(200)
  unsubscribe(@Body() dto: UnsubscribePushDto, @Payload() payload: payloadType.PayloadType) {
    return this.push.unsubscribe(payload.id, dto.endpoint);
  }

  /** "جرّب إشعار": one notification to the caller's own devices, to prove the phone is connected. */
  @Post('test')
  @HttpCode(200)
  test(@Payload() payload: payloadType.PayloadType) {
    return this.push.sendTest(payload.id);
  }
}
