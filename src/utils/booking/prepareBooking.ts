/** Run read-only conflict checks alongside agreements, but never admit a booking until both finish.
 * Agreement refusals take precedence; capture an earlier read failure so it cannot go unhandled
 * while the patient's answer is still being recorded.
 */
export async function prepareBooking<T>(
  recordAnswer: () => Promise<void> | undefined,
  readConflict: () => Promise<T>,
): Promise<T> {
  const conflict = Promise.resolve().then(readConflict).then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  await recordAnswer();
  const result = await conflict;
  if (!result.ok) throw result.error;
  return result.value;
}
