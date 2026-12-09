/** Adds components.Workspace.AttendanceView.text_not_available to every locale, reusing each locale's common.not_available. */
import fs from "node:fs";
import path from "node:path";
const dir = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../src/locales");
for (const locale of fs.readdirSync(dir).filter((n) => fs.statSync(path.join(dir, n)).isDirectory())) {
  const common = JSON.parse(fs.readFileSync(path.join(dir, locale, "common.json"), "utf-8"));
  const file = path.join(dir, locale, "interface.json");
  const data = JSON.parse(fs.readFileSync(file, "utf-8"));
  const node = (data["components.Workspace.AttendanceView"] ??= {});
  if (!("text_not_available" in node) && common.not_available) { node.text_not_available = common.not_available; fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, "utf-8"); console.info(`${locale}: added`); }
}
