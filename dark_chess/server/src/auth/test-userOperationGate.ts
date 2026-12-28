import { beginUserOperation, finishUserOperation, waitForUserOperations } from "./userOperationGate";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

async function run(): Promise<void> {
  const userId = "concurrent-delete-user";
  beginUserOperation(userId);
  beginUserOperation(userId);

  let drained = false;
  const waiting = waitForUserOperations(userId).then(() => { drained = true; });
  await Promise.resolve();
  assert(!drained, "Удаление ждёт завершения всех уже начатых операций");

  finishUserOperation(userId);
  await Promise.resolve();
  assert(!drained, "Одна завершившаяся операция не снимает ожидание второй");

  finishUserOperation(userId);
  await waiting;
  assert(drained, "Ожидание завершается после очистки очереди операций");

  await waitForUserOperations(userId);
  assert(true, "Ожидание пустой очереди завершается немедленно");

  console.log("\nВсе тесты очереди операций пользователя пройдены.");
}

run().catch(error => { console.error(error); process.exitCode = 1; });
