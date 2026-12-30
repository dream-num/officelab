import posthog from "posthog-js";

export type OfficelabClientEvent =
  | "officelab_arrival"
  | "officelab_file_create_started"
  | "officelab_file_created"
  | "officelab_file_saved"
  | "officelab_upload_clicked"
  | "officelab_upload_completed"
  | "officelab_file_active_10s"
  | "officelab_file_usage_session"
  | "officelab_agent_request_accepted";

export type AnalyticsProperties = Record<string, string | number | boolean | null | undefined>;

/** The explicit property allowlist every browser event passes through. No PII or file content. */
const ALLOWED_PROPERTIES = new Set([
  "app",
  "surface",
  "schema_version",
  "page_path",
  "locale",
  "website_visitor_id",
  "device_id",
  "ref",
  "placement",
  "destination",
  "method",
  "is_new_account",
  "user_id",
  "flow_id",
  "upload_batch_id",
  "file_type",
  "source",
  "resource_id",
  "node_id",
  "save_source",
  "save_result",
  "session_id",
  "active_ms",
  "opened",
  "edited",
  "saved",
  "agent_surface",
  "entry",
  "end_reason",
  "file_count",
]);

const EVENTS = new Set<string>([
  "officelab_arrival",
  "officelab_file_create_started",
  "officelab_file_created",
  "officelab_file_saved",
  "officelab_upload_clicked",
  "officelab_upload_completed",
  "officelab_file_active_10s",
  "officelab_file_usage_session",
  "officelab_agent_request_accepted",
]);

const DEVICE_KEY = "officelab_device_id";
const VISITOR_KEY = "officelab_website_visitor";
const VISITOR_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const EXCLUDED_KEY = "officelab_analytics_excluded";
const IDENTIFIER = /^[A-Za-z0-9_-]{8,80}$/;

interface EnvConfig {
  readonly key: string;
  readonly host: string;
  readonly excludedUserIds: ReadonlySet<string>;
}

function readEnv(): EnvConfig {
  const env =
    (import.meta as unknown as { readonly env?: Record<string, string | undefined> }).env ?? {};
  return {
    key: (env.VITE_POSTHOG_KEY ?? "").trim(),
    host: (env.VITE_POSTHOG_HOST ?? "").trim().replace(/\/+$/u, "") || "https://us.i.posthog.com",
    excludedUserIds: new Set(
      (env.VITE_POSTHOG_EXCLUDED_USER_IDS ?? "")
        .split(",")
        .map((value) => value.trim())
        .filter((value) => value.length > 0),
    ),
  };
}

