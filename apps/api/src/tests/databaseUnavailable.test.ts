import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import {
  DATABASE_RETRY_AFTER,
  databaseGuard,
  isDatabaseUnreachable,
} from "../middleware/database.js";
import { errorHandler } from "../middleware/error.js";
import { asyncHandler } from "../utils/errors.js";

/** A small app with the guard in front of a few routes, as in app.ts. */
function appWith(connected: boolean) {
  const app = express();
  const router = express.Router();
  router.get("/health", (_req, res) => void res.json({ status: "ok" }));
  router.get("/health/ready", (_req, res) => void res.status(503).json({ status: "degraded" }));
  router.get("/posts", (_req, res) => void res.json({ items: [] }));
  router.get(
    "/lost",
    asyncHandler(async () => {
      throw Object.assign(new Error("connection lost"), { name: "MongooseServerSelectionError" });
    }),
  );
  app.use("/api", databaseGuard({ isConnected: () => connected, skip: () => false }), router);
  app.use(errorHandler);
  return app;
}

describe("while the database cannot be reached (#426)", () => {
  it("answers 503 at once with a stable code and Retry-After", async () => {
    const started = Date.now();
    const res = await request(appWith(false)).get("/api/posts");
    expect(Date.now() - started).toBeLessThan(1000);
    expect(res.status).toBe(503);
    expect(res.headers["retry-after"]).toBe(String(DATABASE_RETRY_AFTER));
    expect(res.body).toMatchObject({ code: "DATABASE_UNAVAILABLE" });
    expect(res.body.error).toMatch(/try again/i);
  });

  it("still answers the health checks, which report the state", async () => {
    const app = appWith(false);
    expect((await request(app).get("/api/health")).status).toBe(200);
    const ready = await request(app).get("/api/health/ready");
    expect(ready.status).toBe(503);
    expect(ready.body).toEqual({ status: "degraded" });
  });

  it("lets requests through when the connection is open", async () => {
    const res = await request(appWith(true)).get("/api/posts");
    expect(res.status).toBe(200);
  });

  it("gives a driver error that means the database is unreachable the same answer", async () => {
    const res = await request(appWith(true)).get("/api/lost");
    expect(res.status).toBe(503);
    expect(res.headers["retry-after"]).toBe(String(DATABASE_RETRY_AFTER));
    expect(res.body).toMatchObject({ code: "DATABASE_UNAVAILABLE" });
    expect(JSON.stringify(res.body)).not.toContain("connection lost");
  });

  it("only treats unreachable-database errors that way", () => {
    expect(isDatabaseUnreachable({ name: "MongoNetworkError" })).toBe(true);
    expect(isDatabaseUnreachable({ name: "MongoServerSelectionError" })).toBe(true);
    expect(isDatabaseUnreachable({ name: "ValidationError" })).toBe(false);
    expect(isDatabaseUnreachable(new Error("x"))).toBe(false);
    expect(isDatabaseUnreachable(null)).toBe(false);
  });

  it("is skipped in tests by default, where models are mocked", async () => {
    const app = express();
    app.use(databaseGuard({ isConnected: () => false }));
    app.get("/x", (_req, res) => void res.json({ ok: true }));
    expect((await request(app).get("/x")).status).toBe(200);
  });
});
