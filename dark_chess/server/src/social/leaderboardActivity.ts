export interface PlayerGameActivity {
  whitePlayerId: string;
  blackPlayerId: string;
  lastMoveAtByPlayer?: Record<string, string | null>;
}

/**
 * Finds each player's latest move timestamp in one pass over game records.
 * This avoids scanning every game once for every leaderboard account.
 */
export function buildLastMoveAtByUser(
  games: readonly PlayerGameActivity[]
): Map<string, string> {
  const latestByUser = new Map<string, { value: string; timestamp: number }>();

  for (const game of games) {
    const activity = game.lastMoveAtByPlayer;
    if (!activity) continue;

    for (const userId of [game.whitePlayerId, game.blackPlayerId]) {
      const value = activity[userId];
      if (!value) continue;

      const timestamp = Date.parse(value);
      if (!Number.isFinite(timestamp)) continue;

      const previous = latestByUser.get(userId);
      if (!previous || timestamp > previous.timestamp) {
        latestByUser.set(userId, { value, timestamp });
      }
    }
  }

  return new Map(
    Array.from(latestByUser, ([userId, latest]) => [userId, latest.value])
  );
}
