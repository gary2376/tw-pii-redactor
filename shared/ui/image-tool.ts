import type { OcrResult } from '../core/ocr/types.ts';
import { autoDetectSummary, downloadAvailable, PARTIAL_RECOGNITION, partialZipWarning, reviewCounts, reviewSummary } from './detect-summary.ts';
import { DocumentModeState, documentAdvice, documentModeNote, documentModeSuggestion, type ModeState } from './document-mode.ts';
import { requiredElement } from './dom.ts';
import { confirmExport } from './export-confirm.ts';
import { exportReductionNote } from './image-budget.ts';
import { BoxPanel } from './image-box-panel.ts';
import { BoxEditor, type BoxSnapshot } from './image-boxes.ts';
import { ImageCanvases } from './image-canvas.ts';
import { decodeWorkingImage } from './image-decode.ts';
import { renderMaskedBlob, startDownload } from './image-export.ts';
import { attachIntake } from './image-intake.ts';
import { ImageQueue, MAX_QUEUE, type DetectEnd } from './image-queue.ts';
import { renderQueue } from './image-queue-view.ts';
import { Recognition, type RecognitionSnapshot } from './image-recognition.ts';
import { LoadGeneration, runLatestImageLoad } from './image-state.ts';
import type { IdentifiedBox, Size } from './mask.ts';
import { buildZip, type ZipEntry } from './zip.ts';

/** Everything about one image that has to come back together when the user returns to it. */
interface ImageSnapshot {
  boxes: BoxSnapshot;
  size: Size;
  mode: ModeState;
  recognition: RecognitionSnapshot;
}

interface LoadedImage {
  id: number;
  file: File;
}

const formatSize = (width: number, height: number): string => `${width.toLocaleString('zh-TW')} × ${height.toLocaleString('zh-TW')}`;

