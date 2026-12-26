import { join, resolve } from "node:path";

// Все постоянные данные сервера хранятся в одном каталоге.
// Тесты задают DARK_CHESS_DATA_DIR до импорта модулей хранения.
export const dataDirectory = resolve(
  process.env.DARK_CHESS_DATA_DIR || join(process.cwd(), "data")
);

export function getDataFilePath(fileName: string): string {
  return join(dataDirectory, fileName);
}
