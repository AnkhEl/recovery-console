import Fastify, { type FastifyRequest } from "fastify";
import websocket from "@fastify/websocket";
import { ZodError } from "zod";
import type { IncidentEvent } from "@recovery-console/core/incident/events";
import { projectIncident } from "@recovery-console/core/incident/projection";
import {
  appendEventRequest,
  openIncidentRequest,
  signInRequest,
  type SessionUser,
} from "@recovery-console/core/incident/schemas";
import { authenticate, type Caller } from "./auth";
import { config } from "./config";
import {
  checkCredentials,
  endSession,
  SESSION_HOURS,
  sessionUser,
  startSession,
} from "./users";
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
    /** Set when a person is signed in (cookie session), not for machine tokens. */
    user: SessionUser | null;
  }
}

class UnauthorizedError extends Error {}
class TooManyAttemptsError extends Error {}

const SESSION_COOKIE = "rc_session";

const cookie = (request: FastifyRequest, name: string) =>
  request.headers.cookie
    ?.split(";")
    .map((part) => part.trim().split("="))
    .find(([key]) => key === name)?.[1];

const sessionCookie = (value: string, maxAgeSeconds: number) =>
  [
    `${SESSION_COOKIE}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAgeSeconds}`,
    ...(config.secureCookies ? ["Secure"] : []),
  ].join("; ");

/**
 * Browsers send cookies with cross-site requests in some cases. A signed-in
 * request that changes something, or opens a stream, must come from our own
 * page: its Origin, when present, must match the host it was sent to.
 */
const fromOwnPage = (request: FastifyRequest) => {
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.host;
  } catch {
    return false;
  }
};

/** Slows guessing: at most 10 failed sign-ins per address and email per 15 minutes. */
class SignInLimiter {
  private failures = new Map<string, number[]>();
  private static readonly WINDOW_MS = 15 * 60 * 1000;
  private static readonly LIMIT = 10;

  private recent(key: string) {
    const since = Date.now() - SignInLimiter.WINDOW_MS;
    const times = (this.failures.get(key) ?? []).filter((t) => t > since);
    this.failures.set(key, times);
    return times;
  }
  check(...keys: string[]) {
    if (keys.some((key) => this.recent(key).length >= SignInLimiter.LIMIT))
      throw new TooManyAttemptsError(
        "Too many failed sign-ins. Wait 15 minutes and try again.",
      );
  }
  fail(...keys: string[]) {
    for (const key of keys) this.recent(key).push(Date.now());
  }
}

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
  app.decorateRequest("user", null);
  const limiter = new SignInLimiter();

  // Machines authenticate with an access token; people with a session cookie.
  app.addHook("onRequest", async (request) => {
    const path = request.url.split("?")[0];
    if (path === "/health") return;
    if (path === "/v1/session" && request.method === "POST") return;
    const token = bearer(request);
    if (token) {
      const caller = await authenticate(db, token);
      if (!caller)
        throw new UnauthorizedError("A valid access token is required");
      request.caller = caller;
      return;
    }
    const session = cookie(request, SESSION_COOKIE);
    const user = session ? await sessionUser(db, session) : null;
    if (!user) throw new UnauthorizedError("Please sign in");
    if (request.method !== "GET" || request.headers.upgrade)
      if (!fromOwnPage(request))
        throw new ForbiddenError("Request did not come from the console");
    request.user = user;
    request.caller = {
      organisationId: user.organisationId,
      actor: { kind: "operator", id: user.userId, name: user.name },
      source: "console",
      role: user.role,
    };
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
    if (error instanceof TooManyAttemptsError)
      return reply
        .code(429)
        .send({ error: "too_many_attempts", message: error.message });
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

  // Sign in: email and password → session cookie (HttpOnly, one shift long).
  app.post("/v1/session", async (request, reply) => {
    if (!fromOwnPage(request))
      throw new ForbiddenError("Request did not come from the console");
    const { email, password } = signInRequest.parse(request.body);
    const keys = [`ip:${request.ip}`, `email:${email}`];
    limiter.check(...keys);
    const user = await checkCredentials(db, email, password);
    if (!user) {
      limiter.fail(...keys);
      throw new UnauthorizedError("Email or password is incorrect");
    }
    const token = await startSession(db, user.userId);
    reply.header("set-cookie", sessionCookie(token, SESSION_HOURS * 3600));
    return { user };
  });

  // Who is signed in; 401 when nobody is.
  app.get("/v1/session", async (request) => {
    if (!request.user) throw new UnauthorizedError("Please sign in");
    return { user: request.user };
  });

  // Sign out: ends the session on the server and clears the cookie.
  app.delete("/v1/session", async (request, reply) => {
    const session = cookie(request, SESSION_COOKIE);
    if (session) await endSession(db, session);
    reply.header("set-cookie", sessionCookie("", 0));
    return reply.code(204).send();
  });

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
