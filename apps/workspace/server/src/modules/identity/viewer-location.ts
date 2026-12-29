import type { IncomingHttpHeaders } from "node:http";
import { createRequire } from "node:module";
import { isIP, isIPv4 } from "node:net";
import type { ViewerLocation } from "./identity.types.js";

export const NO_VIEWER_LOCATION: ViewerLocation = {
  countryCode: null,
  regionCode: null,
};

export interface ViewerLocationRequest {
  readonly headers: IncomingHttpHeaders;
  readonly ip?: string | undefined;
}

interface IpCountryLookup {
  init(): void;
  lookupStr(ip: string): string | null;
}

const require = createRequire(import.meta.url);
let ipCountry: IpCountryLookup | undefined;

/**
 * Reads the viewer location from the CloudFront Viewer Location headers. When they are absent,
 * resolves the client IPv4 address from X-Forwarded-For or request.ip with ip3country; that
 * fallback gives a country only.
 */
export function viewerLocationFromRequest(request: ViewerLocationRequest): ViewerLocation {
  const headerLocation = viewerLocationFromHeaders(request.headers);
  if (headerLocation.countryCode !== null) return headerLocation;
  return {
    countryCode: countryCodeFromIp(clientIp(request.headers, request.ip)),
    regionCode: null,
  };
}

export function viewerLocationFromHeaders(headers: IncomingHttpHeaders): ViewerLocation {
  const countryCode = normalizeCountry(firstHeader(headers["cloudfront-viewer-country"]));
  return {
    countryCode,
    regionCode: countryCode === null
      ? null
      : normalizeRegion(firstHeader(headers["cloudfront-viewer-country-region"]), countryCode),
  };
}

function clientIp(headers: IncomingHttpHeaders, fallback: string | undefined): string | undefined {
  const forwarded = headers["x-forwarded-for"];
  const value = Array.isArray(forwarded) ? forwarded.join(",") : forwarded;
  if (value !== undefined) {
    for (const part of value.split(",")) {
      const candidate = part.trim();
      if (candidate !== "" && isIP(candidate) !== 0) return candidate;
    }
  }
  return fallback;
}

function countryCodeFromIp(ip: string | undefined): string | null {
  const address = ipv4Address(ip);
  if (address === null) return null;
  if (ipCountry === undefined) {
    const lookup = require("ip3country") as IpCountryLookup;
    lookup.init();
    ipCountry = lookup;
  }
  const code = ipCountry.lookupStr(address);
  return typeof code === "string" ? normalizeCountry(code) : null;
}

function ipv4Address(ip: string | undefined): string | null {
  if (ip === undefined) return null;
  const address = ip.trim().replace(/%.*$/u, "");
  if (isIPv4(address)) return address;
  if (address.toLowerCase().startsWith("::ffff:")) {
    const mapped = address.slice(7);
    if (isIPv4(mapped)) return mapped;
  }
  return null;
}

function firstHeader(value: string | readonly string[] | undefined): string | undefined {
  return typeof value === "string" ? value : value?.[0];
}

function normalizeCountry(value: string | undefined): string | null {
  if (value === undefined) return null;
  const countryCode = value.trim().toUpperCase();
  if (!/^[A-Z]{2}$/u.test(countryCode) || countryCode === "XX") return null;
  return countryCode;
}

function normalizeRegion(value: string | undefined, countryCode: string): string | null {
  if (value === undefined) return null;
  let regionCode = value.trim().toUpperCase();
  if (regionCode.startsWith(`${countryCode}-`)) {
    regionCode = regionCode.slice(countryCode.length + 1);
  }
  return /^[A-Z0-9]{1,3}$/u.test(regionCode) ? regionCode : null;
}
