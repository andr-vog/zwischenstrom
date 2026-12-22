import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LearnedModel } from '../src/components/TripReview';

describe('learned model in the trip review', () => {
  it('shows the factors once the model is active', () => {
    const html = renderToStaticMarkup(
      createElement(LearnedModel, {
        fit: {
          factors: { aero: 1.12, rolling: 0.95, hvac: 1.3 },
          segments: 9,
          km: 182.4,
          trips: 3,
          errorBeforePct: 9.4,
          errorAfterPct: 3.1,
        },
      }),
    );
    expect(html).toContain('Gelerntes Verbrauchsmodell');
    expect(html).toContain('Luftwiderstand ×1,12');
    expect(html).toContain('Heizung/Klima ×1,30');
    expect(html).toContain('182 km');
  });

  it('shows the progress while it is still learning', () => {
    const html = renderToStaticMarkup(
      createElement(LearnedModel, {
        fit: {
          factors: null,
          segments: 4,
          km: 55.7,
          trips: 1,
          errorBeforePct: 0,
          errorAfterPct: 0,
        },
      }),
    );
    expect(html).toContain('4/6');
    expect(html).toContain('56/100 km');
    expect(html).toContain('1/2 Fahrten');
  });
});
