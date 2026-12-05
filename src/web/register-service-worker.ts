const RECHECK_MS = 2_000;

/** Runs `proceed` only when no user work would be lost; `blocked` fires once if work is open, and the gate keeps checking. */
export class ReloadGate {
  private requested = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly hasWork: () => boolean,
    private readonly reload: () => void,
    private readonly recheckMs = RECHECK_MS,
    private readonly blocked: () => void = () => undefined,
  ) {}

  request(): void {
    if (this.requested) return;
    this.requested = true;
    this.attempt();
  }

  private attempt(): void {
    if (this.hasWork()) {
      if (this.timer === null) this.blocked();
      this.timer ??= setInterval(() => this.attempt(), this.recheckMs);
      return;
    }
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.reload();
  }
}

export interface UpdateNotice {
  panel: HTMLElement;
  button: HTMLButtonElement;
}

interface UpdateWatch {
  container: ServiceWorkerContainer;
  registering: Promise<ServiceWorkerRegistration>;
  hasWork: () => boolean;
  reload: () => void;
  notice: UpdateNotice;
  recheckMs?: number;
}

/**
 * A new build is activated as soon as it is installed, and the page reloads onto it, unless the user has images, boxes
 * or text open: then the build waits, a notice offers the reload, and the swap happens by itself once the work is gone.
 * The waiting worker asks every open page whether it is idle before taking over; a page that answers busy keeps the
 * build waiting and the asker retries. Each release and each takeover gets its own gate, and the first takeover of a
 * page that started with no controller is not an update.
 */
export function watchUpdates({ container, registering, hasWork, reload, notice, recheckMs = RECHECK_MS }: UpdateWatch): void {
  const showNotice = (): void => { notice.panel.hidden = false; };
  let forced = false;
  let controlled = container.controller !== null;
  container.addEventListener('message', (event: MessageEvent) => {
    if (event.data === 'idle?') event.ports[0]?.postMessage(forced || !hasWork() ? 'idle' : 'busy');
  });
  container.addEventListener('controllerchange', () => {
    if (!controlled) {
      controlled = true;
      return;
    }
    if (forced) reload();
    else new ReloadGate(hasWork, reload, recheckMs, showNotice).request();
  });
  void registering.then((registration) => {
    const askToActivate = (): void => registration.waiting?.postMessage('activate');
    const offerUpdate = (): void => new ReloadGate(hasWork, askToActivate, recheckMs, showNotice).request();
    if (registration.waiting) offerUpdate();
    const offerWhenInstalled = (installing: ServiceWorker | null): void => {
      installing?.addEventListener('statechange', () => {
        if (installing.state === 'installed' && container.controller) offerUpdate();
      });
    };
    offerWhenInstalled(registration.installing);
    registration.addEventListener('updatefound', () => offerWhenInstalled(registration.installing));
    container.addEventListener('message', (event: MessageEvent) => {
      if (event.data !== 'update-busy') return;
      const asked = registration.waiting;
      setTimeout(() => { if (registration.waiting === asked) askToActivate(); }, recheckMs);
    });
    notice.button.addEventListener('click', () => {
      forced = true;
      if (registration.waiting) askToActivate();
      else reload();
    });
  }).catch(() => undefined);
}

export function registerServiceWorker(hasWork: () => boolean, notice: UpdateNotice): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const registering = navigator.serviceWorker.register('/sw.js');
  watchUpdates({ container: navigator.serviceWorker, registering, hasWork, reload: () => window.location.reload(), notice });
  void registering.then((registration) => {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void registration.update().catch(() => undefined);
    });
  }).catch(() => undefined);
}
