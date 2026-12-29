import { describe, expect, it } from "vitest";
import { viewerLocationFromHeaders } from "./viewer-location.js";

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
