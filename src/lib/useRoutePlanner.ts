import { useEffect, useRef, useState } from 'react';
import type { RoutePlanRequest, RoutePlanResponse } from '../../shared/types';
import { keepChosenRoute, LatestRequest } from './planning';
import { apiFetch, readJson, retryUnreachable } from './apiClient';
import type { TripSession } from './tripSession';

export function useRoutePlanner(restored: TripSession | null = null) {
  const requests = useRef(new LatestRequest());
  const [plan, setPlan] = useState<RoutePlanResponse | null>(restored?.plan ?? null);
  // The route on screen when a response arrives, which may differ from the one at the request.
  const shownPlan = useRef(plan);
  shownPlan.current = plan;
  const [planning, setPlanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plannedInputs, setPlannedInputs] = useState(restored?.plannedInputs ?? '');
  const [adjustment, setAdjustment] = useState(restored?.adjustment ?? 0);
  useEffect(() => () => requests.current.cancel(), []);

  function cancel() {
    requests.current.cancel();
    setPlanning(false);
    setError(null);
  }

  async function calculate(payload: RoutePlanRequest, inputs: string) {
    const signal = requests.current.start();
    setPlanning(true);
    setError(null);
    let timeout = AbortSignal.timeout(90000);
    const request = () => {
      timeout = AbortSignal.timeout(90000);
      return apiFetch('/api/route/plan', {
        signal: AbortSignal.any([signal, timeout]),
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    };
    try {
      const response = await retryUnreachable(request, signal);
      const data = await readJson<RoutePlanResponse & { error?: string }>(response);
      if (signal.aborted) return;
      if (data.error) throw new Error(data.error);
      if (
        !data.summary ||
        !Array.isArray(data.geometry) ||
        !Array.isArray(data.profile) ||
        !Array.isArray(data.chargingStops)
      )
        throw new Error('Unvollständige Routendaten.');
      const next = keepChosenRoute(shownPlan.current, data);
      setPlan(next);
      setPlannedInputs(inputs);
      setAdjustment(payload.vehicle.consumptionAdjustmentPct);
      return next;
    } catch (e) {
      if (signal.aborted) return;
      setError(
        timeout.aborted
          ? 'Zeitüberschreitung bei der Routenplanung.'
          : e instanceof Error
            ? e.message
            : 'Routenberechnung fehlgeschlagen.',
      );
      return null;
    } finally {
      if (!signal.aborted) setPlanning(false);
    }
  }
  return { plan, setPlan, planning, plannedInputs, adjustment, error, setError, cancel, calculate };
}
