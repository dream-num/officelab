import createClient from "openapi-fetch";
import type { paths } from "../../../../generated/http/schema.js";
import { fileSourceOf, officelabFlowHeaders, officelabRequestHeaders } from "../analytics/analytics";

export const api = createClient<paths>({
  baseUrl: "/",
  credentials: "include",
});

// Analytics identifiers travel on same-origin API requests so server events join the same person
// and the same cross-site visit. The server treats every one of them as optional metadata.
api.use({
  onRequest({ request }) {
    const headers = { ...officelabRequestHeaders(), ...officelabFlowHeaders() };
    const pathname = new URL(request.url).pathname;
    const opened = /^\/api\/resources\/([^/]+)\/open$/u.exec(pathname);
    if (opened) {
      const source = fileSourceOf(decodeURIComponent(opened[1] ?? ""));
      if (source !== "unknown") headers["x-officelab-file-source"] = source;
    }
    for (const [name, value] of Object.entries(headers)) {
      if (value && !request.headers.has(name)) request.headers.set(name, value);
    }
    return request;
  },
});
