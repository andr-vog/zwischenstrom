import { describe, expect, it, vi } from 'vitest';
import { ApiError, retryUnreachable, UNREACHABLE_MESSAGE } from '../src/lib/apiClient';

const lost = () => Promise.reject(new ApiError(UNREACHABLE_MESSAGE, 0));
const signal = new AbortController().signal;

describe('retryUnreachable', () => {
  it('asks a second time when there was no answer', async () => {
    const answer = new Response('{}');
    const request = vi.fn().mockImplementationOnce(lost).mockResolvedValueOnce(answer);
    await expect(retryUnreachable(request, signal, 0)).resolves.toBe(answer);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('gives up after the second try', async () => {
    const request = vi.fn(lost);
    await expect(retryUnreachable(request, signal, 0)).rejects.toThrow(UNREACHABLE_MESSAGE);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('does not repeat after other errors or a cancel', async () => {
    const refused = vi.fn(() => Promise.reject(new ApiError('Anmeldung abgelaufen.', 401)));
    await expect(retryUnreachable(refused, signal, 0)).rejects.toThrow('Anmeldung');
    expect(refused).toHaveBeenCalledTimes(1);

    const cancelled = new AbortController();
    cancelled.abort();
    const request = vi.fn(lost);
    await expect(retryUnreachable(request, cancelled.signal, 0)).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(1);
  });
});
