import { Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { CreateTeleworkRequestDto } from './dto/create-telework-request.dto';
import { ReviewTeleworkRequestDto } from './dto/review-telework-request.dto';
import { TeleworkRequestsService } from './telework-requests.service';
import { UploadTeleworkReportDto } from './dto/upload-telework-report.dto';
import { Public } from '../../common/decorators/public.decorator';

@Controller('telework-requests')
export class TeleworkRequestsController {
  constructor(private readonly service: TeleworkRequestsService) {}
  @Post() create(@Body() dto: CreateTeleworkRequestDto, @Req() req: any) {
    return this.service.create(dto, this.employeeId(req));
  }
  @Get('mine') mine(@Req() req: any) {
    return this.service.findMine(this.employeeId(req));
  }
  @Get('boss/inbox') bossInbox(@Req() req: any) {
    return this.service.findBossInbox(this.employeeId(req));
  }
  @Get('hr/inbox') hrInbox(@Req() req: any) {
    return this.service.findHrInbox(this.userId(req));
  }
  @Public()
  @Get('public-upload/:token')
  publicUploadInfo(@Param('token') token: string) {
    return this.service.publicUploadInfo(token);
  }
  @Public()
  @Post('public-upload/:token')
  publicUpload(
    @Param('token') token: string,
    @Body() dto: UploadTeleworkReportDto,
  ) {
    return this.service.publicUpload(token, dto);
  }
  @Patch(':id/boss-review') bossReview(
    @Param('id') id: string,
    @Body() dto: ReviewTeleworkRequestDto,
    @Req() req: any,
  ) {
    return this.service.bossReview(id, dto, this.employeeId(req));
  }
  @Patch(':id/hr-review') hrReview(
    @Param('id') id: string,
    @Body() dto: ReviewTeleworkRequestDto,
    @Req() req: any,
  ) {
    return this.service.hrReview(
      id,
      dto,
      this.employeeId(req),
      this.userId(req),
    );
  }
  @Post(':id/reports/:reportId/upload')
  uploadReport(
    @Param('id') id: string,
    @Param('reportId') reportId: string,
    @Body() dto: UploadTeleworkReportDto,
    @Req() req: any,
  ) {
    return this.service.uploadReport(id, reportId, dto, this.employeeId(req));
  }
  @Post(':id/reports/:reportId/email-link')
  emailUploadLink(
    @Param('id') id: string,
    @Param('reportId') reportId: string,
    @Req() req: any,
  ) {
    return this.service.emailUploadLink(id, reportId, this.employeeId(req));
  }
  @Get(':id') findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }
  private employeeId(req: any) {
    return (
      req.user?.employee_id ??
      req.user?.employeeId ??
      req.user?.employees?.id ??
      req.user?.employee?.id
    );
  }
  private userId(req: any) {
    return req.user?.id ?? req.user?.sub;
  }
}
