import { afterEach, describe, expect, it, vi } from "vitest";

async function loadApi(response: () => Response) {
  vi.resetModules();
  // A known guest at load time, so the module does not start its own session restore.
  localStorage.setItem("commune_session", "0");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(response())),
  );
  return import("./api");
}

describe("API errors keep the server's code (#426)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("passes the message and the code of a database outage to the caller", async () => {
    const { api, ApiError } = await loadApi(
      () =>
        new Response(
          JSON.stringify({
            error: "The service is briefly unavailable. Try again in a moment.",
            code: "DATABASE_UNAVAILABLE",
            requestId: "r1",
          }),
          { status: 503, headers: { "Retry-After": "5" } },
        ),
    );
    const err = await api("/posts").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({
      status: 503,
      code: "DATABASE_UNAVAILABLE",
      message: "The service is briefly unavailable. Try again in a moment.",
    });
  });

  it("has no code when the host answers with a plain page", async () => {
    const { api } = await loadApi(() => new Response("<html>Bad gateway</html>", { status: 502 }));
    const err = await api("/posts").catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 502, code: undefined });
  });
});
