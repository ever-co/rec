import { format } from 'node:util';

/**
 * Collects what the code under test logs, through `console` or through Nest's `Logger`, as the text
 * a log would hold. Ends with `jest.restoreAllMocks()`.
 *
 * @returns reads the text collected so far
 */
export function captureLogs(): () => string {
  let text = '';
  for (const method of ['log', 'info', 'debug', 'warn', 'error'] as const) {
    jest.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      text += `${format(...args)}\n`;
    });
  }
  for (const stream of [process.stdout, process.stderr]) {
    jest
      .spyOn(stream, 'write')
      .mockImplementation((chunk: string | Uint8Array) => {
        text += Buffer.from(chunk as string).toString();
        return true;
      });
  }
  return () => text;
}
