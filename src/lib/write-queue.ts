/** Keep optimistic edits responsive while committing writes in submission order.
 * Rebuild from the last successful snapshot if an earlier write failed. */
export class WriteQueue<T> {
  private tail = Promise.resolve();
  private pending: Array<(current: T) => T> = [];
  private base: T;
  constructor(initial: T, private publish: (value: T) => void) {
    this.base = initial;
  }
  get idle() { return this.tail; }

  submit(apply: (current: T) => T, persist: () => Promise<void>) {
    this.pending.push(apply);
    this.publish(this.pending.reduce((value, change) => change(value), this.base));
    const operation = this.tail.then(async () => {
      try {
        await persist();
        this.base = apply(this.base);
      } finally {
        this.pending.shift();
        this.publish(this.pending.reduce((value, change) => change(value), this.base));
      }
    });
    this.tail = operation.catch(() => {});
    return operation;
  }
}
