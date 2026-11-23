/**
 * `Promise.allSettled` over `items`, with at most `limit` calls in flight. Results keep the order of `items`.
 */
export const settleInPool = async <T, R>(
    items: readonly T[],
    limit: number,
    run: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> => {
    const results = new Array<PromiseSettledResult<R>>(items.length);
    let next = 0;
    const worker = async () => {
        while (next < items.length) {
            const index = next++;
            try {
                results[index] = { status: 'fulfilled', value: await run(items[index]) };
            } catch (reason) {
                results[index] = { status: 'rejected', reason };
            }
        }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
    return results;
};
