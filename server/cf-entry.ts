import { createApiApp, type AppEnv } from './app.js';

interface CfEnv extends AppEnv {
  ASSETS?: {
    fetch(request: Request): Promise<Response>;
  };
}

export default {
  async fetch(request: Request, env: CfEnv, ctx: unknown): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      const apiApp = createApiApp(() => env);
      return apiApp.fetch(request, env, ctx as never);
    }

    if (env.ASSETS) {
      const assetRes = await env.ASSETS.fetch(request);
      if (assetRes.status !== 404) {
        return assetRes;
      }
      return env.ASSETS.fetch(new Request(new URL('/index.html', request.url), request));
    }

    return new Response('Zwischenstrom API active. Build frontend assets first.', {
      status: 200,
    });
  },
};
