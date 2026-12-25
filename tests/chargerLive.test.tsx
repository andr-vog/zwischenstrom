import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { addHistorySample, emptyHistory } from '../shared/chargerHistory';
import { AvailabilityLine, findHistory, TypicalLoadView } from '../src/components/ChargerLive';

const status = {
  total: 8,
  available: 5,
  occupied: 2,
  outOfService: 1,
  unknown: 0,
  updatedAt: '2026-12-25T15:30:00Z',
  source: 'mobidata-bw' as const,
};

describe('live status in the stop card', () => {
  it('names count, defects, age and source', () => {
    const html = renderToStaticMarkup(<AvailabilityLine status={status} />);
    for (const text of ['5 von 8 frei', '1 defekt', 'Stand', 'MobiData BW'])
      expect(html).toContain(text);
    expect(html).not.toContain('Ältere Daten');
    expect(
      renderToStaticMarkup(<AvailabilityLine status={{ ...status, stale: true }} />),
    ).toContain('Ältere Daten');
  });

  it('shows the typical load or says that data is still missing', () => {
    let h = emptyHistory({ stationId: 'osm-1', name: 'X', lat: 49, lng: 9 }, status.updatedAt);
    const arrival = Date.parse('2027-01-08T16:20:00Z');
    expect(renderToStaticMarkup(<TypicalLoadView history={h} arrivalMs={arrival} />)).toContain(
      'noch zu wenig Daten',
    );
    for (const m of ['00', '15', '30', '45'])
      h = addHistorySample(h, { ...status, updatedAt: `2026-12-25T16:${m}:00Z` });
    const html = renderToStaticMarkup(<TypicalLoadView history={h} arrivalMs={arrival} />);
    expect(html).toContain('Freitag 17–18 Uhr');
    expect(html).toContain('29 %');
    expect(findHistory([h], { id: 'tomtom-9', lat: 49.0003, lng: 9 })).toBe(h);
    expect(findHistory([h], { id: 'tomtom-9', lat: 49.01, lng: 9 })).toBeUndefined();
  });
});
