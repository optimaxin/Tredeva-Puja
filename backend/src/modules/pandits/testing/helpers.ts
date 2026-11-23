import { HttpException } from '@nestjs/common';

/** The `code` of the HttpException a promise rejects with, or NO_ERROR. */
export async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpException) return (e.getResponse() as { code: string }).code;
    throw e;
  }
  return 'NO_ERROR';
}

export async function errorOf(p: Promise<unknown>): Promise<{ code: string; details?: unknown }> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpException) return e.getResponse() as { code: string; details?: unknown };
    throw e;
  }
  throw new Error('expected the promise to reject');
}
