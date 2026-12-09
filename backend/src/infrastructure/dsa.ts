/**
 * Purpose-built Data Structures and Algorithms (DSA) used in performance-critical
 * backend paths (bulk CSV/XLSX imports, duplicate guard sets, background job queues,
 * sorted interval binary search, and deterministic multi-key sorting).
 */

/**
 * O(1) Hash Map index for batch operations (e.g. indexing existing users by email/code
 * during bulk import to eliminate O(N) per-row database lookups).
 */
export class HashIndex<K, V> {
  private readonly store = new Map<K, V>();

  constructor(entries?: Iterable<readonly [K, V]>) {
    if (entries) {
      for (const [k, v] of entries) {
        this.store.set(k, v);
      }
    }
  }

  set(key: K, value: V): void {
    this.store.set(key, value);
  }

  get(key: K): V | undefined {
    return this.store.get(key);
  }

  has(key: K): boolean {
    return this.store.has(key);
  }

  get size(): number {
    return this.store.size;
  }

  values(): IterableIterator<V> {
    return this.store.values();
  }
}

/**
 * O(1) Set-based duplicate detector for bulk user imports, session membership validation,
 * and concurrent attendance submission replay/duplicate prevention.
 */
export class DuplicateGuardSet<T = string> {
  private readonly seen = new Set<T>();
  private readonly duplicates: T[] = [];

  tryAdd(value: T): boolean {
    if (this.seen.has(value)) {
      this.duplicates.push(value);
      return false;
    }
    this.seen.add(value);
    return true;
  }

  has(value: T): boolean {
    return this.seen.has(value);
  }

  getDuplicates(): T[] {
    return [...this.duplicates];
  }

  get size(): number {
    return this.seen.size;
  }
}

/**
 * O(1) amortized FIFO queue using a head pointer instead of Array.shift() (which is O(N))
 * for background email notifications, bulk imports, and report generation jobs.
 */
export class FifoQueue<T> {
  private items: Array<T | undefined> = [];
  private head = 0;

  enqueue(item: T): void {
    this.items.push(item);
  }

  dequeue(): T | undefined {
    if (this.head >= this.items.length) {
      return undefined;
    }
    const item = this.items[this.head];
    this.items[this.head] = undefined;
    this.head += 1;

    // Compact backing array periodically once head passes half of capacity
    if (this.head > 64 && this.head * 2 >= this.items.length) {
      this.items = this.items.slice(this.head);
      this.head = 0;
    }
    return item;
  }

  get length(): number {
    return this.items.length - this.head;
  }
}

/**
 * O(log N) binary search on a sorted in-memory array (e.g. sorted holiday dates,
 * sorted time-slot intervals, or sorted user code directories).
 */
export function binarySearchByKey<T, K extends string | number>(
  sortedItems: readonly T[],
  targetKey: K,
  keyExtractor: (item: T) => K,
): T | undefined {
  let low = 0;
  let high = sortedItems.length - 1;

  while (low <= high) {
    const mid = (low + high) >>> 1;
    const midKey = keyExtractor(sortedItems[mid]);
    if (midKey === targetKey) {
      return sortedItems[mid];
    }
    if (midKey < targetKey) {
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return undefined;
}

/**
 * Stable O(N log N) merge sort for in-memory analytics aggregations and multi-column
 * report post-processing where database pagination has already bounded the working set.
 */
export function mergeSortBy<T>(
  items: readonly T[],
  comparator: (a: T, b: T) => number,
): T[] {
  if (items.length <= 1) {
    return [...items];
  }
  const mid = items.length >>> 1;
  const left = mergeSortBy(items.slice(0, mid), comparator);
  const right = mergeSortBy(items.slice(mid), comparator);
  return merge(left, right, comparator);
}

function merge<T>(left: T[], right: T[], comparator: (a: T, b: T) => number): T[] {
  const result: T[] = new Array(left.length + right.length);
  let i = 0;
  let j = 0;
  let k = 0;
  while (i < left.length && j < right.length) {
    if (comparator(left[i], right[j]) <= 0) {
      result[k++] = left[i++];
    } else {
      result[k++] = right[j++];
    }
  }
  while (i < left.length) result[k++] = left[i++];
  while (j < right.length) result[k++] = right[j++];
  return result;
}
