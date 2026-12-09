import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startCaptureServer } from "../../../../scripts/dev/smtp-capture.mjs";
import { sendEmail } from "./send";
import { defaultTranslator, emailKeys, escapeHtml, renderEmail, type EmailTranslator } from "./templates";
import { createSmtpTransport, DEFAULT_SMTP_PORT, noopTransport, readSmtpConfig, selectTransport, type EmailTransport } from "./transport";

/** Test translator: ICU-style `{name}` substitution over an in-memory catalog. */
function catalogTranslator(catalog: Record<string, string>): EmailTranslator {
  return (_locale, key, params) => {
    const template = catalog[key];
    if (template === undefined) return undefined;
    return template.replace(/\{(\w+)\}/g, (match, name: string) => (params[name] === undefined ? match : String(params[name])));
  };
}

const notificationCatalog = catalogTranslator({
  [emailKeys("notification").subject]: "Nucleus: {title}",
  [emailKeys("notification").body]: "Hello {recipientName},\n\n{body}",
  [emailKeys("notification").footer]: "Manage email preferences in Nucleus.",
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("transport selection", () => {
  it("uses the no-op transport when SMTP_HOST or EMAIL_FROM is unset", async () => {
    expect(readSmtpConfig({})).toBeNull();
    expect(readSmtpConfig({ SMTP_HOST: "  ", EMAIL_FROM: "sender@example.test" })).toBeNull();
    expect(readSmtpConfig({ SMTP_HOST: "smtp.example.test" })).toBeNull();
    const transport = selectTransport({});
    expect(transport.kind).toBe("noop");
    await expect(transport.send({ to: "a@example.test", subject: "s", text: "t", html: "h" })).resolves.toEqual({ status: "skipped" });
  });

  it("parses SMTP settings from env with safe defaults", () => {
    expect(readSmtpConfig({ SMTP_HOST: "smtp.example.test", EMAIL_FROM: "sender@example.test" })).toEqual({
      host: "smtp.example.test",
      port: DEFAULT_SMTP_PORT,
      secure: false,
      user: undefined,
      password: undefined,
      from: "sender@example.test",
    });
    const config = readSmtpConfig({
      SMTP_HOST: "smtp.example.test",
      SMTP_PORT: "465",
      SMTP_SECURE: "TRUE",
      SMTP_USER: "mailer",
      SMTP_PASSWORD: "test-only",
      EMAIL_FROM: "sender@example.test",
    });
    expect(config).toMatchObject({ port: 465, secure: true, user: "mailer" });
    expect(readSmtpConfig({ SMTP_HOST: "h", SMTP_PORT: "not-a-port", EMAIL_FROM: "f@example.test" })?.port).toBe(DEFAULT_SMTP_PORT);
    expect(selectTransport({ SMTP_HOST: "smtp.example.test", EMAIL_FROM: "sender@example.test" }).kind).toBe("smtp");
  });
});

describe("templates", () => {
  it("resolves subject and body from locale keys and escapes interpolations in HTML", () => {
    const rendered = renderEmail(
      "notification",
      { title: "Leave <approved>", body: 'Click <a href="x">here</a> & "go"', recipientName: "<script>alert(1)</script>" },
      "en",
      notificationCatalog,
    );
    expect(rendered.subject).toBe("Nucleus: Leave <approved>");
    expect(rendered.text).toContain("Hello <script>alert(1)</script>,");
    expect(rendered.text).toContain("Manage email preferences in Nucleus.");
    expect(rendered.html).not.toContain("<script>");
    expect(rendered.html).not.toContain('<a href="x">');
    expect(rendered.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(rendered.html).toContain("Click &lt;a href=&quot;x&quot;&gt;here&lt;/a&gt; &amp; &quot;go&quot;");
    expect(rendered.html).toContain('<html lang="en">');
  });

  it("falls back to the localized notification content when keys are missing", () => {
    const rendered = renderEmail("notification", { title: "Payroll\r\nfinalized", body: "Period closed." }, "hi", () => undefined);
    expect(rendered.subject).toBe("Payroll finalized");
    expect(rendered.text).toBe("Period closed.");
    expect(rendered.html).toContain("<p>Period closed.</p>");
  });

  it("default translator resolves real locale keys and reports missing keys as undefined", () => {
    expect(defaultTranslator("en", "public.menu", {})).toBe("Menu");
    expect(defaultTranslator("en", "email.templateKeyThatDoesNotExist", {})).toBeUndefined();
  });

  it("escapes every HTML-significant character", () => {
    expect(escapeHtml(`<>&"'`)).toBe("&lt;&gt;&amp;&quot;&#39;");
  });
});

describe("sendEmail", () => {
  const message = { to: "employee@example.test", templateKey: "notification" as const, params: { title: "T", body: "B" }, locale: "en" };

  it("returns failed and never throws when the transport errors, logging no address or body", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const failing: EmailTransport = {
      kind: "smtp",
      send: async () => {
        throw Object.assign(new Error("connect refused employee@example.test"), { code: "ECONNREFUSED" });
      },
    };
    await expect(sendEmail(message, { transport: failing, translator: notificationCatalog })).resolves.toEqual({ status: "failed" });
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain("ECONNREFUSED");
    expect(logged).not.toContain("employee@example.test");
    expect(logged).not.toContain("Hello");
  });

  it("reports skipped for the no-op transport and failed for an invalid recipient", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(sendEmail(message, { transport: noopTransport, translator: notificationCatalog })).resolves.toEqual({ status: "skipped" });
    const send = vi.fn();
    await expect(sendEmail({ ...message, to: "not-an-address" }, { transport: { kind: "smtp", send }, translator: notificationCatalog })).resolves.toEqual({
      status: "failed",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("delivers through the real SMTP transport to the local capture server", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const outDir = await mkdtemp(path.join(tmpdir(), "nucleus-smtp-capture-"));
    const capture = await startCaptureServer({ port: 0, outDir, quiet: true });
    try {
      const transport = createSmtpTransport({ host: "127.0.0.1", port: capture.port, secure: false, from: "Nucleus <no-reply@example.test>" });
      const result = await sendEmail(
        { ...message, params: { title: "Leave decided", body: "Leave EL for 2 day(s) is approved.", recipientName: "Asha" } },
        { transport, translator: notificationCatalog },
      );
      expect(result.status).toBe("sent");
      expect(result.messageId).toMatch(/^<.+>$/);
      const files = (await readdir(outDir)).filter((file) => file.endsWith(".eml"));
      expect(files).toHaveLength(1);
      const raw = await readFile(path.join(outDir, files[0] ?? ""), "utf8");
      expect(raw).toMatch(/^Subject: Nucleus: Leave decided$/m);
      expect(raw).toMatch(/^To: employee@example\.test$/m);
      expect(raw).toContain("Leave EL for 2 day(s) is approved.");
      expect(raw).toContain("text/html");
      const logged = info.mock.calls.flat().join(" ");
      expect(logged).toContain("email.sent");
      expect(logged).not.toContain("employee@example.test");
    } finally {
      await capture.close();
      await rm(outDir, { recursive: true, force: true });
    }
  });
});
