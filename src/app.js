import express from "express";
import { clientsController } from "./controllers/clients.js";
import { computersController } from "./controllers/computers.js";
import { tariffsController } from "./controllers/tariffs.js";
import { sessionsController } from "./controllers/sessions.js";
import { handleError } from "./errors.js";

export function createApp(db) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json());

  const routes = {
    "/clients": clientsController(db),
    "/computers": computersController(db),
    "/tariffs": tariffsController(db),
    "/sessions": sessionsController(db),
  };
  app.get("/", (req, res) =>
    res.json({ resources: Object.keys(routes) }),
  );
  for (const [path, controller] of Object.entries(routes)) {
    app.use(path, controller);
  }

  app.use((req, res) => res.status(404).json({ error: "Маршрут не найден" }));
  app.use(handleError);
  return app;
}
