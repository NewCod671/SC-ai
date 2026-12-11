import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const serverDir = path.dirname(fileURLToPath(import.meta.url));

export function resolveWorkspaceTemplate(filename, envVarName = "") {
  const candidates = [
    envVarName && process.env[envVarName] ? path.resolve(process.env[envVarName]) : "",
    path.resolve(serverDir, "templates", filename),
    path.resolve(serverDir, "../../report", filename),
    path.resolve(serverDir, "../../Ref", filename),
    path.resolve(serverDir, "../../Example", filename)
  ].filter(Boolean);
  return candidates.find(candidate => fs.existsSync(candidate)) || path.resolve(serverDir, "../../report", filename);
}
