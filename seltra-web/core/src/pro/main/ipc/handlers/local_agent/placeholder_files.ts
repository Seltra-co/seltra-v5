import fs from "node:fs";
import path from "node:path";
import { isSlimStub } from "./context_slimming";

const SOURCE = /\.(?:tsx?|jsx?|css|json|html|mjs|cjs)$/i;
const SKIP = new Set(["node_modules", ".git", "dist", "build", ".next", ".dyad"]);

/**
 * Source files whose whole content is one of the placeholders the history slimming shows in place of a file body.
 * An earlier build that copied a placeholder into a file leaves the app unable to compile, so the next turn is told
 * which files to write again before anything else.
 */
export function findPlaceholderFiles(appPath: string, limit = 20): string[] {
  const found: string[] = [];
  let visited = 0;
  const walk = (dir: string, depth: number) => {
    if (found.length >= limit || depth > 8) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (found.length >= limit || visited > 5000) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) walk(full, depth + 1);
      } else if (entry.isFile() && SOURCE.test(entry.name)) {
        visited++;
        try {
          if (fs.statSync(full).size > 400) continue;
          if (isSlimStub(fs.readFileSync(full, "utf8"))) found.push(path.relative(appPath, full).split(path.sep).join("/"));
        } catch {
          /* unreadable: not ours to judge */
        }
      }
    }
  };
  walk(path.join(appPath, "src"), 0);
  return found;
}

export function placeholderFilesNote(files: string[]): string {
  if (!files.length) return "";
  return `<broken_files>\nThese files contain only a placeholder instead of code, left by an earlier interrupted build, so the app cannot start until they are written again. Rewrite each one completely (read the files that import it to see what it must export) before any other work:\n${files.map((file) => `- ${file}`).join("\n")}\n</broken_files>`;
}
