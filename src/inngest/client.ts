import { Inngest } from "inngest";

const eventApiBaseUrl =
  process.env.INNGEST_API_BASE_URL ||
  (process.env.NODE_ENV === "development" ? "http://127.0.0.1:8288" : undefined);

// Separate app id per environment; production keeps `CodeTurtle`.
const appId =
  process.env.INNGEST_APP_ID ||
  (process.env.NODE_ENV === "development" ? "CodeTurtleDev" : "CodeTurtle");

export const inngest = new Inngest({
  id: appId,
  eventKey: process.env.INNGEST_EVENT_KEY,
  eventApiBaseUrl,
});
