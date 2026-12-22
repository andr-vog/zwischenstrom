import { useCallback, useEffect, useRef, useState } from 'react';
import {
  appendSample,
  RESUME_WITHIN_MS,
  type TripLog,
  type TripSample,
} from '../../shared/tripLog';
import { mergeSegments, segmentsFromLog } from '../../shared/segmentModel';
import type { DrivenSegment, LiveSocReading, RoutePlanResponse } from '../../shared/types';
import type { Fix } from '../../shared/tracking';
import { uploadTripLogApi } from './apiClient';
import { loadPendingSegments, loadTripLog, savePendingSegments, saveTripLog } from './storage';

export interface RecorderVehicle {
  vehicleId: string;
  capacityKwh: number;
  bikeRackMounted: boolean;
}

/** Sends a finished, not yet stored recording to the server; keeps it for a retry otherwise. */
export async function flushTripLog(): Promise<void> {
  const log = loadTripLog();
  if (!log?.endedAt || log.uploadedAt || log.samples.length === 0) return;
  if (await uploadTripLogApi(log)) {
    const current = loadTripLog();
    if (current?.id === log.id) saveTripLog({ ...current, uploadedAt: new Date().toISOString() });
  }
}

/** Continues an interrupted recording of the same car, otherwise starts a new one. */
export function beginTripLog(vehicle: RecorderVehicle, now = Date.now()): TripLog {
  const last = loadTripLog();
  const lastT = last?.samples.at(-1)?.t ?? Date.parse(last?.startedAt ?? '');
  if (
    last &&
    !last.endedAt &&
    last.vehicleId === vehicle.vehicleId &&
    now - lastT < RESUME_WITHIN_MS
  )
    return last;
  if (last && !last.endedAt)
    saveTripLog({ ...last, endedAt: new Date(lastT || now).toISOString() });
  // A drive that ended without closing the live view: keep what it can teach.
  if (last && !last.segmentsTaken)
    savePendingSegments(mergeSegments(loadPendingSegments(), segmentsFromLog(last)));
  void flushTripLog();
  const log: TripLog = {
    id: `trip-${now}-${Math.random().toString(36).slice(2, 8)}`,
    ...vehicle,
    startedAt: new Date(now).toISOString(),
    samples: [],
  };
  saveTripLog(log);
  return log;
}

/**
 * Learning segments of the finished recording and of earlier interrupted ones, each handed
 * out once; the caller adds them to the synced profile.
 */
export function takeTripSegments(): DrivenSegment[] {
  const log = loadTripLog();
  let fresh: DrivenSegment[] = [];
  if (log?.endedAt && !log.segmentsTaken) {
    fresh = segmentsFromLog(log);
    saveTripLog({ ...log, segmentsTaken: true });
  }
  const pending = loadPendingSegments();
  if (pending.length) savePendingSegments([]);
  return mergeSegments(pending, fresh);
}

export function endTripLog(): void {
  const log = loadTripLog();
  if (log && !log.endedAt) saveTripLog({ ...log, endedAt: new Date().toISOString() });
  void flushTripLog();
}

interface RecorderInput {
  plan: RoutePlanResponse;
  vehicle: RecorderVehicle;
  fix: Fix | null;
  km: number;
  offRoute: boolean;
  /** Fresh live reading, or null. */
  reading: LiveSocReading | null;
  /** Model energy for the stretch between two samples (added in the segment model step). */
  model?: (prev: TripSample, next: TripSample) => TripSample['e'];
}

/**
 * Records the drive while the live view is open: a position sample every 30 s or 0.5 km, and
 * every new battery reading. The log survives reloads and is uploaded when the drive ends.
 */
export function useTripRecorder({
  plan,
  vehicle,
  fix,
  km,
  offRoute,
  reading,
  model,
}: RecorderInput) {
  const log = useRef<TripLog | null>(null);
  const [counts, setCounts] = useState({ samples: 0, readings: 0 });
  const latest = useRef({ plan, fix, km, offRoute, reading, model });
  latest.current = { plan, fix, km, offRoute, reading, model };

  const add = useCallback((sample: TripSample) => {
    const current = log.current;
    if (!current) return;
    const prev = current.samples.at(-1);
    const next = appendSample(current, sample);
    if (next === current) return;
    const added = next.samples.at(-1);
    if (added === sample && prev && latest.current.model) {
      const e = latest.current.model(prev, sample);
      if (e) next.samples[next.samples.length - 1] = { ...sample, e };
    }
    log.current = next;
    saveTripLog(next);
    setCounts({
      samples: next.samples.length,
      readings: next.samples.filter((s) => s.socPct !== null).length,
    });
  }, []);

  const { vehicleId, capacityKwh, bikeRackMounted } = vehicle;
  useEffect(() => {
    log.current = beginTripLog({ vehicleId, capacityKwh, bikeRackMounted });
    setCounts({
      samples: log.current.samples.length,
      readings: log.current.samples.filter((s) => s.socPct !== null).length,
    });
  }, [vehicleId, capacityKwh, bikeRackMounted]);

  const base = useCallback((t: number): TripSample | null => {
    const { plan: p, fix: f, km: k, offRoute: off, reading: r } = latest.current;
    const lat = f?.lat ?? r?.lat;
    const lng = f?.lng ?? r?.lng;
    if (lat === undefined || lng === undefined) return null;
    return {
      t,
      lat,
      lng,
      planId: p.computedAt,
      km: f && !off ? k : null,
      speedKmh: f?.speedKmh ?? r?.speedKmh ?? null,
      socPct: null,
      tempC: typeof r?.ambientTempC === 'number' ? r.ambientTempC : null,
    };
  }, []);

  const fixTime = fix?.time;
  useEffect(() => {
    if (fixTime === undefined) return;
    const sample = base(fixTime);
    if (sample) add(sample);
  }, [fixTime, base, add]);

  const readingTime = reading?.updatedAt;
  useEffect(() => {
    const r = latest.current.reading;
    if (!readingTime || !r) return;
    const sample = base(Date.parse(readingTime));
    if (sample) add({ ...sample, socPct: r.socPct, charging: r.isCharging === true });
  }, [readingTime, base, add]);

  /** A battery level typed in by the driver, taken as of now. */
  const recordSoc = useCallback(
    (socPct: number) => {
      const sample = base(Date.now());
      if (sample) add({ ...sample, socPct });
    },
    [base, add],
  );

  return { ...counts, recordSoc };
}
