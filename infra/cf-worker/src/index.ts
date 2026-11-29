import { handleRequest, type WorkerEnv } from './handler.js';

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    return handleRequest(request, env, {
      nowSec: () => Math.floor(Date.now() / 1000),
      cache: (caches as unknown as { default: Cache }).default,
      waitUntil: (p) => ctx.waitUntil(p),
    });
  },
};
