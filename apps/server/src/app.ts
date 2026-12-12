import Fastify, { type FastifyRequest } from "fastify";
import websocket from "@fastify/websocket";
import { ZodError } from "zod";
import type { IncidentEvent } from "@recovery-console/core/incident/events";
import { projectIncident } from "@recovery-console/core/incident/projection";
import {
  appendEventRequest,
  openIncidentRequest,
} from "@recovery-console/core/incident/schemas";
import { authenticate, type Caller } from "./auth";
import type { Database } from "./db";
import {
  EventStore,
  ForbiddenError,
  InvalidEventError,
  NotFoundError,
} from "./eventStore";

declare module "fastify" {
  interface FastifyRequest {
    caller: Caller;
  }
}

class UnauthorizedError extends Error {}

const bearer = (request: FastifyRequest) => {
  const header = request.headers.authorization;
  if (header?.startsWith("Bearer ")) return header.slice(7);
  // Browsers cannot set headers on a WebSocket; the stream accepts a query token.
  return (request.query as { token?: string }).token;
};

export async function buildApp(db: Database) {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" } });
  const store = new EventStore(db);
  await app.register(websocket);

  app.decorateRequest("caller", null as unknown as Caller);
  app.addHook("onRequest", async (request) => {
    if (request.url === "/health") return;
    const caller = await authenticate(db, bearer(request));
    if (!caller)
      throw new UnauthorizedError("A valid access token is required");
    request.caller = caller;
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError)
      return reply
        .code(400)
        .send({ error: "invalid_request", issues: error.issues });
    if (error instanceof UnauthorizedError)
      return reply
        .code(401)
        .send({ error: "unauthorized", message: error.message });
    if (error instanceof ForbiddenError)
      return reply
        .code(403)
        .send({ error: "forbidden", message: error.message });
    if (error instanceof NotFoundError)
      return reply
        .code(404)
        .send({ error: "not_found", message: error.message });
    if (error instanceof InvalidEventError)
      return reply
        .code(422)
        .send({ error: "invalid_event", message: error.message });
    request.log.error(error);
    return reply.code(500).send({ error: "internal_error" });
  });

  app.get("/health", async () => ({ status: "ok" }));

  app.get("/v1/incidents", async (request) => ({
    incidents: await store.listIncidents(request.caller),
  }));

  app.post("/v1/incidents", async (request, reply) => {
    const event = await store.openIncident(
      request.caller,
      openIncidentRequest.parse(request.body),
    );
    return reply.code(201).send({ incidentId: event.incidentId, event });
  });

  app.get<{ Params: { id: string }; Querystring: { after?: string } }>(
    "/v1/incidents/:id/events",
    async (request) => ({
      events: await store.list(
        request.caller,
        request.params.id,
        Number(request.query.after ?? 0),
      ),
    }),
  );

  app.post<{ Params: { id: string } }>(
    "/v1/incidents/:id/events",
    async (request, reply) => {
      const event = await store.append(
        request.caller,
        request.params.id,
        appendEventRequest.parse(request.body),
      );
      return reply.code(201).send({ event });
    },
  );

  // The incident as the operator sees it at a display time (default: now).
  app.get<{ Params: { id: string }; Querystring: { at?: string } }>(
    "/v1/incidents/:id/view",
    async (request) => {
      const at = request.query.at ?? new Date().toISOString();
      if (Number.isNaN(Date.parse(at)))
        throw new InvalidEventError("`at` must be an ISO 8601 time");
      const events = await store.list(request.caller, request.params.id);
      return { view: projectIncident(events, new Date(at).toISOString()) };
    },
  );

  // Live stream: the backlog after `after`, then each new event as appended.
  app.get<{ Params: { id: string }; Querystring: { after?: string } }>(
    "/v1/incidents/:id/stream",
    { websocket: true },
    async (socket, request) => {
      const incidentId = request.params.id;
      const send = (event: IncidentEvent) =>
        socket.send(JSON.stringify({ type: "event", event }));
      let lastSent = Number(request.query.after ?? 0);
      const pending: IncidentEvent[] = [];
      let replaying = true;
      const onEvent = (event: IncidentEvent) => {
        if (event.incidentId !== incidentId) return;
        if (replaying) pending.push(event);
        else if (event.sequence > lastSent) {
          lastSent = event.sequence;
          send(event);
        }
      };
      store.events.on("event", onEvent);
      socket.on("close", () => store.events.off("event", onEvent));
      try {
        for (const event of await store.list(
          request.caller,
          incidentId,
          lastSent,
        )) {
          lastSent = event.sequence;
          send(event);
        }
        // Events appended while the backlog loaded, without gaps or repeats.
        for (const event of pending.sort((a, b) => a.sequence - b.sequence))
          if (event.sequence > lastSent) {
            lastSent = event.sequence;
            send(event);
          }
        replaying = false;
        socket.send(JSON.stringify({ type: "live", after: lastSent }));
      } catch (error) {
        socket.send(
          JSON.stringify({
            type: "error",
            error:
              error instanceof NotFoundError ? "not_found" : "internal_error",
          }),
        );
        socket.close();
      }
    },
  );

  return app;
}
