import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createSqliteTestApplication,
  type SqliteTestApplication,
} from "../support/sqlite/test-application.js";

let application: SqliteTestApplication | undefined;
let server: Server | undefined;
let directory: string | undefined;

afterEach(async () => {
  if (server?.listening) {
    await new Promise<void>((resolve, reject) =>
      server!.close((error) => (error ? reject(error) : resolve())),
    );
  }
  await application?.close();
  if (directory) rmSync(directory, { recursive: true, force: true });
  application = undefined;
  server = undefined;
  directory = undefined;
});

async function start(): Promise<string> {
  directory = mkdtempSync(join(tmpdir(), "univer-account-location-"));
  application = await createSqliteTestApplication({
    host: "127.0.0.1",
    port: 0,
    database: {
      provider: "sqlite",
      filename: join(directory, "product.sqlite"),
      collaborationFilename: join(directory, "collaboration.sqlite"),
    },
    secureCookies: false,
    sessionTtlMs: 60_000,
  });
  server = createServer(application.app);
  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(0, "127.0.0.1", () => {
      server!.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Server did not expose a TCP address");
  return `http://127.0.0.1:${address.port}`;
}

async function register(origin: string, username: string, headers: Record<string, string> = {}) {
  return fetch(`${origin}/api/auth/password/register`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({
      username,
      displayName: username,
      password: "correct horse battery staple",
    }),
  });
}

describe("account network location", () => {
  it("stores the CloudFront viewer country and region from sign-up headers", async () => {
    const origin = await start();
    const response = await register(origin, "located", {
      "cloudfront-viewer-country": " us ",
      "cloudfront-viewer-country-region": "ca",
    });
    expect(response.status).toBe(201);
    const view = (await response.json()) as {
      user: { id: string; countryCode: string | null; regionCode: string | null };
    };
    expect(view.user).toMatchObject({ countryCode: "US", regionCode: "CA" });
    expect(
      application!.database.connection
        .prepare("SELECT country_code, region_code FROM users WHERE id = ?")
        .get(view.user.id),
    ).toEqual({ country_code: "US", region_code: "CA" });

    const cookie = response.headers.get("set-cookie")?.split(";", 1)[0] ?? "";
    const session = await (await fetch(`${origin}/api/session`, { headers: { cookie } })).json();
    expect(session).toMatchObject({
      authenticated: true,
      user: { id: view.user.id, countryCode: "US", regionCode: "CA" },
    });
  });

  it("stores null when the viewer headers are missing, unknown, or malformed", async () => {
    const origin = await start();
    const missing = await register(origin, "no-location");
    expect(missing.status).toBe(201);
    expect(((await missing.json()) as { user: unknown }).user).toMatchObject({
      countryCode: null,
      regionCode: null,
    });

    const unknown = await register(origin, "unknown-location", {
      "cloudfront-viewer-country": "XX",
      "cloudfront-viewer-country-region": "CA",
    });
    expect(unknown.status).toBe(201);
    expect(((await unknown.json()) as { user: unknown }).user).toMatchObject({
      countryCode: null,
      regionCode: null,
    });

    const malformed = await register(origin, "malformed-location", {
      "cloudfront-viewer-country": "USA",
      "cloudfront-viewer-country-region": "CALIFORNIA",
    });
    expect(malformed.status).toBe(201);
    expect(((await malformed.json()) as { user: unknown }).user).toMatchObject({
      countryCode: null,
      regionCode: null,
    });
  });

  it("falls back to the client IP from X-Forwarded-For when the viewer headers are absent", async () => {
    const origin = await start();
    const response = await register(origin, "ip-located", {
      "x-forwarded-for": "8.8.8.8, 10.0.0.1",
    });
    expect(response.status).toBe(201);
    const view = (await response.json()) as {
      user: { id: string; countryCode: string | null; regionCode: string | null };
    };
    expect(view.user).toMatchObject({ countryCode: "US", regionCode: null });
    expect(
      application!.database.connection
        .prepare("SELECT country_code, region_code FROM users WHERE id = ?")
        .get(view.user.id),
    ).toEqual({ country_code: "US", region_code: null });

    const headed = await register(origin, "header-located", {
      "cloudfront-viewer-country": "JP",
      "cloudfront-viewer-country-region": "13",
      "x-forwarded-for": "8.8.8.8",
    });
    expect(headed.status).toBe(201);
    expect(((await headed.json()) as { user: unknown }).user).toMatchObject({
      countryCode: "JP",
      regionCode: "13",
    });
  });
});
