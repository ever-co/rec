import { ConsoleLogger, LogLevel } from '@nestjs/common';
import { withoutRequest } from './without-request';

/**
 * Nest's console logger, which prints an error, or each error of a list, without the HTTP request
 * it came from (see {@link withoutRequest}). Nest logs with it every exception that nothing
 * caught, whichever library threw it.
 */
export class AppLogger extends ConsoleLogger {
  protected stringifyMessage(message: unknown, logLevel: LogLevel) {
    for (const part of [message].flat()) {
      if (part instanceof Error) withoutRequest(part);
    }
    return super.stringifyMessage(message, logLevel);
  }
}
