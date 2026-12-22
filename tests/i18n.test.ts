import { afterEach, describe, expect, it } from 'vitest';
import { formatDuration } from '../src/lib/exportRoute';
import { getLanguage, setLanguage, subscribeLanguage } from '../src/lib/i18n';

afterEach(() => {
  setLanguage('de');
});

describe('i18n language store (DE / EN)', () => {
  it('switches language, notifies subscribers, and localizes formatted durations', () => {
    expect(getLanguage()).toBe('de');
    expect(formatDuration(125)).toBe('2 Std 05 Min');

    let calls = 0;
    const unsub = subscribeLanguage(() => {
      calls += 1;
    });
    setLanguage('en');
    expect(getLanguage()).toBe('en');
    expect(calls).toBe(1);
    expect(formatDuration(125)).toBe('2h 05m');
    expect(formatDuration(28)).toBe('28 min');

    // Setting same language is a no-op
    setLanguage('en');
    expect(calls).toBe(1);
    unsub();
  });
});
