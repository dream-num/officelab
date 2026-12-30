import { describe, expect, it } from "vitest";
import {
  analyticsList,
  createNoopAnalytics,
  createWorkspaceAnalytics,
  type AnalyticsClientLike,
  type AnalyticsProperties,
} from "./analytics.js";
import { readLoginAttempt, requestAnalyticsContext } from "./request.js";

describe("workspace analytics", () => {
  it("is a no-op without a project key", () => {
    const analytics = createWorkspaceAnalytics(null);
    expect(analytics.enabled).toBe(false);
    expect(() =>
      analytics.capture("officelab_file_created", "user", { resource_id: "r" }),
    ).not.toThrow();
    expect(() => analytics.captureUser("officelab_file_created", "user", {})).not.toThrow();
    expect(analytics.isExcludedEmail("someone@example.com")).toBe(false);
    expect(createNoopAnalytics().enabled).toBe(false);
  });

  it("sends explicit events without GeoIP and drops excluded accounts", async () => {
    const calls: {
      event: string;
      distinctId: string;
      properties: AnalyticsProperties;
      disableGeoip?: boolean;
    }[] = [];
    const aliases: { distinctId: string; alias: string }[] = [];
    const client: AnalyticsClientLike = {
      capture(message) {
        calls.push(message);
      },
      alias(message) {
        aliases.push(message);
      },
      async shutdown() {},
    };
    const analytics = createWorkspaceAnalytics(
      {
        apiKey: "phc_test",
        host: "https://us.i.posthog.com",
        excludedUserIds: new Set(["internal-1"]),
        excludedEmails: new Set(["tester@internal.test"]),
        excludedEmailDomains: new Set(["internal.test"]),
      },
      client,
    );

    analytics.captureUser("officelab_file_created", "user-1", {
      resource_id: "r1",
      file_type: "sheet",
    });
    analytics.captureUser("officelab_file_created", "internal-1", { resource_id: "r2" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      distinctId: "user-1",
      event: "officelab_file_created",
      properties: { app: "officelab", surface: "server", resource_id: "r1", file_type: "sheet" },
      disableGeoip: true,
    });
    expect(analytics.isExcludedEmail("OTHER@INTERNAL.TEST")).toBe(true);
    expect(analytics.isExcludedEmail("user@example.com")).toBe(false);

    analytics.alias("device-1", "user-1");
    expect(aliases).toEqual([{ distinctId: "user-1", alias: "device-1" }]);
    await analytics.close();
  });

  it("parses comma-separated exclusion lists", () => {
    expect([...analyticsList(" A@x.com, b@y.com ,, ")]).toEqual(["a@x.com", "b@y.com"]);
    expect([...analyticsList(undefined)]).toEqual([]);
  });
});

describe("request analytics context", () => {
  it("reads first-party headers and cookies and rejects malformed identifiers", () => {
    const context = requestAnalyticsContext({
      headers: {
        "x-officelab-device-id": "device-123456",
        cookie: "officelab_website_visitor=visitor-123456; other=x",
      },
    } as never);
    expect(context.deviceId).toBe("device-123456");
    expect(context.websiteVisitorId).toBe("visitor-123456");
    expect(context.flowId).toBeUndefined();

    const invalid = requestAnalyticsContext({
      headers: { "x-officelab-device-id": "bad id!" },
    } as never);
    expect(invalid.deviceId).toBeUndefined();
  });

  it("parses login attempt cookies", () => {
    expect(readLoginAttempt("workspace_login_attempt=attempt-1234.email")).toEqual({
      id: "attempt-1234",
      method: "email",
    });
    expect(readLoginAttempt("workspace_login_attempt=nope")).toBeNull();
  });
});
