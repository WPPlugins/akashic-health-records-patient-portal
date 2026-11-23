/**
 * Runs `worker` over `items` with at most `limit` in flight at once. A fixed-size pool of
 * "runners" each pull the next unclaimed item off the shared cursor until the list is exhausted --
 * standard bounded-concurrency pattern, no external dependency.
 */
export async function runWithConcurrencyLimit<T>(
    items: T[],
    limit: number,
    worker: (item: T) => Promise<void>
): Promise<void> {
    let cursor = 0;

    async function runNext(): Promise<void> {
        const index = cursor++;
        if (index >= items.length) {
            return;
        }
        await worker(items[index]);
        return runNext();
    }

    const poolSize = Math.min(limit, items.length);
    await Promise.all(Array.from({ length: poolSize }, () => runNext()));
}
