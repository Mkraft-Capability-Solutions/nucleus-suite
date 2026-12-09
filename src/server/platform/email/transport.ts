import "server-only";

import nodemailer from "nodemailer";

/**
 * Email transport selection. Configuration comes only from environment variables:
 * SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASSWORD, EMAIL_FROM.
 * When SMTP_HOST (or EMAIL_FROM) is unset, a no-op transport reports every message as skipped.
 */

/** Submission port used when SMTP_PORT is unset (RFC 6409). */
export const DEFAULT_SMTP_PORT = 587;
/** Upper bounds so a slow relay cannot hold a serverless function open. */
export const SMTP_CONNECTION_TIMEOUT_MS = 10_000;
export const SMTP_GREETING_TIMEOUT_MS = 10_000;
export const SMTP_SOCKET_TIMEOUT_MS = 20_000;

export type SmtpConfig = {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  password?: string;
  from: string;
};

export type OutgoingEmail = {
  to: string;
  subject: string;
  text: string;
  html: string;
};

export type TransportResult = { status: "sent"; messageId?: string } | { status: "skipped" };

export interface EmailTransport {
  readonly kind: "smtp" | "noop";
  send(message: OutgoingEmail): Promise<TransportResult>;
}

type Env = Record<string, string | undefined>;

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/** Parses SMTP settings from the environment; null means email is not configured. */
export function readSmtpConfig(env: Env = process.env): SmtpConfig | null {
  const host = nonEmpty(env.SMTP_HOST);
  const from = nonEmpty(env.EMAIL_FROM);
  if (!host || !from) return null;
  const parsedPort = Number.parseInt(nonEmpty(env.SMTP_PORT) ?? "", 10);
  const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65_535 ? parsedPort : DEFAULT_SMTP_PORT;
  const secure = nonEmpty(env.SMTP_SECURE)?.toLowerCase() === "true";
  return { host, port, secure, user: nonEmpty(env.SMTP_USER), password: nonEmpty(env.SMTP_PASSWORD), from };
}

export const noopTransport: EmailTransport = {
  kind: "noop",
  async send() {
    return { status: "skipped" };
  },
};

export function createSmtpTransport(config: SmtpConfig): EmailTransport {
  const mailer = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: config.user ? { user: config.user, pass: config.password ?? "" } : undefined,
    connectionTimeout: SMTP_CONNECTION_TIMEOUT_MS,
    greetingTimeout: SMTP_GREETING_TIMEOUT_MS,
    socketTimeout: SMTP_SOCKET_TIMEOUT_MS,
  });
  return {
    kind: "smtp",
    async send(message) {
      const info = await mailer.sendMail({ from: config.from, ...message });
      return { status: "sent", messageId: info.messageId };
    },
  };
}

/** Picks the transport for the given environment. */
export function selectTransport(env: Env = process.env): EmailTransport {
  const config = readSmtpConfig(env);
  return config ? createSmtpTransport(config) : noopTransport;
}

let cached: EmailTransport | null = null;

/** Process-wide transport (one SMTP connection setup per warm instance). */
export function getTransport(): EmailTransport {
  cached ??= selectTransport();
  return cached;
}

/** Test hook: forget the cached transport so the next call re-reads the environment. */
export function resetTransportCache(): void {
  cached = null;
}
