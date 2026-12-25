/** Longer than a phone needs to fetch the new files. */
const GIVE_UP_MS = 20_000;

/**
 * Reloads the page with the version the server has now. A plain reload would show the old one
 * from the service worker, which otherwise keeps it until the user agrees (see UpdatePrompt).
 */
export async function reloadWithNewVersion(): Promise<void> {
  const done = () => window.location.reload();
  const registration = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
  if (!registration) return done();
  navigator.serviceWorker.addEventListener('controllerchange', done, { once: true });
  setTimeout(done, GIVE_UP_MS);
  const activate = (worker: ServiceWorker) => {
    if (worker.state === 'installed') worker.postMessage({ type: 'SKIP_WAITING' });
  };
  await registration.update().catch(() => undefined);
  const next = registration.waiting ?? registration.installing;
  if (!next) return done();
  activate(next);
  next.addEventListener('statechange', () => activate(next));
}
