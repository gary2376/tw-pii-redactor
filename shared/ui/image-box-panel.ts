import type { BoxEditor } from './image-boxes.ts';
import { isLowConfidence, piiTypeLabel } from './pii-labels.ts';
import type { IdentifiedBox } from './mask.ts';

export interface BoxPanelElements {
  count: HTMLElement;
  list: HTMLOListElement;
  addButton: HTMLButtonElement;
  deleteButton: HTMLButtonElement;
  undoButton: HTMLButtonElement;
  redoButton: HTMLButtonElement;
  fields: HTMLFieldSetElement;
  x: HTMLInputElement;
  y: HTMLInputElement;
  width: HTMLInputElement;
  height: HTMLInputElement;
  stage: HTMLElement;
}

function describe(box: IdentifiedBox, index: number): string {
  const source = box.source === 'automatic'
    ? `自動 · ${piiTypeLabel(box.type)}`
    : '手動';
  const confidence = box.source === 'automatic'
    ? ` · ${isLowConfidence(box.confidence) ? '低信心 · ' : ''}${Math.round(box.confidence * 100)}%`
    : '';
  return `框 ${index + 1}：${source}${confidence}；X ${box.x}、Y ${box.y}、寬 ${box.width}、高 ${box.height}`;
}

/** The box list, coordinate fields and the add, delete and undo buttons. */
export class BoxPanel {
  private readonly coordinateFields: HTMLInputElement[];

  constructor(
    private readonly els: BoxPanelElements,
    private readonly editor: BoxEditor,
    private readonly onChange: () => void,
    private readonly announce: (message: string) => void,
  ) {
    this.coordinateFields = [els.x, els.y, els.width, els.height];
    els.addButton.addEventListener('click', () => {
      editor.addCentered();
      this.changeAndRefocus('已新增置中打碼框，可從框清單選取並用座標欄位調整。');
    });
    els.deleteButton.addEventListener('click', () => {
      if (editor.deleteSelected()) this.changeAndRefocus('已刪除所選打碼框。');
    });
    els.undoButton.addEventListener('click', () => {
      if (editor.undo()) this.changeAndRefocus('已復原上一步圖片打碼操作。');
    });
    els.redoButton.addEventListener('click', () => {
      if (editor.redo()) this.changeAndRefocus('已重做圖片打碼操作。');
    });
    this.coordinateFields.forEach((field) => field.addEventListener('change', () => this.applyFields()));
    els.stage.addEventListener('keydown', (event) => {
      if ((event.key === 'Delete' || event.key === 'Backspace') && editor.selected) {
        event.preventDefault();
        if (!event.repeat) els.deleteButton.click();
      }
    });
  }

  render(): void {
    const { boxes } = this.editor;
    const enabledCount = this.editor.enabledBoxes.length;
    this.els.count.textContent = enabledCount === boxes.length ? `${boxes.length} 個框` : `${enabledCount}／${boxes.length} 個框啟用`;
    this.renderList();
    this.renderFields();
    this.els.undoButton.disabled = !this.editor.canUndo;
    this.els.redoButton.disabled = !this.editor.canRedo;
  }

  private changeAndRefocus(announcement: string): void {
    this.onChange();
    this.focusSelectedOrAdd();
    this.announce(announcement);
  }

  private focusSelectedOrAdd(): void {
    const selected = [...this.els.list.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => Number(button.dataset.boxId) === this.editor.selectedId);
    (selected ?? this.els.addButton).focus();
  }

  private applyFields(): void {
    this.editor.editSelected({
      x: Number(this.els.x.value) || 0,
      y: Number(this.els.y.value) || 0,
      width: Number(this.els.width.value) || 1,
      height: Number(this.els.height.value) || 1,
    });
    this.onChange();
  }

  private renderFields(): void {
    const box = this.editor.selected;
    const { els } = this;
    els.fields.disabled = !box;
    els.deleteButton.disabled = !box;
    if (!box) {
      this.coordinateFields.forEach((field) => { field.value = ''; });
      return;
    }
    const image = this.editor.imageSize;
    els.x.value = String(box.x);
    els.y.value = String(box.y);
    els.width.value = String(box.width);
    els.height.value = String(box.height);
    els.x.max = String(Math.max(0, image.width - 1));
    els.y.max = String(Math.max(0, image.height - 1));
    els.width.max = String(image.width - box.x);
    els.height.max = String(image.height - box.y);
  }

  private renderList(): void {
    this.els.list.replaceChildren();
    this.editor.boxes.forEach((box, index) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'box-list-button';
      button.dataset.boxId = String(box.id);
      button.setAttribute('aria-current', String(box.id === this.editor.selectedId));
      button.textContent = describe(box, index);
      button.addEventListener('click', () => {
        this.editor.select(box.id);
        this.onChange();
        this.focusSelectedOrAdd();
      });
      if (box.source === 'automatic') {
        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.checked = box.enabled;
        toggle.setAttribute('aria-label', `${toggle.checked ? '取消' : '加入'}框 ${index + 1}：${piiTypeLabel(box.type)}`);
        toggle.addEventListener('change', () => {
          this.editor.setEnabled(box.id, toggle.checked);
          this.onChange();
          this.announce(toggle.checked ? '已加入自動建議框。' : '已取消自動建議框。');
        });
        item.append(toggle);
      } else {
        const sourceLabel = document.createElement('span');
        sourceLabel.className = 'box-list-source';
        sourceLabel.textContent = '手動';
        item.append(sourceLabel);
      }
      item.append(button);
      this.els.list.append(item);
    });
  }
}
