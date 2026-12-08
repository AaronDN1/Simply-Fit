/**
 * Serializes billing work per Stripe customer on one server instance. Two webhook deliveries for the same
 * customer then run one after another instead of retrying for the database lease unnecessarily.
 */
const tails = new Map<string, Promise<unknown>>();

export function runBillingCustomerWork<T>(customerId: string, work: () => Promise<T>): Promise<T> {
  const key = customerId.trim();
  if (!key) return work();
  const prev = tails.get(key) ?? Promise.resolve();
  const run = prev.then(work, work);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  tails.set(key, settled);
  settled.finally(() => {
    if (tails.get(key) === settled) tails.delete(key);
  });
  return run;
}