export function initImageTool(
  announce: (message: string) => void,
  /** 擴充功能工作區才有「複製打碼圖片」按鈕。 */
  extras: { copyButton?: HTMLButtonElement } = {},
): () => boolean {
  const message = requiredElement<HTMLParagraphElement>('#image-message');
  const workspace = requiredElement<HTMLDivElement>('#image-workspace');
  const dropZone = requiredElement<HTMLDivElement>('#drop-zone');
  const autoDetectButton = requiredElement<HTMLButtonElement>('#auto-detect-image');
  const coverAllText = requiredElement<HTMLInputElement>('#cover-all-text');
  const format = requiredElement<HTMLSelectElement>('#output-format');
  const downloadButton = requiredElement<HTMLButtonElement>('#download-image');
  const downloadHelp = requiredElement<HTMLParagraphElement>('#download-help');
  const downloadAllButton = requiredElement<HTMLButtonElement>('#download-all');
  const exportReview = requiredElement<HTMLParagraphElement>('#export-review');
  const zipReview = requiredElement<HTMLParagraphElement>('#zip-review');
  const queueElements = { region: requiredElement<HTMLElement>('#image-queue-region'), list: requiredElement<HTMLOListElement>('#image-queue') };

  const editor = new BoxEditor();
  const queue = new ImageQueue<File, ImageSnapshot>();
  const loadGenerations = new LoadGeneration();
  let loaded: LoadedImage | null = null;
  let revision = 0;
  const mode = new DocumentModeState();
  let busy = false;
  let pumping = false;
  let zipping = false;

  const setMessage = (text: string): void => {
    message.textContent = text;
    announce(text);
  };

  const syncDownload = (): void => {
    const boxes = editor.enabledBoxes.length;
    downloadButton.disabled = !downloadAvailable(busy, boxes);
    downloadHelp.hidden = busy || boxes > 0;
    if (extras.copyButton) extras.copyButton.disabled = downloadButton.disabled;
    exportReview.textContent = reviewSummary(reviewCounts(editor.boxes));
    syncDownloadAll();
  };

  /** Every image the zip would carry: the open one as it is now, the others as last saved. */
  const exportable = (): { id: number; file: File; boxes: IdentifiedBox[]; size: Size; partial: boolean }[] => queue.items.flatMap((item) => {
    const open = loaded?.id === item.id;
    const boxes = (open ? editor.snapshot().boxes : item.snapshot?.boxes.boxes ?? []).filter((box) => box.enabled);
    const size = open ? editor.imageSize : item.snapshot?.size;
    const ocr = open ? recognition.result : item.snapshot?.recognition?.ocr;
    return boxes.length > 0 && size ? [{ id: item.id, file: item.file, boxes, size, partial: ocr?.partial === true }] : [];
  });

  function syncDownloadAll(): void {
    const items = exportable();
    const images = items.length;
    const warning = partialZipWarning(items.filter((item) => item.partial).length);
    downloadAllButton.disabled = zipping || busy || pumping || queue.isBusy() || images === 0;
    const totals = reviewCounts(queue.items.flatMap((item) => (loaded?.id === item.id ? editor.boxes : item.snapshot?.boxes.boxes ?? [])));
    zipReview.textContent = images === 0 ? '' : `打包前檢查：將放進 ${images} 張，${queue.items.length - images} 張沒有打碼框或尚未處理而略過；全部共啟用 ${totals.enabled} 個框，其中 ${totals.lowConfidence} 個低信心、${totals.disabled} 個已取消不會遮蔽。請逐張確認後再打包。${warning}`;
  }

  const render = (): void => {
    if (loaded && editor.boxes.length > 0 && queue.markEdited(loaded.id)) showQueue();
    canvases.draw();
    panel.render();
    syncDownload();
  };

  const canvases = new ImageCanvases(
    requiredElement<HTMLCanvasElement>('#source-canvas'),
    requiredElement<HTMLCanvasElement>('#overlay-canvas'),
    requiredElement<HTMLCanvasElement>('#preview-canvas'),
    requiredElement<HTMLDivElement>('#drawing-stage'),
    editor,
    render,
    announce,
  );
  const panel = new BoxPanel({
    count: requiredElement<HTMLSpanElement>('#box-count'),
    list: requiredElement<HTMLOListElement>('#box-list'),
    addButton: requiredElement<HTMLButtonElement>('#add-box'),
    deleteButton: requiredElement<HTMLButtonElement>('#delete-box'),
    undoButton: requiredElement<HTMLButtonElement>('#undo-image'),
    redoButton: requiredElement<HTMLButtonElement>('#redo-image'),
    fields: requiredElement<HTMLFieldSetElement>('#box-fields'),
    x: requiredElement<HTMLInputElement>('#box-x'),
    y: requiredElement<HTMLInputElement>('#box-y'),
    width: requiredElement<HTMLInputElement>('#box-width'),
    height: requiredElement<HTMLInputElement>('#box-height'),
    stage: requiredElement<HTMLDivElement>('#drawing-stage'),
  }, editor, render, announce);
  const recognition = new Recognition(canvases, () => revision, setMessage);

  const showQueue = (): void => {
    renderQueue(queue, queueElements, (id) => {
      if (zipping) setMessage('正在打包 zip；完成後才能切換。');
      else if (pumping) setMessage('正在依序自動偵測圖片；完成後才能切換。');
      else void openItem(id);
    }, removeItem);
    syncDownloadAll();
  };

  function setBusy(working: boolean): void {
    busy = working;
    autoDetectButton.disabled = working || workspace.hasAttribute('hidden');
    coverAllText.disabled = working;
    syncDownload();
  }

  function releaseWorkspace(): void {
    if (loaded) queue.saveSnapshot(loaded.id, { boxes: editor.snapshot(), size: editor.imageSize, mode: mode.snapshot(), recognition: recognition.snapshot() });
    loaded = null;
    revision += 1;
    editor.clear();
    recognition.release();
    canvases.release();
    workspace.hidden = true;
    autoDetectButton.disabled = true;
    panel.render();
    syncDownload();
  }

  function addFiles(files: readonly File[]): void {
    const images = files.filter((file) => file.type.startsWith('image/'));
    const skipped = files.length - images.length;
    if (zipping) {
      setMessage('正在打包 zip；完成後再加入圖片。');
      return;
    }
    if (images.length === 0) {
      if (skipped > 0) setMessage('這個檔案不是可辨識的圖片，請選擇 PNG、JPEG 或其他瀏覽器支援的圖片。');
      return;
    }
    const { addedIds, dropped } = queue.add(images);
    const notes = [
      skipped > 0 ? `略過 ${skipped} 個不是圖片的檔案` : '',
      dropped > 0 ? `清單最多 ${MAX_QUEUE} 張，有 ${dropped} 張未加入` : '',
    ].filter(Boolean);
    showQueue();
    if (addedIds.length > 0 && queue.isBusy()) {
      setMessage(`已加入 ${addedIds.length} 張圖片${notes.length > 0 ? `（${notes.join('；')}）` : ''}；目前正在下載，完成後會依序自動偵測。`);
    } else if (addedIds.length > 0) {
      void pump();
    } else if (notes.length > 0) {
      setMessage(`${notes.join('；')}。`);
    }
  }

  function removeItem(id: number): void {
    if (zipping) {
      setMessage('正在打包 zip；完成後才能移除。');
      return;
    }
    const wasActive = queue.activeId === id;
    if (!queue.remove(id)) {
      setMessage('這張圖片正在處理中；完成後才能移除。');
      return;
    }
    if (!wasActive) {
      showQueue();
      return;
    }
    loadGenerations.begin();
    loaded = null;
    releaseWorkspace();
    dropZone.dataset.empty = 'true';
    dropZone.setAttribute('aria-busy', 'false');
    showQueue();
    const next = queue.activeId === null ? undefined : queue.get(queue.activeId);
    if (!next) setMessage('清單已清空。');
    else if (next.status === 'waiting') void pump();
    else void openItem(next.id);
  }

  /** Opens and detects each waiting image in list order, one at a time; leaves the last one on screen. */
  async function pump(): Promise<void> {
    if (pumping) return;
    pumping = true;
    let shown = false;
    try {
      for (let next = queue.nextWaiting(); next && !queue.isBusy(); next = queue.nextWaiting()) {
        await openItem(next.id);
        if (loaded?.id === next.id && !shown) {
          shown = true;
          message.scrollIntoView({ block: 'start' });
        }
        if (loaded?.id === next.id) await runDetect();
        else if (queue.get(next.id)?.status === 'waiting') break;
      }
    } finally {
      pumping = false;
      syncDownloadAll();
    }
  }

  async function openItem(id: number): Promise<void> {
    const item = queue.get(id);
    if (!item || (id === loaded?.id && id === queue.activeId)) return;
    if (!queue.select(id)) {
      setMessage('目前正在處理一張圖片；完成後才能切換。');
      return;
    }
    const generation = loadGenerations.begin();
    releaseWorkspace();
    setMessage(`正在讀取「${item.name}」…`);
    showQueue();
    dropZone.setAttribute('aria-busy', 'true');
    const file = item.file;
    await runLatestImageLoad(
      loadGenerations,
      generation,
      () => decodeWorkingImage(file),
      ({ bitmap, original }) => {
        canvases.show(bitmap);
        editor.load(original, item.snapshot?.boxes ?? null);
        loaded = { id, file };
        mode.load(item.snapshot?.mode ?? null);
        recognition.restore(item.snapshot?.recognition ?? null);
        coverAllText.checked = mode.current.on;
        format.replaceChildren(new Option('PNG（建議）', 'image/png'));
        if (file.type === 'image/jpeg') format.add(new Option('JPEG', 'image/jpeg'));
        workspace.hidden = false;
        autoDetectButton.disabled = false;
        dropZone.dataset.empty = 'false';
        queue.loaded(id);
        canvases.fit();
        const working = formatSize(bitmap.width, bitmap.height);
        const reduction = exportReductionNote(original);
        const oversize = reduction ? `；${reduction}` : '';
        const text = bitmap.width < original.width || bitmap.height < original.height
          ? `「${item.name}」原圖為 ${formatSize(original.width, original.height)}；編輯畫面縮為 ${working}，框座標使用原圖像素${reduction ? '' : '，下載仍為原圖解析度'}${oversize}。`
          : `已載入「${item.name}」，${working}${oversize}。`;
        render();
        setMessage(text + (recognition.result?.partial ? PARTIAL_RECOGNITION : ''));
      },
      () => {
        queue.fail(id);
        setMessage(`無法讀取「${item.name}」；請從清單移除，或改用瀏覽器支援的 PNG 或 JPEG。`);
      },
    );
    if (loadGenerations.isCurrent(generation)) dropZone.setAttribute('aria-busy', 'false');
    showQueue();
  }

  function applySuggestions(result: OcrResult): number {
    const drafts = recognition.draftBoxes(result, coverAllText.checked, editor.imageSize);
    const count = editor.replaceAutomatic(drafts);
    render();
    return count;
  }

  async function runDetect(): Promise<void> {
    if (!queue.startDetect()) return;
    const item = queue.activeId === null ? undefined : queue.get(queue.activeId);
    const prefix = item && queue.items.length > 1 ? `「${item.name}」：` : '';
    showQueue();
    setBusy(true);
    let end: DetectEnd = 'review';
    try {
      const startedRevision = revision;
      const usedCache = recognition.result !== null;
      const facesChecked = await recognition.ensureFaces();
      const result = await recognition.recognize();
      const advice = revision === startedRevision ? documentAdvice(result, mode.current) : null;
      if (advice?.action === 'switch') {
        mode.switchedOn();
        coverAllText.checked = true;
      }
      const count = applySuggestions(result);
      const summary = autoDetectSummary({ usedCache, count, faces: editor.faceBoxCount, faceModelFailed: !facesChecked, partial: result.partial });
      if (editor.boxes.length === 0) end = 'empty';
      setMessage(`${prefix}${summary}${advice ? (advice.action === 'switch' ? documentModeNote(advice.document) : documentModeSuggestion(advice.document)) : ''}`);
    } catch (error) {
      end = 'error';
      setMessage(`${prefix}${error instanceof Error ? error.message : '本機 OCR 無法完成；仍可使用手動畫框。'}`);
    } finally {
      queue.finishDetect(end);
      setBusy(false);
      showQueue();
    }
  }

  autoDetectButton.addEventListener('click', () => { void runDetect(); });

  coverAllText.addEventListener('change', () => {
    mode.chose(coverAllText.checked);
    const cached = recognition.result;
    if (!cached) return;
    const count = applySuggestions(cached);
    setMessage(coverAllText.checked
      ? `證件模式已套用，${count} 個 OCR 文字區都會遮蔽。`
      : `已改回個資偵測模式，產生 ${count} 個建議框。`);
  });

  downloadButton.addEventListener('click', async () => {
    if (editor.enabledBoxes.length === 0 || !loaded || zipping) return;
    const warnedImage = recognition.result?.partial ? loaded.id : undefined;
    if (!await confirmExport(warnedImage === undefined ? '' : PARTIAL_RECOGNITION)) return;
    // 確認期間圖片或框可能已變，確認後才讀取要輸出的內容
    const boxes = editor.enabledBoxes.map((box) => ({ ...box }));
    if (boxes.length === 0 || !loaded || zipping) return;
    if (recognition.result?.partial && warnedImage !== loaded.id) {
      setMessage('確認期間圖片已變更，請重新下載。');
      return;
    }
    const exportId = queue.startExport();
    if (exportId === null) return;
    const { file } = loaded;
    const sourceSize = editor.imageSize;
    const mimeType = format.value;
    const fileName = `masked-image.${mimeType === 'image/jpeg' ? 'jpg' : 'png'}`;
    const exportRevision = revision;
    const reduction = exportReductionNote(sourceSize);
    let downloaded = false;
    showQueue();
    setBusy(true);
    downloadButton.textContent = '正在重新編碼…';
    try {
      const blob = await renderMaskedBlob({ file, boxes, sourceSize, mimeType });
      if (exportRevision !== revision) throw new Error('圖片已更換，已取消下載。');
      if (JSON.stringify(editor.enabledBoxes) !== JSON.stringify(boxes)) {
        setMessage('重新編碼期間修改了打碼框，已取消下載，請重新下載。');
        return;
      }
      startDownload(blob, fileName);
      downloaded = true;
      setMessage(reduction
        ? `已建立新的點陣圖片並開始下載；${reduction}，不含原檔 metadata。`
        : '已建立新的點陣圖片並開始下載；輸出為原圖解析度，不含原檔 metadata。');
    } catch {
      setMessage('無法建立下載檔，請確認瀏覽器仍有足夠記憶體後再試。');
    } finally {
      queue.finishExport(exportId, downloaded);
      showQueue();
      setBusy(false);
      downloadButton.textContent = '下載已打碼圖片';
      void pump();
    }
  });

  let copying = false;
  extras.copyButton?.addEventListener('click', async () => {
    if (copying) return;
    if (editor.enabledBoxes.length === 0 || !loaded || zipping || busy) return;
    const warnedImage = recognition.result?.partial ? loaded.id : undefined;
    if (!await confirmExport(warnedImage === undefined ? '' : PARTIAL_RECOGNITION)) return;
    const boxes = editor.enabledBoxes.map((box) => ({ ...box }));
    if (boxes.length === 0 || !loaded || zipping || busy) return;
    if (recognition.result?.partial && warnedImage !== loaded.id) {
      setMessage('確認期間圖片已變更，請重新複製。');
      return;
    }
    const copyRevision = revision;
    const blob = renderMaskedBlob({ file: loaded.file, boxes, sourceSize: editor.imageSize, mimeType: 'image/png' }).then((data) => {
      // 編碼期間換圖或改框就不寫入剪貼簿，避免貼出舊的、遮得比較少的版本
      if (copyRevision !== revision || JSON.stringify(editor.enabledBoxes) !== JSON.stringify(boxes)) throw new Error('changed');
      return data;
    });
    copying = true;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setMessage(copyRevision === revision && JSON.stringify(editor.enabledBoxes) === JSON.stringify(boxes)
        ? '已複製打碼後的圖片，可直接貼上。'
        : '剪貼簿裡是修改前的版本，請再複製一次。');
    } catch {
      setMessage('沒有複製：打碼框在處理期間有變更，或瀏覽器不允許寫入剪貼簿。剪貼簿仍是原本的內容，請再按一次或改用下載。');
    } finally {
      copying = false;
    }
  });

  downloadAllButton.addEventListener('click', async () => {
    const candidates = exportable();
    if (candidates.length === 0 || zipping) return;
    const warnedImages = new Set(candidates.filter((item) => item.partial).map(({ id }) => id));
    if (!await confirmExport(partialZipWarning(warnedImages.size))) return;
    // 確認期間佇列可能已變，確認後才取要打包的清單
    const items = exportable();
    if (items.length === 0 || zipping) return;
    if (items.some((item) => item.partial && !warnedImages.has(item.id))) {
      setMessage('確認期間打包清單已變更，請重新下載。');
      return;
    }
    const skipped = queue.items.length - items.length;
    const captured = new Map(items.map((item) => [item.id, JSON.stringify(item.boxes)]));
    zipping = true;
    setBusy(true);
    const entries: ZipEntry[] = [];
    try {
      for (const [index, item] of items.entries()) {
        downloadAllButton.textContent = `正在處理第 ${index + 1}／${items.length} 張…`;
        const blob = await renderMaskedBlob({ file: item.file, boxes: item.boxes, sourceSize: item.size, mimeType: 'image/png' });
        entries.push({ name: `masked-image-${String(index + 1).padStart(2, '0')}.png`, data: blob });
      }
      const zip = await buildZip(entries);
      const current = new Map(exportable().map((item) => [item.id, JSON.stringify(item.boxes)]));
      // A size change means an image gained its first box while packing and would be missing from the zip.
      if (current.size !== items.length || items.some(({ id }) => current.get(id) !== captured.get(id))) {
        setMessage('打包期間修改了打碼框，已取消下載，請重新下載。');
        return;
      }
      startDownload(zip, 'masked-images.zip');
      items.forEach(({ id }) => queue.markDownloaded(id));
      setMessage(`已打包 ${items.length} 張新的點陣圖片並開始下載，不含原檔 metadata${skipped > 0 ? `；另有 ${skipped} 張沒有打碼框或尚未處理，未放進 zip` : ''}。${partialZipWarning(items.filter((item) => item.partial).length)}`);
    } catch {
      setMessage('無法建立 zip，請確認瀏覽器仍有足夠記憶體後再試，或改為逐張下載。');
    } finally {
      zipping = false;
      downloadAllButton.textContent = '全部下載（zip）';
      setBusy(false);
      showQueue();
    }
  });

  attachIntake(
    {
      input: requiredElement<HTMLInputElement>('#image-file'),
      dropZone,
      imagePanel: requiredElement<HTMLElement>('#image-panel'),
    },
    addFiles,
    setMessage,
  );
  syncDownload();
  return () => queue.items.length > 0 || editor.boxes.length > 0;
}
