import type { IncomingHttpHeaders } from "node:http";
import type { ViewerLocation } from "./identity.types.js";

export const NO_VIEWER_LOCATION: ViewerLocation = {
  countryCode: null,
  regionCode: null,
};

/**
 * Reads the viewer country and first-level region from the CloudFront Viewer Location headers.
 * The origin must forward them. Missing or malformed values stay null rather than guessing.
 */
export function viewerLocationFromHeaders(headers: IncomingHttpHeaders): ViewerLocation {
  const countryCode = normalizeCountry(firstHeader(headers["cloudfront-viewer-country"]));
  return {
    countryCode,
    regionCode:
      countryCode === null
        ? null
        : normalizeRegion(firstHeader(headers["cloudfront-viewer-country-region"]), countryCode),
  };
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
