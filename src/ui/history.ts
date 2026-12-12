/** 与 DOM 无关的可撤销历史栈。调用方负责序列化与恢复实际场景。 */
export class HistoryStack<T> {
  private undoItems: T[] = [];
  private redoItems: T[] = [];

  constructor(private readonly limit = 80) {}

  push(item: T): void {
    this.undoItems.push(item);
    if (this.undoItems.length > this.limit) this.undoItems.shift();
    this.redoItems.length = 0;
  }

  undo(current: T): T | null {
    const previous = this.undoItems.pop() ?? null;
    if (previous) this.redoItems.push(current);
    return previous;
  }

  redo(current: T): T | null {
    const next = this.redoItems.pop() ?? null;
    if (next) this.undoItems.push(current);
    return next;
  }

  get canUndo(): boolean { return this.undoItems.length > 0; }
  get canRedo(): boolean { return this.redoItems.length > 0; }
  clear(): void {
    this.undoItems.length = 0;
    this.redoItems.length = 0;
  }
}
