import { describe, expect, it } from "vitest";
import { viewerLocationFromHeaders, viewerLocationFromRequest } from "./viewer-location.js";

describe("viewerLocationFromHeaders", () => {
  it("normalizes the CloudFront viewer location headers", () => {
    expect(
      viewerLocationFromHeaders({
        "cloudfront-viewer-country": " jp ",
        "cloudfront-viewer-country-region": "13",
      }),
    ).toEqual({ countryCode: "JP", regionCode: "13" });
    expect(
      viewerLocationFromHeaders({
        "cloudfront-viewer-country": "us",
        "cloudfront-viewer-country-region": "us-ca",
      }),
    ).toEqual({ countryCode: "US", regionCode: "CA" });
  });

  it("keeps unknown, malformed, and region-only values null", () => {
    expect(viewerLocationFromHeaders({})).toEqual({ countryCode: null, regionCode: null });
    expect(
      viewerLocationFromHeaders({
        "cloudfront-viewer-country": "XX",
        "cloudfront-viewer-country-region": "CA",
      }),
    ).toEqual({ countryCode: null, regionCode: null });
    expect(
      viewerLocationFromHeaders({
        "cloudfront-viewer-country": "USA",
        "cloudfront-viewer-country-region": "CA",
      }),
    ).toEqual({ countryCode: null, regionCode: null });
    expect(
      viewerLocationFromHeaders({
        "cloudfront-viewer-country": "US",
        "cloudfront-viewer-country-region": "CALIFORNIA",
      }),
    ).toEqual({ countryCode: "US", regionCode: null });
    expect(
      viewerLocationFromHeaders({
        "cloudfront-viewer-country-region": "CA",
      }),
    ).toEqual({ countryCode: null, regionCode: null });
  });
});

describe("viewerLocationFromRequest", () => {
  it("prefers the CloudFront headers over an IP address", () => {
    expect(
      viewerLocationFromRequest({
        headers: {
          "cloudfront-viewer-country": "JP",
          "cloudfront-viewer-country-region": "13",
          "x-forwarded-for": "8.8.8.8",
        },
        ip: "8.8.8.8",
      }),
    ).toEqual({ countryCode: "JP", regionCode: "13" });
  });

  it("falls back to the first IPv4 address in X-Forwarded-For with ip3country", () => {
    expect(
      viewerLocationFromRequest({
        headers: { "x-forwarded-for": "8.8.8.8, 10.0.0.1" },
        ip: "127.0.0.1",
      }),
    ).toEqual({ countryCode: "US", regionCode: null });
    expect(
      viewerLocationFromRequest({
        headers: { "x-forwarded-for": "114.114.114.114" },
      }),
    ).toEqual({ countryCode: "CN", regionCode: null });
  });

  it("falls back to request.ip when there is no X-Forwarded-For", () => {
    expect(
      viewerLocationFromRequest({ headers: {}, ip: "81.2.69.142" }),
    ).toEqual({ countryCode: "GB", regionCode: null });
    expect(
      viewerLocationFromRequest({ headers: {}, ip: "127.0.0.1" }),
    ).toEqual({ countryCode: null, regionCode: null });
    expect(
      viewerLocationFromRequest({
        headers: { "x-forwarded-for": "unknown, not-an-ip" },
        ip: "8.8.8.8",
      }),
    ).toEqual({ countryCode: "US", regionCode: null });
  });

  it("uses the IP when the CloudFront country is unknown or malformed", () => {
    expect(
      viewerLocationFromRequest({
        headers: {
          "cloudfront-viewer-country": "XX",
          "x-forwarded-for": "114.114.114.114",
        },
      }),
    ).toEqual({ countryCode: "CN", regionCode: null });
    expect(
      viewerLocationFromRequest({
        headers: {
          "cloudfront-viewer-country": "USA",
          "x-forwarded-for": "8.8.8.8",
        },
      }),
    ).toEqual({ countryCode: "US", regionCode: null });
  });

  it("accepts IPv4-mapped IPv6 addresses and ignores other IPv6 addresses", () => {
    expect(
      viewerLocationFromRequest({
        headers: { "x-forwarded-for": "::ffff:8.8.8.8" },
      }),
    ).toEqual({ countryCode: "US", regionCode: null });
    expect(
      viewerLocationFromRequest({
        headers: { "x-forwarded-for": "2001:4860:4860::8888" },
      }),
    ).toEqual({ countryCode: null, regionCode: null });
  });
});
