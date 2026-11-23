import type { ExecutionContext } from '@nestjs/common';

type AnyFn = (...args: never[]) => unknown;

/** Minimal ExecutionContext for guard/interceptor unit tests. */
export function httpContext(
  req: Record<string, unknown>,
  handler: AnyFn = () => undefined,
  cls: new (...args: never[]) => unknown = class Dummy {},
  res: Record<string, unknown> = {},
): ExecutionContext {
  return {
    getType: () => 'http',
    getHandler: () => handler,
    getClass: () => cls,
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as unknown as ExecutionContext;
}
