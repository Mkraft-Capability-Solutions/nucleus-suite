import "server-only";

import { z } from "zod";
import { defaultLocale } from "@/locales";
import { renderEmail, type EmailParams, type EmailTemplateKey, type EmailTranslator } from "./templates";
import { getTransport, type EmailTransport } from "./transport";

export type SendEmailInput = {
  to: string;
  templateKey: EmailTemplateKey;
  params: EmailParams;
  locale?: string;
};

export type SendEmailResult = { status: "sent" | "skipped" | "failed"; messageId?: string };

export type SendEmailDeps = { transport?: EmailTransport; translator?: EmailTranslator };

const recipientSchema = z.string().trim().email();

/** Structured log line with ids and outcome only — never addresses, subjects or bodies. */
function logOutcome(level: "info" | "warn", fields: Record<string, string | undefined>): void {
  const line = JSON.stringify({ module: "email", ...fields });
  if (level === "warn") console.warn(line);
  else console.info(line);
}

function errorCode(error: unknown): string {
  if (error && typeof error === "object") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") return code;
    const name = (error as { name?: unknown }).name;
    if (typeof name === "string") return name;
  }
  return "UNKNOWN";
}

/**
 * Renders and sends one email. Never throws: every outcome is returned as a status so callers (notification fan-out,
 * jobs) are never failed or blocked by mail delivery.
 */
export async function sendEmail(input: SendEmailInput, deps: SendEmailDeps = {}): Promise<SendEmailResult> {
  try {
    const recipient = recipientSchema.safeParse(input.to);
    if (!recipient.success) {
      logOutcome("warn", { event: "email.invalid_recipient", templateKey: input.templateKey });
      return { status: "failed" };
    }
    const transport = deps.transport ?? getTransport();
    const rendered = renderEmail(input.templateKey, input.params, input.locale ?? defaultLocale, deps.translator);
    const result = await transport.send({ to: recipient.data, ...rendered });
    if (result.status === "skipped") {
      logOutcome("info", { event: "email.skipped", templateKey: input.templateKey, transport: transport.kind });
      return { status: "skipped" };
    }
    logOutcome("info", { event: "email.sent", templateKey: input.templateKey, messageId: result.messageId });
    return { status: "sent", messageId: result.messageId };
  } catch (error) {
    logOutcome("warn", { event: "email.failed", templateKey: input.templateKey, code: errorCode(error) });
    return { status: "failed" };
  }
}
