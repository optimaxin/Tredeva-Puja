import { Module } from '@nestjs/common';
import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';
import { ShutdownDrain } from './shutdown-drain.js';

@Module({ controllers: [HealthController], providers: [HealthService, ShutdownDrain] })
export class HealthModule {}
