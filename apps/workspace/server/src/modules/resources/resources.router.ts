import { json, Router } from "express";
import { readWithPreviewFallback, type IdentityModule } from "../identity/index.js";
import type { ResourcesModule } from "./resources.service.js";
import { requestAnalyticsContext, type WorkspaceAnalytics } from "../../integrations/analytics/index.js";
import { viewerLocationFromRequest } from "../identity/viewer-location.js";

export function createResourcesRouter(options: {
  readonly identity: IdentityModule;
  readonly resources: ResourcesModule;
  readonly analytics: WorkspaceAnalytics;
}): Router {
  const router = Router();
  router.use(json({ limit: "1mb" }));

  router.post("/resources", async (request, response) => {
    const session = await options.identity.requireSession(request.headers.cookie);
    const result = await options.resources.create(
      session.user.id,
      request.headers["idempotency-key"],
      request.body
    );
    if (result.status === 202) {
      response
        .status(202)
        .location(
          `/api/operations/${encodeURIComponent(result.body.operation.id)}`
        )
        .json(result.body);
      return;
    }
    if (result.status === 201 && session.user.kind === "human" && "node" in result.body) {
      const resource = result.body.node.resource;
      if (resource) {
        const context = requestAnalyticsContext(request);
        options.analytics.captureUser("officelab_file_created", session.user.id, {
          resource_id: resource.id,
          node_id: result.body.node.id,
          file_type: resource.kind === "univer" ? resource.unitType : resource.mediaType,
          source: "new",
          country_code: viewerLocationFromRequest(request).countryCode,
          flow_id: context.flowId ?? null,
          website_visitor_id: context.websiteVisitorId ?? null,
        });
      }
    }
    response.status(result.status).json(result.body);
  });

  router.get("/resources/:resourceId", async (request, response) => {
    const session = await options.identity.requireSession(request.headers.cookie);
    response.json(
      await options.resources.get(
        session.user.id,
        requiredParameter(request.params.resourceId)
      )
    );
  });

  router.get("/unit-resources/:unitId", async (request, response) => {
    const reader = await options.identity.getReader(request.headers.cookie);
    const unitId = requiredParameter(request.params.unitId);
    response.setHeader("Cache-Control", "private, no-store");
    response.json(
      await readWithPreviewFallback(reader, (userId) =>
        options.resources.getByUnit(userId, unitId)
      )
    );
  });

  router.post("/resources/:resourceId/open", async (request, response) => {
    const reader = await options.identity.getReader(request.headers.cookie);
    const resourceId = requiredParameter(request.params.resourceId);
    response.setHeader("Cache-Control", "private, no-store");
    const opened = await readWithPreviewFallback(reader, (userId) =>
      options.resources.open(userId, resourceId)
    );
    if (reader.kind === "user") {
      const session = await options.identity.getSession(request.headers.cookie);
      if (session.authenticated && session.user.kind === "human" && session.user.id === reader.userId) {
        const context = requestAnalyticsContext(request);
        options.analytics.captureUser("officelab_file_opened", session.user.id, {
          resource_id: opened.resource.id,
          node_id: opened.resource.nodeId,
          file_type: opened.resource.kind === "univer" ? opened.resource.unitType : opened.resource.mediaType,
          source: context.fileSource ?? null,
          country_code: viewerLocationFromRequest(request).countryCode,
          flow_id: context.flowId ?? null,
          website_visitor_id: context.websiteVisitorId ?? null,
        });
      }
    }
    response.json(opened);
  });

  return router;
}

function requiredParameter(value: string | undefined): string {
  if (value === undefined) throw new Error("Express route parameter is missing");
  return value;
}
