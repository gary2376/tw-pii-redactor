import '../ui/styles.css';
import { requiredElement } from '../ui/dom.ts';
import { initImageTool } from '../ui/image-tool.ts';
import { registerServiceWorker } from './register-service-worker.ts';
import { initShortcuts } from '../ui/shortcuts.ts';
import { initTabs } from '../ui/tabs.ts';
import { initTextTool } from '../ui/text-tool.ts';

const liveStatus = requiredElement<HTMLDivElement>('#live-status');
const announce = (message: string): void => {
  liveStatus.textContent = '';
  window.setTimeout(() => { liveStatus.textContent = message; }, 20);
};

initTabs();
requiredElement<HTMLSpanElement>('#app-version').textContent = `v${__APP_VERSION__}`;
initTextTool(announce);
const imageHasWork = initImageTool(announce);
initShortcuts({ text: requiredElement<HTMLElement>('#text-panel'), image: requiredElement<HTMLElement>('#image-panel') });
const sourceText =requiredElement<HTMLTextAreaElement>('#source-text');
registerServiceWorker(() => imageHasWork() || sourceText.value !== '', {
  panel: requiredElement<HTMLDivElement>('#update-notice'),
  button: requiredElement<HTMLButtonElement>('#update-reload'),
});
