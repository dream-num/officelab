import { afterEach, describe, expect, it, vi } from "vitest";
import {
  captureAgentRequestAccepted,
  captureOfficelab,
  identifyOfficelabUser,
  setAnalyticsTransportForTests,
  startOfficelabAnalytics,
  type AnalyticsTransport,
} from "./analytics";

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

function installBrowser(url: string) {
  const storage = memoryStorage();
  const location = new URL(url);
  const windowStub = {
    location,
    localStorage: storage,
    doNotTrack: "0",
  };
  const documentStub = {
    cookie: "",
    documentElement: { lang: "en" },
  };
  vi.stubGlobal("window", windowStub);
  vi.stubGlobal("document", documentStub);
  vi.stubGlobal("navigator", { globalPrivacyControl: false, doNotTrack: "0" });
  return { storage, location, documentStub };
}

afterEach(() => {
  vi.unstubAllGlobals();
  setAnalyticsTransportForTests(null);
});

describe("officelab browser analytics", () => {
  it("sends only explicit events with allowlisted, PII-free properties", () => {
    installBrowser("https://officelab.example/nodes/1");
    const events: { event: string; properties: Record<string, unknown> }[] = [];
    const transport: AnalyticsTransport = {
      capture(event, properties) {
        events.push({ event, properties });
      },
      identify() {},
      reset() {},
    };
    setAnalyticsTransportForTests(transport);

    captureOfficelab("officelab_file_create_started", {
      file_type: "sheet",
      flow_id: "cf-1",
      email: "person@example.com",
      file_name: "private.xlsx",
    });

    expect(events).toHaveLength(1);
    expect(events[0]?.event).toBe("officelab_file_create_started");
    expect(events[0]?.properties).toMatchObject({
      app: "officelab",
      surface: "web",
      schema_version: 1,
      file_type: "sheet",
      flow_id: "cf-1",
    });
    expect(events[0]?.properties).not.toHaveProperty("email");
    expect(events[0]?.properties).not.toHaveProperty("file_name");
  });

  it("persists a seven-day website visitor id and sends it with arrival", () => {
    const { storage } = installBrowser(
      "https://officelab.example/?website_visitor_id=visitor-123456&ref=website",
    );
    const events: { event: string; properties: Record<string, unknown> }[] = [];
    setAnalyticsTransportForTests({
      capture(event, properties) {
        events.push({ event, properties });
      },
      identify() {},
      reset() {},
    });

    const visitor = startOfficelabAnalytics();
    expect(visitor?.id).toBe("visitor-123456");
    expect(events[0]?.event).toBe("officelab_arrival");
    expect(events[0]?.properties.website_visitor_id).toBe("visitor-123456");
    expect(events[0]?.properties.ref).toBe("website");
    const stored = JSON.parse(storage.getItem("officelab_website_visitor") ?? "{}") as {
      id: string;
      expiresAt: number;
    };
    expect(stored.id).toBe("visitor-123456");
    expect(stored.expiresAt).toBeGreaterThan(Date.now());
  });

  it("does not record anything without a transport", () => {
    installBrowser("https://officelab.example/");
    setAnalyticsTransportForTests(null);
    expect(startOfficelabAnalytics()).toBeNull();
    captureOfficelab("officelab_arrival", {});
  });

  it("records an Agent request only for an identified human user", () => {
    installBrowser("https://officelab.example/agents");
    const events: string[] = [];
    setAnalyticsTransportForTests({
      capture(event) {
        events.push(event);
      },
      identify() {},
      reset() {},
    });

    captureAgentRequestAccepted();
    expect(events).toEqual([]);

    identifyOfficelabUser("user-1");
    captureAgentRequestAccepted();
    expect(events).toEqual(["officelab_agent_request_accepted"]);
  });
});
