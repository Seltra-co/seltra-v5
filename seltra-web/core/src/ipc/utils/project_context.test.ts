import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  chunkSource,
  collectSources,
  currentProjectState,
  projectContextFor,
  rankChunks,
  readProjectState,
  writeProjectState,
} from "./project_context";

let app: string;
const write = async (file: string, content: string) => {
  const target = path.join(app, file);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, content);
};

beforeEach(async () => {
  app = await fs.mkdtemp(path.join(os.tmpdir(), "project-context-"));
  await write("package.json", JSON.stringify({ dependencies: { "react-router-dom": "7", react: "19" } }));
  await write("src/App.tsx", `export default function App() {\n  return <Routes><Route path="/" element={<Home />} /><Route path="/checkout" element={<Checkout />} /></Routes>;\n}\n`);
  await write("src/components/CheckoutButton.tsx", `export function CheckoutButton() {\n  return <button>Pay with MoMo</button>;\n}\n`);
  await write("src/components/Footer.tsx", `export function Footer() {\n  return <footer>Opening hours: 8am to 6pm</footer>;\n}\n`);
  await write("src/types.ts", `export interface Product {\n  name: string;\n}\n`);
  await write("src/index.css", `:root {\n  --brand: #14532d;\n  font-family: Inter, sans-serif;\n}\n`);
  await write(".env", "PAYSTACK_SECRET=sk_live_should_never_be_read");
  await write("node_modules/x/index.js", "export const junk = 1;");
});

afterEach(async () => {
  await fs.rm(app, { recursive: true, force: true });
});

describe("project context", () => {
  it("never reads env files or dependencies", async () => {
    const files = (await collectSources(app)).map((file) => file.path);
    expect(files).toContain("src/App.tsx");
    expect(files.some((file) => file.includes(".env") || file.startsWith("node_modules"))).toBe(false);
  });

  it("splits code along its declarations and keeps line ranges", () => {
    const chunks = chunkSource("src/a.ts", "import x from 'y';\nexport function one() {}\n\nexport const two = 2;\n");
    expect(chunks.map((chunk) => [chunk.symbol, chunk.startLine])).toEqual([["a.ts", 1], ["one", 2], ["two", 4]]);
  });

  it("finds the component a request is about from its name", async () => {
    const chunks = (await collectSources(app)).flatMap((file) => chunkSource(file.path, file.content));
    expect(rankChunks(chunks, "make the checkout button green")[0]?.path).toBe("src/components/CheckoutButton.tsx");
    expect(rankChunks(chunks, "update our opening hours")[0]?.path).toBe("src/components/Footer.tsx");
    expect(rankChunks(chunks, "zzz qqq")).toEqual([]);
  });

  it("derives routes, tokens, types and integrations, and keeps the goal and decisions across rebuilds", async () => {
    const first = await currentProjectState(app, {
      goal: "A bakery shop",
      decisions: [{ question: "Style?", answer: "Minimal", at: "2026-12-07T00:00:00Z", source: "questionnaire" }],
    });
    await writeProjectState(app, first);
    const next = await currentProjectState(app, {
      goal: "Something else",
      decisions: [{ question: "Style?", answer: "Dark", at: "2026-12-08T00:00:00Z", source: "questionnaire" }],
    });
    expect(next.routes).toEqual(["/", "/checkout"]);
    expect(next.designTokens).toContainEqual({ name: "--brand", value: "#14532d" });
    expect(next.dataTypes).toContainEqual({ name: "Product", file: "src/types.ts" });
    expect(next.integrations).toEqual(["react-router-dom"]);
    expect(next.goal?.text).toBe("A bakery shop");
    expect(next.decisions.map((decision) => decision.answer)).toEqual(["Dark"]);
    expect((await readProjectState(app))?.decisions[0].answer).toBe("Minimal");
  });

  it("gives the agent a compact block with pointers to the relevant code", async () => {
    const block = await projectContextFor(app, "change the checkout button label");
    expect(block).toContain("src/components/CheckoutButton.tsx:1-");
    expect(block).toContain("Routes: /, /checkout");
    expect(block).not.toContain("sk_live");
    expect(block.length).toBeLessThanOrEqual(6_000);
  });
});
