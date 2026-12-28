const activeOperations = new Map<string, number>();
const drainWaiters = new Map<string, Set<() => void>>();

/** Register an authenticated WebSocket request before it starts mutating user data. */
export function beginUserOperation(userId: string): void {
  if (!userId) throw new Error("Не указан ID пользователя.");
  activeOperations.set(userId, (activeOperations.get(userId) ?? 0) + 1);
}

/** Mark a request complete and release deletion when the user's queue is drained. */
export function finishUserOperation(userId: string): void {
  const active = activeOperations.get(userId) ?? 0;
  if (active <= 1) {
    activeOperations.delete(userId);
    const waiters = drainWaiters.get(userId);
    drainWaiters.delete(userId);
    for (const resolve of waiters ?? []) resolve();
    return;
  }
  activeOperations.set(userId, active - 1);
}

/** Wait until every request that started before deletion has finished. */
export async function waitForUserOperations(userId: string): Promise<void> {
  if ((activeOperations.get(userId) ?? 0) === 0) return;
  await new Promise<void>(resolve => {
    let waiters = drainWaiters.get(userId);
    if (!waiters) {
      waiters = new Set<() => void>();
      drainWaiters.set(userId, waiters);
    }
    waiters.add(resolve);
  });
}
