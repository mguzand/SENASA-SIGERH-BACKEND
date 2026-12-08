import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common';
import { CreateRequestAdvanceAuthorizationDto } from './dto/create-request-advance-authorization.dto';
import { AdvanceAuthorizationType } from './entities/request-advance-authorization.entity';
import { RequestAdvanceAuthorizationsService } from './request-advance-authorizations.service';
@Controller('request-advance-authorizations')
export class RequestAdvanceAuthorizationsController {
  constructor(private readonly service: RequestAdvanceAuthorizationsService) {}
  @Post('hr') create(@Body() dto: CreateRequestAdvanceAuthorizationDto, @Req() req: any) { return this.service.create(dto, this.employeeId(req)); }
  @Get('mine') mine(@Query('type') type: AdvanceAuthorizationType, @Req() req: any) { return this.service.mine(this.employeeId(req), type); }
  private employeeId(req: any) { return req.user?.employee_id ?? req.user?.employeeId ?? req.user?.employees?.id ?? req.user?.employee?.id; }
}
