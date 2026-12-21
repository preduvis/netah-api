/**
 * Browser origins allowed to call the API and open sockets. Read lazily:
 * decorators (e.g. @WebSocketGateway) are evaluated before ConfigModule loads
 * .env, so this must run at request time, not import time.
 */
export const allowedOrigins = (): string[] =>
  [process.env.FRONTEND_URL, process.env.ADMIN_URL].filter(
    (o): o is string => !!o,
  );

/**
 * socket.io / cors `origin` callback. Requests with no Origin header (native
 * mobile apps, server-to-server) are allowed: they aren't subject to the
 * browser's same-origin rules and still need a valid token.
 */
export const corsOriginCheck = (
  origin: string | undefined,
  cb: (err: Error | null, allow?: boolean) => void,
) => cb(null, !origin || allowedOrigins().includes(origin));
