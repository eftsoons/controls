import { createApp } from "./app.js";
import { openDatabase } from "./database.js";

const db = openDatabase(process.env.DB_PATH);
const port = Number(process.env.PORT ?? 3000);
const server = createApp(db).listen(port, "127.0.0.1", () => {
  console.log(
    `API кибер-клубаы запущен на http://127.0.0.1:${server.address().port}/api`,
  );
});

function shutdown() {
  server.close(() => db.close());
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
