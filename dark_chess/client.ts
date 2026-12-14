
import WebSocket from "ws";

const socket = new WebSocket("ws://localhost:3000");
const color = process.argv[2];

let gameStarted = false;
let moveSent = false;
let historyRequested = false;

socket.on("open", () => {
  console.log("Connected to chess server");
  console.log("Player:", color);
});

socket.on("message", (data) => {
  const message = JSON.parse(data.toString());

  console.log("\nMessage type:", message.type);

  if (message.type === "welcome") {
    console.log(message);
    return;
  }

  if (message.type === "waiting") {
    console.log(message);
    return;
  }

  if (message.type === "game_started") {
    gameStarted = true;
    console.log(message);
    return;
  }

  // Получение истории партии.
  if (message.type === "game_history") {
    console.log("\nПолучена история партии.");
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

      let hiddenLeak = 0;

      for (let row = 0; row < 8; row++) {
        for (let col = 0; col < 8; col++) {
          if (
            !entry.visible[row][col] &&
            entry.board[row][col] !== null
          ) {
            hiddenLeak++;
          }
        }
      }

      console.log("Утечки фигур:", hiddenLeak);
    }

    return;
  }

  if (message.type === "game_state") {
    console.log("Color:", message.color);
    console.log("Turn:", message.currentTurn);
    console.log("Winner:", message.winner);

    console.log("\nVisible mask (1 = visible, . = hidden):");

    for (const row of message.visible) {
      console.log(
        row.map((cell: boolean) => cell ? "1" : ".").join(" ")
      );
    }

    console.log("\nVisible board:");

    let hiddenLeak = 0;

    for (let row = 0; row < 8; row++) {
      const line = message.board[row].map(
        (
          piece: { type: string; color: string } | null,
          col: number
        ) => {
          if (!message.visible[row][col] && piece !== null) {
            hiddenLeak++;
          }

          if (!piece) return ".";

          const symbols: Record<string, string> = {
            king: "K",
            queen: "Q",
            rook: "R",
            bishop: "B",
            knight: "N",
            pawn: "P"
          };

          const symbol = symbols[piece.type];

          return piece.color === message.color
            ? symbol
            : symbol.toLowerCase();
        }
      );

      console.log(line.join(" "));
    }

    console.log("Hidden-square piece leak:", hiddenLeak);

    // Запрашиваем историю после нескольких ходов.
    if (
      message.historyLength >= 3 &&
      !historyRequested
    ) {
      historyRequested = true;

      socket.send(JSON.stringify({
        type: "get_history"
      }));

      console.log("\nЗапрошена история партии.");
    }

    // Автоматические тестовые ходы.
    if (
      gameStarted &&
      message.currentTurn === color &&
      !moveSent &&
      !message.winner
    ) {
      moveSent = true;

      setTimeout(() => {
        if (color === "white") {
          socket.send(JSON.stringify({
            type: "move",
            from: { row: 6, col: 4 },
            to: { row: 4, col: 4 }
          }));

          console.log("White move sent: e2-e4");
        }

        if (color === "black") {
          socket.send(JSON.stringify({
            type: "move",
            from: { row: 1, col: 4 },
            to: { row: 3, col: 4 }
          }));

          console.log("Black move sent: e7-e5");
        }
      }, 500);
    }

    return;
  }

  console.log(message);
});

socket.on("close", () => {
  console.log("Connection closed");
});

socket.on("error", (error) => {
  console.log("Error:", error.message);
});
