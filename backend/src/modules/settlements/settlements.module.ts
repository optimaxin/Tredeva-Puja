import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { TemplesDataModule } from '../temples/temples-data.module.js';
import { SettlementsDataModule } from './settlements-data.module.js';
import { SettlementsController, TemplesLookupController } from './settlements.controller.js';
import { SettlementsService } from './settlements.service.js';

/** Per-temple settlement reports and CSV export (`temples.settlement`), plus the read-only temple lookup for filters. */
@Module({
  imports: [SettlementsDataModule, TemplesDataModule, AuthModule],
  controllers: [SettlementsController, TemplesLookupController],
  providers: [SettlementsService],
})
export class SettlementsModule {}
