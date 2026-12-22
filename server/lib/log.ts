/** Structured JSON logs (Workers observability and `docker logs` both parse them). */
export function logEvent(
  level: 'info' | 'warn' | 'error',
  event: string,
  data: Record<string, unknown> = {},
): void {
  const line = JSON.stringify({ level, event, ...data });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export function errorName(err: unknown): string {
  return err instanceof Error ? err.name : typeof err;
}
