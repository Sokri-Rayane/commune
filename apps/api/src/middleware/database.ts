import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { env } from "../config/env.js";
import { AppError } from "../utils/errors.js";

/** Seconds a client should wait before trying again while the database is unreachable. */
export const DATABASE_RETRY_AFTER = 5;

export const DATABASE_UNAVAILABLE_MESSAGE =
  "The service is briefly unavailable. Try again in a moment.";

/** The error every request gets while the database cannot be reached. */
export const databaseUnavailable = () =>
  new AppError(503, DATABASE_UNAVAILABLE_MESSAGE, "DATABASE_UNAVAILABLE");

/** Driver errors that mean the database could not be reached, not that a query was wrong. */
const UNREACHABLE = new Set([
  "MongooseServerSelectionError",
  "MongoServerSelectionError",
  "MongoNetworkError",
  "MongoNetworkTimeoutError",
  "MongoTopologyClosedError",
]);

export function isDatabaseUnreachable(err: unknown): boolean {
  const name = (err as { name?: unknown } | null)?.name;
  return typeof name === "string" && UNREACHABLE.has(name);
}

/** Health checks answer even when the database is down: that is how its state is reported. */
const HEALTH = /^\/api\/health(\/|$)/;

interface GuardOptions {
  isConnected?: () => boolean;
  skip?: () => boolean;
}

/**
 * Fails fast while the connection is down, instead of letting every request wait for the
 * driver's server selection timeout (8 seconds) and then fail anyway. Both entry points connect
 * before serving, so a connection that is not open here was lost and the driver is reconnecting.
 */
export function databaseGuard({
  isConnected = () => mongoose.connection.readyState === 1,
  // Tests use mocked models without a connection, like the rate limiters skip in tests.
  skip = () => env.NODE_ENV === "test",
}: GuardOptions = {}): RequestHandler {
  return (req, _res, next) => {
    if (skip() || HEALTH.test(req.originalUrl) || isConnected()) return next();
    next(databaseUnavailable());
  };
}
