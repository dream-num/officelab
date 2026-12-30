import type { Request } from "express";

/** Header and cookie names the browser uses to carry its first-party analytics identifiers. */
export const ANALYTICS_DEVICE_HEADER = "x-officelab-device-id";
export const ANALYTICS_VISITOR_HEADER = "x-officelab-website-visitor-id";
export const ANALYTICS_FLOW_HEADER = "x-officelab-flow-id";
export const ANALYTICS_UPLOAD_BATCH_HEADER = "x-officelab-upload-batch-id";
export const ANALYTICS_FILE_SOURCE_HEADER = "x-officelab-file-source";
export const ANALYTICS_DEVICE_COOKIE = "officelab_device_id";
export const ANALYTICS_VISITOR_COOKIE = "officelab_website_visitor";
export const LOGIN_ATTEMPT_COOKIE = "workspace_login_attempt";

const IDENTIFIER = /^[A-Za-z0-9_-]{8,80}$/;

export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      return part.slice(index + 1).trim();
    }
  }
  return undefined;
}

function fileSource(value: string | undefined): "created" | "uploaded" | undefined {
  return value === "created" || value === "uploaded" ? value : undefined;
}

function identifier(value: string | undefined): string | undefined {
  return value !== undefined && IDENTIFIER.test(value) ? value : undefined;
}

export interface RequestAnalyticsContext {
  /** Stable anonymous browser identifier, persisted by the browser. */
  readonly deviceId: string | undefined;
  /** First website visit identifier shared with univer.ai, valid for seven days. */
  readonly websiteVisitorId: string | undefined;
  /** Client-generated identifier connecting a started flow to its completion events. */
  readonly flowId: string | undefined;
  /** Identifier shared by every file uploaded from one upload selection. */
  readonly uploadBatchId: string | undefined;
  /** Whether the opened file was created or uploaded, when the browser knows. */
  readonly fileSource: "created" | "uploaded" | undefined;
}

export function requestAnalyticsContext(request: Request): RequestAnalyticsContext {
  const header = (name: string) => {
    const value = request.headers[name];
    return Array.isArray(value) ? value[0] : value;
  };
  return {
    deviceId:
      identifier(header(ANALYTICS_DEVICE_HEADER)) ??
      identifier(readCookie(request.headers.cookie, ANALYTICS_DEVICE_COOKIE)),
    websiteVisitorId:
      identifier(header(ANALYTICS_VISITOR_HEADER)) ??
      identifier(readCookie(request.headers.cookie, ANALYTICS_VISITOR_COOKIE)),
    flowId: identifier(header(ANALYTICS_FLOW_HEADER)),
    uploadBatchId: identifier(header(ANALYTICS_UPLOAD_BATCH_HEADER)),
    fileSource: fileSource(header(ANALYTICS_FILE_SOURCE_HEADER)),
  };
}

export interface LoginAttemptCookie {
  readonly id: string;
  readonly method: string;
}

export function readLoginAttempt(header: string | undefined): LoginAttemptCookie | null {
  const raw = readCookie(header, LOGIN_ATTEMPT_COOKIE);
  if (!raw) return null;
  const separator = raw.indexOf(".");
  if (separator <= 0) return null;
  const id = raw.slice(0, separator);
  const method = raw.slice(separator + 1);
  if (!IDENTIFIER.test(id) || !/^[a-z]{3,16}$/.test(method)) return null;
  return { id, method };
}

export function loginAttemptCookieValue(attempt: LoginAttemptCookie): string {
  return `${attempt.id}.${attempt.method}`;
}
