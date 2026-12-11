import { Hono } from "hono";
import { cors } from "hono/cors";
import assistant from "./routes/assistant.js";
import calendar from "./routes/calendar.js";
import documents from "./routes/documents.js";
import review from "./routes/review.js";
import lessons from "./routes/lessons.js";
import subjects from "./routes/subjects.js";

const app = new Hono();

app.use(
  "*",
  cors({ origin: process.env.FRONTEND_URL ?? "http://localhost:3000", credentials: true })
);

app.get("/health", (c) => c.json({ status: "ok" }));

app.route("/api/lessons", lessons);
app.route("/api/subjects", subjects);
app.route("/api/documents", documents);
app.route("/api/review", review);
app.route("/api", calendar);
app.route("/api", assistant);

export default app; 
