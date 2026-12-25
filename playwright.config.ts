import { defineConfig } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

const baseURL = "http://127.0.0.1:18734";
export default defineConfig({
  testDir: "tests/browser",
  workers: 1,
  use: {
    baseURL,
    channel: process.env.PW_CHANNEL || undefined,
    viewport: { width: 1360, height: 1000 },
  },
  webServer: {
    command: "python -m uvicorn backend.main:app --host 127.0.0.1 --port 18734",
    url: baseURL + "/api/health",
    env: {
      APP_TOKEN: "synthetic-test-only",
      DATABASE_URL: "sqlite:///" + join(tmpdir(), randomUUID() + ".db"),
      BRAVE_SEARCH_API_KEY: "",
    },
  },
});
