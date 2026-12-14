
import WebSocket from "ws";

const socket = new WebSocket("ws://localhost:3000");

socket.on("open", () => {
  console.log("Подключение установлено.");

  socket.send(JSON.stringify({
    type: "get_history"
  }));
});

socket.on("message", (data) => {
  const message = JSON.parse(data.toString());

  console.log("\nТип сообщения:", message.type);

  if (message.type !== "game_history") {
    console.log(message);
    return;
  }

  console.log("Количество позиций:", message.entries.length);

  for (const entry of message.entries) {
    console.log("\nПозиция:", entry.ply);

    if (entry.move) {
      console.log("Цвет хода:", entry.move.color);
      console.log("Откуда:", entry.move.from ?? "скрыто");
      console.log("Куда:", entry.move.to ?? "скрыто");
      console.log(
        "Взятая фигура:",
        entry.move.capturedPiece ?? "неизвестно"
      );
    } else {
      console.log("Начальная позиция.");
    }

    let leaks = 0;

    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        if (
          !entry.visible[row][col] &&
          entry.board[row][col] !== null
        ) {
          leaks++;
        }
      }
    }

    console.log("Утечки фигур:", leaks);
  }

  socket.close();
});

socket.on("error", (error) => {
  console.log("Ошибка:", error.message);
});
