import { Logger } from '@nestjs/common';
import {
  ACCOUNT_DELETION_FIRST_SWEEP_MS,
  ACCOUNT_DELETION_SWEEP_MS,
  AccountDeletionSweepService,
} from './account-deletion-sweep.service';

describe('the sweep of the expired account deletion marks', () => {
  const sweepDeletionMarks = jest.fn(async () => 0);
  let service: AccountDeletionSweepService;

  beforeEach(() => {
    jest.useFakeTimers();
    sweepDeletionMarks.mockReset().mockResolvedValue(0);
    service = new AccountDeletionSweepService({ sweepDeletionMarks } as any);
    service.onApplicationBootstrap();
  });

  afterEach(() => {
    service.onModuleDestroy();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('runs a minute after the start, then every hour, also after one that failed', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    await jest.advanceTimersByTimeAsync(ACCOUNT_DELETION_FIRST_SWEEP_MS - 1);
    expect(sweepDeletionMarks).not.toHaveBeenCalled();

    sweepDeletionMarks.mockRejectedValueOnce(new Error('database/unavailable'));
    await jest.advanceTimersByTimeAsync(1);
    expect(sweepDeletionMarks).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(2 * ACCOUNT_DELETION_SWEEP_MS);
    expect(sweepDeletionMarks).toHaveBeenCalledTimes(3);
  });

  it('stops with the application, also while a sweep runs', async () => {
    let finish!: () => void;
    sweepDeletionMarks.mockImplementationOnce(
      () => new Promise((resolve) => (finish = () => resolve(0))),
    );
    await jest.advanceTimersByTimeAsync(ACCOUNT_DELETION_FIRST_SWEEP_MS);
    service.onModuleDestroy();
    finish();

    await jest.advanceTimersByTimeAsync(3 * ACCOUNT_DELETION_SWEEP_MS);
    expect(sweepDeletionMarks).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });
});
