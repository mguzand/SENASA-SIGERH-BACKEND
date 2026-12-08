import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Employee } from '../employees/entities/employee.entity';
import { RequestAdvanceAuthorization } from './entities/request-advance-authorization.entity';
import { RequestAdvanceAuthorizationsController } from './request-advance-authorizations.controller';
import { RequestAdvanceAuthorizationsService } from './request-advance-authorizations.service';
@Module({ imports: [TypeOrmModule.forFeature([RequestAdvanceAuthorization, Employee])], controllers: [RequestAdvanceAuthorizationsController], providers: [RequestAdvanceAuthorizationsService], exports: [RequestAdvanceAuthorizationsService] })
export class RequestAdvanceAuthorizationsModule {}
