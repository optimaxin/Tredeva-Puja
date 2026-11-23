import { Logger } from '@nestjs/common';

// Keep unit test output readable: Nest's default logger is noisy and not under test.
Logger.overrideLogger(false);
