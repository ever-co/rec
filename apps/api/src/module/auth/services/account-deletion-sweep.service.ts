import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { AuthOrchestratorService } from './auth-orchestrator.service';
import { UserService } from './user.service';

/** The first sweep comes soon after the start, so a process that restarts often sweeps too. */
export const ACCOUNT_DELETION_FIRST_SWEEP_MS = 60 * 1000;

/** How often it runs after that. */
export const ACCOUNT_DELETION_SWEEP_MS = 3600 * 1000;

/**
 * Finishes the account deletions that were left open, and clears the marks of those that are over
 * (`AccountDeletionMarks.sweep`): a minute after the start and then every hour, in every API process
 * and whether or not the Ever Platform connection is loaded. Nobody else can finish a deletion once
 * the sign-in account is gone: its owner can no longer sign in.
 */
@Injectable()
export class AccountDeletionSweepService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(AccountDeletionSweepService.name);
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(
    private readonly userService: UserService,
    private readonly orchestrator: AuthOrchestratorService,
  ) {}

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
      await this.userService.sweepDeletionMarks((uid) =>
        this.orchestrator.finishDeletion(uid),
      );
    } catch (error) {
      this.logger.warn('The account deletion marks were not swept', error);
    }
  }
}