function storageGet(storage: Storage, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(storage: Storage, key: string, value: string): void {
  try {
    storage.setItem(key, value);
  } catch {
    // Storage can be unavailable; analytics stays best-effort.
  }
}

function randomId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function")
    return `ol-${crypto.randomUUID()}`;
  return `ol-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function browserDeclinesAnalytics(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & { readonly globalPrivacyControl?: boolean };
  return (
    nav.globalPrivacyControl === true ||
    nav.doNotTrack === "1" ||
    (window as unknown as { readonly doNotTrack?: string }).doNotTrack === "1"
  );
}

export interface AnalyticsTransport {
  capture(event: string, properties: AnalyticsProperties): void;
  identify(userId: string): void;
  reset(): void;
}

interface Runtime {
  readonly enabled: boolean;
  readonly config: EnvConfig;
  readonly transport: AnalyticsTransport | null;
  excluded: boolean;
}

let runtime: Runtime | null = null;
let identifiedUserId: string | null = null;

function initialRuntime(): Runtime {
  const config = readEnv();
  const eligible =
    typeof window !== "undefined" &&
    typeof document !== "undefined" &&
    (import.meta as unknown as { readonly env?: { readonly PROD?: boolean } }).env?.PROD === true &&
    config.key.length > 0 &&
    !browserDeclinesAnalytics();
  if (!eligible) return { enabled: false, config, transport: null, excluded: false };
  try {
    posthog.init(config.key, {
      api_host: config.host,
      defaults: "2026-05-30",
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      capture_dead_clicks: false,
      capture_exceptions: false,
      disable_session_recording: true,
      disable_surveys: true,
      advanced_disable_flags: true,
      person_profiles: "identified_only",
      persistence: "localStorage",
      persistence_name: "officelab-analytics",
      // Consent is implemented with GPC/DNT and deployment config, not PostHog's own banner.
      respect_dnt: false,
      ip: false,
      save_referrer: false,
      save_campaign_params: false,
      capture_heatmaps: false,
      capture_performance: false,
      disable_external_dependency_loading: true,
      request_batching: false,
      before_send: (event) => {
        if (!event || !runtime?.enabled || !EVENTS.has(event.event)) return null;
        event.properties = Object.fromEntries(
          Object.entries(event.properties).filter(([key]) => ALLOWED_PROPERTIES.has(key)),
        );
        delete event.$set;
        delete event.$set_once;
        return event;
      },
    });
  } catch {
    return { enabled: false, config, transport: null, excluded: false };
  }
  return {
    enabled: true,
    config,
    excluded: false,
    transport: {
      capture(event, properties) {
        try {
          posthog.capture(event, properties, { transport: "sendBeacon" });
        } catch {
          // A telemetry failure must never change a user action's outcome.
        }
      },
      identify(userId) {
        try {
          posthog.identify(userId);
        } catch {
          // Ignore blocked SDK calls.
        }
      },
      reset() {
        try {
          posthog.reset();
        } catch {
          // Ignore blocked SDK calls.
        }
      },
    },
  };
}

function currentRuntime(): Runtime {
  runtime ??= initialRuntime();
  return runtime;
}

/** Test-only injection of a transport; a null transport forces the disabled state. */
export function setAnalyticsTransportForTests(transport: AnalyticsTransport | null): void {
  runtime = {
    enabled: transport !== null,
    config: { key: "test", host: "https://us.i.posthog.com", excludedUserIds: new Set() },
    transport,
    excluded: false,
  };
}

function deviceId(): string {
  const existing = storageGet(window.localStorage, DEVICE_KEY);
  if (existing && IDENTIFIER.test(existing)) return existing;
  const created = randomId();
  storageSet(window.localStorage, DEVICE_KEY, created);
  try {
    document.cookie = `${DEVICE_KEY}=${encodeURIComponent(created)}; Max-Age=31536000; Path=/; SameSite=Lax`;
  } catch {
    // Cookies can be blocked independently of local storage.
  }
  return created;
}

export interface WebsiteVisitor {
  readonly id: string;
  readonly ref: string | null;
}

function persistVisitor(id: string): void {
  storageSet(
    window.localStorage,
    VISITOR_KEY,
    JSON.stringify({ id, expiresAt: Date.now() + VISITOR_TTL_MS }),
  );
  try {
    document.cookie = `officelab_website_visitor=${encodeURIComponent(id)}; Max-Age=${VISITOR_TTL_MS / 1000}; Path=/; SameSite=Lax`;
  } catch {
    // Cookies can be blocked; the registration header still carries the value.
  }
}

/** Reads a stored visitor id, ignoring expired or malformed values. */
export function storedWebsiteVisitorId(): string | null {
  if (typeof window === "undefined") return null;
  const raw = storageGet(window.localStorage, VISITOR_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { readonly id?: unknown; readonly expiresAt?: unknown };
    if (typeof parsed.id !== "string" || !IDENTIFIER.test(parsed.id)) return null;
    if (typeof parsed.expiresAt !== "number" || parsed.expiresAt <= Date.now()) {
      window.localStorage.removeItem(VISITOR_KEY);
      return null;
    }
    return parsed.id;
  } catch {
    return null;
  }
}

/** Captures the first product screen, persists the website visitor for seven days, and returns it. */
export function startOfficelabAnalytics(): WebsiteVisitor | null {
  const state = currentRuntime();
  if (!state.enabled) return null;
  if (typeof window === "undefined") return null;
  const url = new URL(window.location.href);
  const fromUrl = url.searchParams.get("website_visitor_id");
  const ref = url.searchParams.get("ref");
  if (fromUrl && IDENTIFIER.test(fromUrl)) persistVisitor(fromUrl);
  const id = storedWebsiteVisitorId() ?? (fromUrl && IDENTIFIER.test(fromUrl) ? fromUrl : null);
  const visitor = { id: id ?? "", ref: ref && ref.length <= 64 ? ref : null };
  captureOfficelab("officelab_arrival", {
    page_path: url.pathname,
    ref: visitor.ref,
    website_visitor_id: visitor.id || null,
  });
  return visitor;
}

export function captureOfficelab(
  event: OfficelabClientEvent,
  properties: AnalyticsProperties = {},
): void {
  const state = currentRuntime();
  if (!state.enabled || state.excluded || state.transport === null || typeof window === "undefined")
    return;
  const filtered: AnalyticsProperties = {
    app: "officelab",
    surface: "web",
    schema_version: 1,
    page_path: window.location.pathname,
    locale: document.documentElement.lang || undefined,
    ...properties,
  };
  const clean = Object.fromEntries(
    Object.entries(filtered).filter(
      ([key, value]) => ALLOWED_PROPERTIES.has(key) && value !== undefined,
    ),
  );
  state.transport.capture(event, clean);
}

export function identifyOfficelabUser(userId: string | null): void {
  const state = currentRuntime();
  if (!state.enabled) return;
  identifiedUserId = userId;
  if (userId === null) {
    state.excluded = false;
    state.transport?.reset();
    return;
  }
  state.excluded =
    state.config.excludedUserIds.has(userId) ||
    storageGet(window.localStorage, EXCLUDED_KEY) === userId;
  if (state.excluded) {
    storageSet(window.localStorage, EXCLUDED_KEY, userId);
    return;
  }
  state.transport?.identify(userId);
}

/** Headers the API client attaches so server events carry the same identifiers. */
export function officelabRequestHeaders(): Record<string, string> {
  const state = currentRuntime();
  if (!state.enabled || state.excluded || typeof window === "undefined") return {};
  const headers: Record<string, string> = { "x-officelab-device-id": deviceId() };
  const visitor = storedWebsiteVisitorId();
  if (visitor) headers["x-officelab-website-visitor-id"] = visitor;
  return headers;
}

export function officelabDeviceId(): string | undefined {
  const state = currentRuntime();
  if (!state.enabled || state.excluded || typeof window === "undefined") return undefined;
  return deviceId();
}

let currentFlowId: string | null = null;
let currentUploadBatchId: string | null = null;
let currentFileSource: string | null = null;

/** Runs `callback` while API requests carry the given flow id. The middleware reads it synchronously. */
export function runWithFlowId<T>(flowId: string, callback: () => T): T {
  currentFlowId = flowId;
  try {
    return callback();
  } finally {
    currentFlowId = null;
  }
}

export function runWithUploadBatchId<T>(batchId: string, callback: () => T): T {
  currentUploadBatchId = batchId;
  try {
    return callback();
  } finally {
    currentUploadBatchId = null;
  }
}

export function runWithFileSource<T>(source: string, callback: () => T): T {
  currentFileSource = source;
  try {
    return callback();
  } finally {
    currentFileSource = null;
  }
}

export function officelabFlowHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  if (currentFlowId) headers["x-officelab-flow-id"] = currentFlowId;
  if (currentUploadBatchId) headers["x-officelab-upload-batch-id"] = currentUploadBatchId;
  if (currentFileSource) headers["x-officelab-file-source"] = currentFileSource;
  return headers;
}

const SOURCES_KEY = "officelab_file_sources";

export function rememberFileSource(resourceId: string, source: "created" | "uploaded"): void {
  if (typeof window === "undefined") return;
  try {
    const parsed = JSON.parse(storageGet(window.localStorage, SOURCES_KEY) ?? "{}") as Record<
      string,
      string
    >;
    parsed[resourceId] = source;
    const entries = Object.entries(parsed).slice(-500);
    storageSet(window.localStorage, SOURCES_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Best-effort attribution.
  }
}

export function fileSourceOf(resourceId: string | undefined): "created" | "uploaded" | "unknown" {
  if (!resourceId || typeof window === "undefined") return "unknown";
  try {
    const parsed = JSON.parse(storageGet(window.localStorage, SOURCES_KEY) ?? "{}") as Record<
      string,
      string
    >;
    const value = parsed[resourceId];
    return value === "created" || value === "uploaded" ? value : "unknown";
  } catch {
    return "unknown";
  }
}

export function newAnalyticsId(prefix: string): string {
  return `${prefix}-${randomId()}`;
}

/** Emits the start of an upload selection and returns the batch id shared by its files. */
export function beginUploadBatch(fileCount: number, entry: "picker" | "drop"): string {
  const uploadBatchId = newAnalyticsId("ub");
  captureOfficelab("officelab_upload_clicked", {
    upload_batch_id: uploadBatchId,
    file_count: fileCount,
    entry,
  });
  return uploadBatchId;
}

/** True only for a signed-in, non-excluded human account. */
export function currentAnalyticsUserId(): string | null {
  const state = currentRuntime();
  if (!state.enabled || state.excluded) return null;
  return identifiedUserId;
}

/**
 * Records one user-initiated browser Agent request after the local runtime accepted it.
 * Agent accounts, automatic tool calls, and merely opening the Agents entry never call this.
 */
export function captureAgentRequestAccepted(): void {
  const userId = currentAnalyticsUserId();
  if (!userId) return;
  captureOfficelab("officelab_agent_request_accepted", {
    user_id: userId,
    agent_surface: "browser_agent",
  });
}
