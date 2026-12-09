#!/usr/bin/env node
/**
 * Local SMTP sink for development. Dependency-free (node:net). Accepts every message and writes it to
 * var/mail/<timestamp>-<n>.eml. Prints one line per message: subject and recipient count (no addresses, no body).
 *
 *   node scripts/dev/smtp-capture.mjs [port]        # port from argv, else SMTP_CAPTURE_PORT, else 1025
 *   then run the app with SMTP_HOST=127.0.0.1 SMTP_PORT=<port> SMTP_SECURE=false EMAIL_FROM=<sender>
 *
 * Also importable: `startCaptureServer({ port, host, outDir, quiet })` resolves to `{ port, close() }`.
 */
import net from "node:net";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_PORT = 1025;
const DEFAULT_HOST = "127.0.0.1";
const MAX_MESSAGE_BYTES = 25 * 1024 * 1024;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const DEFAULT_OUT_DIR = path.join(repoRoot, "var", "mail");

/** Unfolds headers and returns the Subject value (MIME encoded-words decoded for base64/Q). */
function subjectOf(raw) {
  const headerEnd = raw.search(/\r?\n\r?\n/);
  const headers = (headerEnd >= 0 ? raw.slice(0, headerEnd) : raw).replace(/\r?\n[ \t]+/g, " ");
  const match = /^subject:[ \t]*(.*)$/im.exec(headers);
  if (!match) return "(no subject)";
  return match[1].replace(/=\?([^?]+)\?([bqBQ])\?([^?]*)\?=\s*/g, (_, charset, encoding, text) => {
    try {
      const bytes = encoding.toUpperCase() === "B"
        ? Buffer.from(text, "base64")
        : Buffer.from(text.replace(/_/g, " ").replace(/=([0-9A-Fa-f]{2})/g, (_m, hex) => String.fromCharCode(Number.parseInt(hex, 16))), "binary");
      return new TextDecoder(charset).decode(bytes);
    } catch {
      return text;
    }
  });
}

export function startCaptureServer({ port = DEFAULT_PORT, host = DEFAULT_HOST, outDir = DEFAULT_OUT_DIR, quiet = false } = {}) {
  let sequence = 0;
  const sockets = new Set();

  async function store(raw, recipients) {
    await mkdir(outDir, { recursive: true });
    sequence += 1;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const file = path.join(outDir, `${stamp}-${sequence}.eml`);
    await writeFile(file, raw);
    if (!quiet) console.log(`[smtp-capture] ${subjectOf(raw)} — recipients: ${recipients.length}`);
    return file;
  }

  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    socket.setEncoding("utf8");
    let buffer = "";
    let inData = false;
    let dataLines = [];
    let dataBytes = 0;
    let from = null;
    let recipients = [];
    const reply = (line) => socket.write(`${line}\r\n`);
    const reset = () => {
      from = null;
      recipients = [];
      dataLines = [];
      dataBytes = 0;
    };

    reply("220 smtp-capture ESMTP ready");

    const handleCommand = (line) => {
      const verb = line.slice(0, 4).toUpperCase();
      switch (verb) {
        case "EHLO":
          socket.write(`250-smtp-capture\r\n250-8BITMIME\r\n250-SMTPUTF8\r\n250 SIZE ${MAX_MESSAGE_BYTES}\r\n`);
          return;
        case "HELO":
          reply("250 smtp-capture");
          return;
        case "MAIL":
          if (!/^MAIL FROM:/i.test(line)) return reply("501 Syntax: MAIL FROM:<address>");
          reset();
          from = line.slice(10).trim();
          return reply("250 OK");
        case "RCPT":
          if (!/^RCPT TO:/i.test(line)) return reply("501 Syntax: RCPT TO:<address>");
          if (from === null) return reply("503 MAIL first");
          recipients.push(line.slice(8).trim());
          return reply("250 OK");
        case "DATA":
          if (recipients.length === 0) return reply("503 RCPT first");
          inData = true;
          dataLines = [];
          dataBytes = 0;
          return reply("354 End data with <CR><LF>.<CR><LF>");
        case "RSET":
          reset();
          return reply("250 OK");
        case "NOOP":
          return reply("250 OK");
        case "QUIT":
          reply("221 Bye");
          socket.end();
          return;
        default:
          return reply("502 Command not implemented");
      }
    };

    const handleDataLine = (line) => {
      if (line === ".") {
        inData = false;
        const raw = `${dataLines.join("\r\n")}\r\n`;
        const rcpts = recipients;
        const tooLarge = dataBytes > MAX_MESSAGE_BYTES;
        reset();
        if (tooLarge) return reply("552 Message size exceeds limit");
        return store(raw, rcpts)
          .then(() => reply("250 OK: message stored"))
          .catch((error) => reply(`451 Local error: ${error?.code ?? "write failed"}`));
      }
      const unstuffed = line.startsWith("..") ? line.slice(1) : line;
      dataBytes += Buffer.byteLength(unstuffed) + 2;
      if (dataBytes <= MAX_MESSAGE_BYTES) dataLines.push(unstuffed);
    };

    // Lines are handled strictly in order: a reply to a later command never overtakes a pending message write.
    let pending = Promise.resolve();
    socket.on("data", (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index).replace(/\r$/, "");
        buffer = buffer.slice(index + 1);
        pending = pending.then(() => (inData ? handleDataLine(line) : handleCommand(line)));
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      const address = server.address();
      const boundPort = typeof address === "object" && address ? address.port : port;
      resolve({
        port: boundPort,
        outDir,
        close: () =>
          new Promise((done) => {
            for (const socket of sockets) socket.destroy();
            server.close(() => done());
          }),
      });
    });
  });
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const fromArgs = Number.parseInt(process.argv[2] ?? "", 10);
  const fromEnv = Number.parseInt(process.env.SMTP_CAPTURE_PORT ?? "", 10);
  const port = Number.isInteger(fromArgs) ? fromArgs : Number.isInteger(fromEnv) ? fromEnv : DEFAULT_PORT;
  const { port: bound, outDir } = await startCaptureServer({ port });
  console.log(`[smtp-capture] listening on ${DEFAULT_HOST}:${bound}, writing to ${path.relative(process.cwd(), outDir) || outDir}`);
}
