import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FIGMA_MARKER, imageExtension, isRebuildingFigmaDesign, saveFigmaAssets, takeFigmaComparison } from "./figma_assets";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const host = "https://figma-alpha-api.s3.us-west-2.amazonaws.com";
const prompt = (assets: unknown[]) => `Build it\n\n${FIGMA_MARKER}\n\n${JSON.stringify({ assets }, null, 2)}`;

let app: string;
beforeEach(() => {
  app = fs.mkdtempSync(path.join(os.tmpdir(), "figma-"));
});
afterEach(() => fs.rmSync(app, { recursive: true, force: true }));

describe("figma assets", () => {
  it("saves pictures from Figma's hosts and points the design data at them", async () => {
    const asked: string[] = [];
    const fetcher = (async (url: string) => {
      asked.push(url);
      return new Response(url.endsWith("icon") ? "<svg xmlns='x'><path/></svg>" : new Uint8Array(PNG));
    }) as unknown as typeof fetch;
    const result = await saveFigmaAssets(
      prompt([
        { name: "Image: Hero photo", sourceUrl: `${host}/photo` },
        { name: "Icon: Cart", mimeType: "image/svg+xml", sourceUrl: `${host}/icon` },
        { name: "Image: Elsewhere", sourceUrl: "https://evil.s3.amazonaws.com/x" },
      ]),
      app,
      fetcher,
    );
    expect(asked).toEqual([`${host}/photo`, `${host}/icon`]);
    expect(fs.readdirSync(path.join(app, "public", "figma"))).toEqual(["01-hero-photo.png", "02-cart.svg"]);
    expect(result).toContain('"sourceUrl": "/figma/01-hero-photo.png"');
    expect(result).toContain("/figma/02-cart.svg (Icon: Cart)");
  });

  it("drops SVGs that could run code and non-images", () => {
    expect(imageExtension(Buffer.from('<svg onload="x()"></svg>'))).toBeNull();
    expect(imageExtension(Buffer.from("<svg><script>1</script></svg>"))).toBeNull();
    expect(imageExtension(Buffer.from('<svg><a href="https://x.y">a</a></svg>'))).toBeNull();
    expect(imageExtension(Buffer.from("<html>"))).toBeNull();
  });

  it("compares with the design once, and only after an import", async () => {
    expect(takeFigmaComparison(app)).toBeNull();
    await saveFigmaAssets(prompt([]), app);
    fs.mkdirSync(path.join(app, ".dyad", "qa"), { recursive: true });
    fs.writeFileSync(path.join(app, ".dyad", "qa", "desktop-home.jpg"), "jpg");
    const comparison = takeFigmaComparison(app);
    expect(comparison?.[0]).toMatchObject({ text: expect.stringContaining("final comparison") });
    expect(comparison?.[1]).toMatchObject({ type: "image-url" });
    expect(takeFigmaComparison(app)).toBeNull();
  });
});

describe("isRebuildingFigmaDesign", () => {
  it("is true only while an imported design is being rebuilt", () => {
    const app = fs.mkdtempSync(path.join(os.tmpdir(), "figma-ask-"));
    expect(isRebuildingFigmaDesign(app)).toBe(false);
    fs.mkdirSync(path.join(app, ".dyad"));
    fs.writeFileSync(path.join(app, ".dyad", "figma-target.json"), JSON.stringify({ at: Date.now(), compared: 0 }));
    expect(isRebuildingFigmaDesign(app)).toBe(true);
    fs.writeFileSync(path.join(app, ".dyad", "figma-target.json"), JSON.stringify({ at: 0, compared: 0 }));
    expect(isRebuildingFigmaDesign(app)).toBe(false);
  });
});
