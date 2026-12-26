export interface GameParticipants {
  whitePlayerId: string;
  blackPlayerId: string;
}

export function isGameParticipant(
  game: GameParticipants | null | undefined,
  userId: string
): boolean {
  return game !== null &&
    game !== undefined &&
    (game.whitePlayerId === userId || game.blackPlayerId === userId);
}
