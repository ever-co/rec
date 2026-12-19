import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { UserService } from './user.service';

/** How often the expired account deletion marks are cleared. */
export const ACCOUNT_DELETION_SWEEP_MS = 3600 * 1000;

/**
 * Clears the expired account deletion marks (`AccountDeletionMarks.sweep`) every hour, in every API
 * process and whether or not the Ever Platform connection is loaded: nothing about a deleted
 * account is kept longer than its mark counts. A mark removed twice, or renewed meanwhile, is fine.
 */
@Injectable()
export class AccountDeletionSweepService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(AccountDeletionSweepService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly userService: UserService) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(
      () => void this.sweep(),
      ACCOUNT_DELETION_SWEEP_MS,
    );
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One sweep; a failed one is logged and left to the next. */
  async sweep(): Promise<void> {
    try {
      await this.userService.sweepDeletionMarks();
    } catch (error) {
      this.logger.warn(
        'Expired account deletion marks were not removed',
        error,
      );
    }
  }
}
