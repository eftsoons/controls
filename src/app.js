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
    "/api/clients": clientsController(db),
    "/api/computers": computersController(db),
    "/api/tariffs": tariffsController(db),
    "/api/sessions": sessionsController(db),
  };
  app.get(["/", "/api"], (req, res) =>
    res.json({ resources: Object.keys(routes) }),
  );
  for (const [path, controller] of Object.entries(routes)) {
    app.use(path, controller);
  }

  app.use((req, res) => res.status(404).json({ error: "Маршрут не найден" }));
  app.use(handleError);
  return app;
}
