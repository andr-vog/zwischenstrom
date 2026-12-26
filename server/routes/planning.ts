import { Hono } from 'hono';
import type { RoutePlanRequest } from '../../shared/types.js';
import { validateRoutePlanRequest } from '../validation.js';
import type { AppEnv } from '../environment.js';
import { planTrip, NoRouteError } from '../planning/plan.js';
import type { PlanningProviders } from '../planning/providers.js';
import { RoutingUnavailableError } from '../lib/routingErrors.js';
export function registerPlanning(app: Hono, getEnv: () => AppEnv, providers: PlanningProviders) {
  app.post('/api/route/plan', async (c) => {
    try {
      const body: unknown = await c.req.json().catch(() => null);
      const validationError = validateRoutePlanRequest(body);
      if (validationError) {
        return c.json({ error: validationError }, 400);
      }
      const req = body as RoutePlanRequest;
      const env = getEnv();
      const effectiveEnv: AppEnv = env.ECONTROL_REFERER
        ? env
        : { ...env, ECONTROL_REFERER: new URL(c.req.url).origin };
      return c.json(await planTrip(req, effectiveEnv, providers));
    } catch (err) {
      if (err instanceof NoRouteError) return c.json({ error: err.message }, 422);
      // 503 rather than 502: some proxies replace the body of a 502 with their own page.
      if (err instanceof RoutingUnavailableError) return c.json({ error: err.message }, 503);
      throw err;
    }
  });
}
