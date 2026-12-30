import { PostHog } from "posthog-node";
import { logger } from "../../logging/logger.js";

/** Analytics configuration read from the server environment. Null disables every report. */
export interface AnalyticsConfig {
  readonly apiKey: string;
  readonly host: string;
  readonly excludedUserIds: ReadonlySet<string>;
  readonly excludedEmails: ReadonlySet<string>;
  readonly excludedEmailDomains: ReadonlySet<string>;
}

/** The explicit OfficeLab product events this server can send. */
export type OfficelabServerEvent =
  | "officelab_user_registered"
  | "officelab_login_attempted"
  | "officelab_login_succeeded"
  | "officelab_file_created"
  | "officelab_file_opened"
  | "officelab_file_saved"
  | "officelab_upload_completed";

export type AnalyticsProperties = Record<string, string | number | boolean | null | undefined>;

/**
 * The product analytics boundary. A deployment without a PostHog project key gets a no-op
 * implementation, so every call site stays unconditional and analytics never blocks a request.
 */
export interface WorkspaceAnalytics {
  readonly enabled: boolean;
  capture(event: OfficelabServerEvent, distinctId: string, properties: AnalyticsProperties): void;
  alias(previousDistinctId: string, distinctId: string): void;
  /** Sends an event about a User unless the configured exclusion lists cover that User. */
  captureUser(event: OfficelabServerEvent, userId: string, properties: AnalyticsProperties): void;
  isExcludedUser(userId: string): boolean;
  isExcludedEmail(email: string | null | undefined): boolean;
  close(): Promise<void>;
}

const NOOP_ANALYTICS: WorkspaceAnalytics = {
  enabled: false,
  capture() {},
  alias() {},
  captureUser() {},
  isExcludedUser() {
    return false;
  },
  isExcludedEmail() {
    return false;
  },
  async close() {},
};

export function createNoopAnalytics(): WorkspaceAnalytics {
  return NOOP_ANALYTICS;
}

export interface AnalyticsClientLike {
  capture(message: {
    readonly distinctId: string;
    readonly event: string;
    readonly properties: AnalyticsProperties;
    readonly disableGeoip?: boolean;
  }): void;
  alias(message: { readonly distinctId: string; readonly alias: string }): void;
  shutdown(): Promise<void>;
}

export function createWorkspaceAnalytics(
  config: AnalyticsConfig | null,
  injectedClient?: AnalyticsClientLike,
): WorkspaceAnalytics {
  if (!config) return NOOP_ANALYTICS;
  const client: AnalyticsClientLike =
    injectedClient ??
    new PostHog(config.apiKey, {
      host: config.host,
      // Send in small batches in the background; a failed request never reaches the caller.
      flushAt: 20,
      flushInterval: 10_000,
      // The server must never attribute events to the pod's own egress IP. Call sites pass the
      // country code observed on the user's request instead.
      disableGeoip: true,
      fetchRetryCount: 1,
    });
  const excluded = (userId: string) => config.excludedUserIds.has(userId);
  const base = { app: "officelab", surface: "server" } as const;

  function capture(
    event: OfficelabServerEvent,
    distinctId: string,
    properties: AnalyticsProperties,
  ) {
    try {
      client.capture({
        distinctId,
        event,
        properties: { ...properties, ...base },
        disableGeoip: true,
      });
    } catch (error) {
      logger.warn({ err: error, event }, "PostHog capture failed");
    }
  }

  return {
    enabled: true,
    capture,
    alias(previousDistinctId, distinctId) {
      if (!previousDistinctId || previousDistinctId === distinctId) return;
      try {
        client.alias({ distinctId, alias: previousDistinctId });
      } catch (error) {
        logger.warn({ err: error }, "PostHog alias failed");
      }
    },
    captureUser(event, userId, properties) {
      if (excluded(userId)) return;
      capture(event, userId, properties);
    },
    isExcludedUser: excluded,
    isExcludedEmail(email) {
      if (!email) return false;
      const normalized = email.trim().toLowerCase();
      if (config.excludedEmails.has(normalized)) return true;
      const domain = normalized.slice(normalized.lastIndexOf("@") + 1);
      return config.excludedEmailDomains.has(domain);
    },
    async close() {
      try {
        await client.shutdown();
      } catch (error) {
        logger.warn({ err: error }, "PostHog shutdown failed");
      }
    },
  };
}

/** Parses a comma-separated list from the environment. */
export function analyticsList(value: string | undefined): ReadonlySet<string> {
  return new Set(
    (value ?? "")
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter((item) => item.length > 0),
  );
}
