/** 与 DOM 无关的可撤销历史栈。调用方负责序列化与恢复实际场景。 */
export interface HistoryResult<T> { value: T; }

export class HistoryStack<T> {
  private undoItems: T[] = [];
  private redoItems: T[] = [];

  constructor(private readonly limit = 80) {}

  push(item: T): void {
    this.undoItems.push(item);
    if (this.undoItems.length > this.limit) this.undoItems.shift();
    this.redoItems.length = 0;
  }

  undo(current: T): HistoryResult<T> | null {
    if (this.undoItems.length === 0) return null;
    const previous = this.undoItems.pop() as T;
    this.redoItems.push(current);
    return { value: previous };
  }

  redo(current: T): HistoryResult<T> | null {
    if (this.redoItems.length === 0) return null;
    const next = this.redoItems.pop() as T;
    this.undoItems.push(current);
    return { value: next };
  }

  get canUndo(): boolean { return this.undoItems.length > 0; }
  get canRedo(): boolean { return this.redoItems.length > 0; }
  clear(): void {
    this.undoItems.length = 0;
    this.redoItems.length = 0;
  }
}
