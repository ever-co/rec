import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { UserService } from './user.service';

/** The first sweep comes soon after the start, so a process that restarts often sweeps too. */
export const ACCOUNT_DELETION_FIRST_SWEEP_MS = 60 * 1000;

/** How often the expired account deletion marks are cleared after that. */
export const ACCOUNT_DELETION_SWEEP_MS = 3600 * 1000;

/**
 * Clears the expired account deletion marks (`AccountDeletionMarks.sweep`) a minute after the start
 * and then every hour, in every API process and whether or not the Ever Platform connection is
 * loaded. An expired mark no longer counts; this only keeps the ids of deleted accounts from
 * staying in the database. A mark removed twice, or renewed meanwhile, is fine.
 */
@Injectable()
export class AccountDeletionSweepService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(AccountDeletionSweepService.name);
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(private readonly userService: UserService) {}

  onApplicationBootstrap(): void {
    this.schedule(ACCOUNT_DELETION_FIRST_SWEEP_MS);
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(delayMs: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(async () => {
      await this.sweep();
      this.schedule(ACCOUNT_DELETION_SWEEP_MS);
    }, delayMs);
    this.timer.unref?.();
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
