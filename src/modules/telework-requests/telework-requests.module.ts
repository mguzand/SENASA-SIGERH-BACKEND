import { Module, OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { AreaManagerModule } from '../area-manager/area-manager.module';
import { Components } from '../components/entities/components.entity';
import { Employee } from '../employees/entities/employee.entity';
import { TeleworkRequest } from './entities/telework-request.entity';
import { TeleworkRequestsController } from './telework-requests.controller';
import { TeleworkRequestsService } from './telework-requests.service';
import { Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { CommonModule } from '../../common/common.module';
import { TeleworkReport } from './entities/telework-report.entity';
import { TeleworkReportUploadLink } from './entities/telework-report-upload-link.entity';
import { RequestAdvanceAuthorizationsModule } from '../request-advance-authorizations/request-advance-authorizations.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      TeleworkRequest,
      TeleworkReport,
      TeleworkReportUploadLink,
      Employee,
      Components,
    ]),
    AreaManagerModule,
    CommonModule,
    RequestAdvanceAuthorizationsModule,
  ],
  controllers: [TeleworkRequestsController],
  providers: [TeleworkRequestsService],
  exports: [TypeOrmModule],
})
export class TeleworkRequestsModule implements OnModuleInit {
  constructor(
    @InjectRepository(Components)
    private readonly components: Repository<Components>,
    private readonly config: ConfigService,
  ) {}
  async onModuleInit() {
    const systemId = this.config.get<string>(
      'DEFAULT_SYSTEM_ID',
      '6816a2e5-085a-4d96-8a36-a8546d886051',
    );
    if (
      await this.components.findOne({
        where: { system_id: systemId, description: 'Teletrabajo' },
      })
    )
      return;
    const last = await this.components.findOne({
      where: { system_id: systemId },
      order: { orden: 'DESC' },
    });
    await this.components.save(
      this.components.create({
        description: 'Teletrabajo',
        system_id: systemId,
        orden: Number(last?.orden || 0) + 1,
        visible: true,
      }),
    );
  }
}
