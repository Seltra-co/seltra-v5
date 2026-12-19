import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findPlaceholderFiles, placeholderFilesNote } from "./placeholder_files";

describe("placeholder files", () => {
  it("finds source files that hold only a history placeholder", () => {
    const app = fs.mkdtempSync(path.join(os.tmpdir(), "placeholder-"));
    fs.mkdirSync(path.join(app, "src", "pages", "admin"), { recursive: true });
    fs.writeFileSync(path.join(app, "src", "pages", "About.tsx"), "[13261 chars written to src/pages/About.tsx; trimmed to save tokens. Use read_file if you need the current content.]");
    fs.writeFileSync(path.join(app, "src", "pages", "admin", "AdminTeam.tsx"), "[9000 chars written; trimmed to save tokens. Use read_file if you need the current content.]\n");
    fs.writeFileSync(path.join(app, "src", "pages", "Home.tsx"), "export default function Home() { return <main /> }");
    expect(findPlaceholderFiles(app).sort()).toEqual(["src/pages/About.tsx", "src/pages/admin/AdminTeam.tsx"]);
    expect(placeholderFilesNote(["src/pages/About.tsx"])).toContain("- src/pages/About.tsx");
    expect(findPlaceholderFiles(path.join(app, "missing"))).toEqual([]);
    expect(placeholderFilesNote([])).toBe("");
  });
});
