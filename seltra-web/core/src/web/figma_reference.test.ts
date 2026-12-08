import { describe, expect, it, vi } from "vitest";
import { readFrameLayout } from "./figma_layout";
import {
  parseFigmaFileUrl,
  FIGMA_RECONNECT_MESSAGE,
  downloadFigmaPreview,
  retrieveFigmaReference,
  summarizeFigmaFile,
} from "./figma_reference";

describe("Figma reference retrieval", () => {
  it("accepts design/file URLs and strips share tokens and node queries", () => {
    expect(
      parseFigmaFileUrl(
        "https://www.figma.com/design/AbcD12345/My-file?node-id=0-1&t=secret",
      ),
    ).toEqual({
      fileKey: "AbcD12345",
      sourceUrl: "https://www.figma.com/design/AbcD12345",
    });
  });

  it.each([
    "http://www.figma.com/design/AbcD12345/file",
    "https://figma.com.evil.test/design/AbcD12345/file",
    "https://www.figma.com/proto/AbcD12345/file",
    "https://user@www.figma.com/design/AbcD12345/file",
  ])("rejects unsafe or unsupported URL %s", (url) => {
    expect(() => parseFigmaFileUrl(url)).toThrow();
  });

  it("summarizes bounded page structure and colors without inventing assets", () => {
    const result = summarizeFigmaFile(
      {
        name: "Portfolio",
        document: {
          children: [
            {
              id: "1:2",
              name: "Page 1",
              children: [
                {
                  name: "home",
                  type: "FRAME",
                  fills: [
                    {
                      type: "SOLID",
                      color: { r: 1, g: 0.25, b: 0 },
                    },
                  ],
                  children: [
                    {
                      name: "Greeting",
                      type: "TEXT",
                      characters: "Hello",
                    },
                  ],
                },
              ],
            },
          ],
        },
      },
      "https://www.figma.com/design/AbcD12345",
      "2026-10-19T00:00:00.000Z",
    );
    expect(result.pages[0]?.summary).toContain("home");
    expect(result.pages[0]?.summary).toContain("Hello");
    expect(result.tokens).toContainEqual({
      name: "home",
      value: "#FF4000",
      category: "color",
    });
    expect(result.assets).toEqual([]);
    expect(result.limitations.join(" ")).toContain("untrusted");
  });

  it("fetches through the fixed Figma API origin and reports a normalized reference", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          name: "Figma project",
          nodes: { "1:2": { document: { id: "1:2", name: "Page 1", type: "CANVAS", children: [] } } },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const result = await retrieveFigmaReference(
      "https://www.figma.com/design/AbcD12345/file?node-id=1-2&t=secret",
      "private-token",
      fetcher,
    );
    expect(fetcher).toHaveBeenCalledWith(
      "https://api.figma.com/v1/files/AbcD12345/nodes?ids=1%3A2&geometry=paths",
      expect.objectContaining({
        headers: { "X-Figma-Token": "private-token" },
      }),
    );
    expect(result.sourceUrl).toBe("https://www.figma.com/design/AbcD12345");
    expect(JSON.stringify(result)).not.toContain("secret");
    expect(JSON.stringify(result)).not.toContain("private-token");
  });

  it("retries a rate-limited Figma read when the server permits an immediate retry", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response("", {
          status: 429,
          headers: { "retry-after": "0" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            name: "Figma project",
            document: { children: [{ name: "Page 1", children: [] }] },
          }),
          { status: 200 },
        ),
      );

    await expect(
      retrieveFigmaReference(
        "https://www.figma.com/design/AbcD12345/file",
        "private-token",
        fetcher,
      ),
    ).resolves.toMatchObject({ fileName: "Figma project" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("bounds retries after repeated Figma rate limiting", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("", {
        status: 429,
        headers: { "retry-after": "0" },
      }),
    );

    await expect(
      retrieveFigmaReference(
        "https://www.figma.com/design/AbcD12345/file",
        "limited-token",
        fetcher,
      ),
    ).rejects.toThrow("Figma rate-limited the import. Try again shortly.");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("maps Figma permission and missing-file responses without exposing upstream text", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("secret upstream body", { status: 404 }));
    await expect(
      retrieveFigmaReference(
        "https://www.figma.com/design/AbcD12345/file",
        "private-token",
        fetcher,
      ),
    ).rejects.toThrow("Figma could not find this file. Check the link, or ask its owner to share it with you.");
  });
});

describe("Figma fidelity", () => {
  const styled = {
    name: "Kente Store",
    styles: { "S:1": { name: "Brand/Green", styleType: "FILL" }, "S:2": { name: "Heading/H1", styleType: "TEXT" } },
    document: {
      children: [
        {
          id: "0:1",
          name: "Home",
          type: "CANVAS",
          children: [
            {
              id: "10:1",
              name: "Desktop",
              type: "FRAME",
              absoluteBoundingBox: { width: 1440, height: 900 },
              layoutMode: "VERTICAL" as const,
              itemSpacing: 24,
              paddingTop: 64,
              paddingRight: 80,
              paddingBottom: 64,
              paddingLeft: 80,
              fills: [{ type: "SOLID", color: { r: 1, g: 1, b: 1 } }],
              children: [
                { name: "Title", type: "TEXT", characters: "Akwaaba", styles: { text: "S:2", fill: "S:1" }, style: { fontFamily: "Inter", fontWeight: 700, fontSize: 48, lineHeightPx: 56 }, fills: [{ type: "SOLID", color: { r: 0, g: 0.6, b: 0.3 } }] },
                { name: "Button", type: "FRAME", cornerRadius: 12, layoutMode: "HORIZONTAL" as const, itemSpacing: 8, fills: [{ type: "SOLID", color: { r: 0, g: 0.6, b: 0.3 } }], effects: [{ type: "DROP_SHADOW", radius: 8, offset: { x: 0, y: 4 } }] },
                { name: "Hidden", type: "TEXT", visible: false, characters: "secret draft" },
              ],
            },
          ],
        },
      ],
    },
  };

  it("extracts named colors, typography, spacing, radius, effects and frame layout", () => {
    const result = summarizeFigmaFile(styled, "https://www.figma.com/design/AbcD12345", "2026-12-05T00:00:00.000Z");
    expect(result.tokens[0]).toEqual({ name: "Brand/Green", value: "#00994D", category: "color" });
    expect(result.tokens).toContainEqual({ name: "Heading/H1", value: "Inter 700 48px/56px", category: "typography" });
    expect(result.tokens).toContainEqual({ name: "space-24", value: "24px", category: "spacing" });
    expect(result.tokens).toContainEqual({ name: "radius-12", value: "radius 12px", category: "spacing" });
    expect(result.tokens.some((token) => token.category === "effect" && token.value.startsWith("drop shadow"))).toBe(true);
    expect(result.pages[0]?.summary).toContain("Desktop (1440x900, vertical auto-layout, gap 24, padding 64/80/64/80)");
    expect(result.pages[0]?.summary).not.toContain("secret draft");
  });

  it("keeps the selected node from share links", () => {
    expect(parseFigmaFileUrl("https://www.figma.com/design/AbcD12345/x?node-id=12-34").nodeId).toBe("12:34");
    expect(parseFigmaFileUrl("https://www.figma.com/design/AbcD12345/x?node-id=evil").nodeId).toBeUndefined();
  });

  const answer = (images: Record<string, string>) =>
    vi.fn<typeof fetch>().mockImplementation(async (url) => (String(url).includes("/v1/images/") ? Response.json({ images }) : Response.json(styled)));

  it("adds a small JPEG render of the frame, and still imports when rendering fails", async () => {
    const url = "https://figma-alpha-api.s3.us-west-2.amazonaws.com/images/abc";
    const fetcher = answer({ "10:1": url });
    const result = await retrieveFigmaReference("https://www.figma.com/design/AbcD12345/file", "token", fetcher);
    expect(fetcher.mock.calls.map((call) => call[0])).toContain("https://api.figma.com/v1/images/AbcD12345?ids=10%3A1&format=jpg&scale=0.83");
    expect(result.assets).toEqual([{ name: "Preview: Desktop", mimeType: "image/jpeg", sourceUrl: url }]);

    const failing = vi
      .fn<typeof fetch>()
      .mockImplementation(async (target) => (String(target).includes("/v1/images/") ? new Response("", { status: 500 }) : Response.json(styled)));
    await expect(retrieveFigmaReference("https://www.figma.com/design/AbcD12345/file", "token", failing)).resolves.toMatchObject({ assets: [] });
  });

  it("drops preview URLs outside Figma's image hosts", async () => {
    const fetcher = answer({ "10:1": "https://evil.test/x.png" });
    expect((await retrieveFigmaReference("https://www.figma.com/design/AbcD12345/file", "token", fetcher)).assets).toEqual([]);
  });

  it("sends a merchant's own Figma sign-in as a Bearer token, and asks to reconnect when Figma refuses it", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("", { status: 401 }));
    await expect(
      retrieveFigmaReference("https://www.figma.com/design/AbcD12345/file", { oauth: "figu_merchant" }, fetcher),
    ).rejects.toThrow(FIGMA_RECONNECT_MESSAGE);
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining("https://api.figma.com/v1/files/AbcD12345"),
      expect.objectContaining({ headers: { Authorization: "Bearer figu_merchant" } }),
    );
  });

  it("asks to reconnect when Figma answers a dead token with 403", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ status: 403, err: "Invalid token" }, { status: 403 }));
    await expect(
      retrieveFigmaReference("https://www.figma.com/design/AbcD12345/file", { oauth: "figu_dead" }, fetcher),
    ).rejects.toThrow(FIGMA_RECONNECT_MESSAGE);
  });
});

describe("downloadFigmaPreview", () => {
  const reference = {
    fileName: "Landing page",
    sourceUrl: "https://www.figma.com/design/AbcD12345",
    retrievedAt: "2026-12-06T00:00:00.000Z",
    pages: [],
    tokens: [],
    components: [],
    assets: [{ name: "Preview: home", mimeType: "image/png", sourceUrl: "https://figma-alpha-api.s3.us-west-2.amazonaws.com/images/x" }],
    limitations: [],
  } as unknown as Parameters<typeof downloadFigmaPreview>[0];

  it("downloads the first frame render from Figma's image host as base64", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(new Uint8Array([137, 80, 78, 71]), { status: 200, headers: { "content-type": "image/png" } }));
    const image = await downloadFigmaPreview(reference, fetcher);
    expect(image).toEqual({ name: "Landing-page.png", mimeType: "image/png", base64: "iVBORw==" });
  });

  it("skips untrusted hosts and non-images", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("<html>", { status: 200, headers: { "content-type": "text/html" } }));
    expect(await downloadFigmaPreview({ ...reference, assets: [{ name: "Preview: x", sourceUrl: "https://evil.example/x.png" }] } as typeof reference, fetcher)).toBeUndefined();
    expect(fetcher).not.toHaveBeenCalled();
    expect(await downloadFigmaPreview(reference, fetcher)).toBeUndefined();
  });
});

describe("figma artwork", () => {
  it("lists the design's photos and icons with download links", async () => {
    const host = "https://figma-alpha-api.s3.us-west-2.amazonaws.com";
    const file = {
      name: "Shop",
      document: {
        children: [
          {
            name: "Page",
            children: [
              {
                id: "1:2",
                type: "FRAME",
                name: "Home",
                children: [
                  { id: "1:3", type: "RECTANGLE", name: "Hero", absoluteBoundingBox: { width: 800, height: 400 }, fills: [{ type: "IMAGE", imageRef: "abc" }] },
                  { id: "1:4", type: "VECTOR", name: "Cart", absoluteBoundingBox: { width: 24, height: 24 } },
                ],
              },
            ],
          },
        ],
      },
    };
    const fetcher = (async (url: string) => {
      if (url.endsWith("/images")) return Response.json({ meta: { images: { abc: `${host}/hero` } } });
      if (url.includes("format=svg")) return Response.json({ images: { "1:4": `${host}/cart` } });
      if (url.includes("/v1/images/")) return Response.json({ images: {} });
      if (url.includes("/nodes?")) return Response.json({ nodes: { "1:2": { document: file.document.children[0].children[0] } } });
      return Response.json(file);
    }) as unknown as typeof fetch;
    const result = await retrieveFigmaReference("https://www.figma.com/design/AbcD12345/file", "token", fetcher);
    expect(result.assets).toEqual([
      // Photos are the original uploads: Figma only has to render the icons.
      { name: "Image: p01", sourceUrl: `${host}/hero` },
      { name: "Icon: i01", mimeType: "image/svg+xml", sourceUrl: `${host}/cart` },
    ]);
    expect(result.layout).toContain("picture p01");
  });
});

describe("frame layout", () => {
  const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
  const photo = (id: string, ref: string, area: ReturnType<typeof box>) => ({
    id, type: "RECTANGLE", name: "image", absoluteBoundingBox: area, fills: [{ type: "IMAGE", imageRef: ref }],
  });
  const frame = {
    id: "1:1", type: "FRAME", name: "Home", absoluteBoundingBox: box(0, 0, 1000, 2000),
    children: [
      // A placeholder photo under the real one, in a clipping card: one picture, rendered as seen.
      { id: "1:2", type: "FRAME", clipsContent: true, cornerRadius: 24, absoluteBoundingBox: box(0, 0, 300, 400),
        fills: [{ type: "IMAGE", imageRef: "old" }], children: [photo("1:3", "new", box(0, 0, 600, 400))] },
      { id: "1:4", type: "TEXT", characters: "Plan your best trip ever", absoluteBoundingBox: box(0, 420, 500, 58),
        style: { fontFamily: "Urbanist", fontWeight: 700, fontSize: 48, lineHeightPx: 58 }, fills: [{ type: "SOLID", color: { r: 0, g: 0, b: 0 } }] },
      // Covered completely by the photo drawn after it.
      photo("1:5", "under", box(0, 500, 200, 100)),
      photo("1:6", "over", box(0, 500, 200, 100)),
      { id: "1:7", type: "TEXT", characters: "© 2023 Travel Pulse. All rights reserved", absoluteBoundingBox: box(0, 1900, 500, 30) },
    ],
  };

  it("lists text with its font and colour, each visible picture once, and the brand", () => {
    const result = readFrameLayout(frame);
    expect(result.text).toContain('[0,420 500x58] text "Plan your best trip ever" Urbanist 700 48/58 #000000');
    // The card shows the photo drawn on top of its placeholder.
    expect(result.pictures.map((picture) => picture.imageRef)).toEqual(["new", "over"]);
    expect(result.brandName).toBe("Travel Pulse");
  });
});

describe("Figma plan limits", () => {
  it("says how long to wait instead of retrying for minutes", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("", { status: 429, headers: { "retry-after": "220148" } }));
    await expect(retrieveFigmaReference("https://www.figma.com/design/AbcD12345/file", "other-token", fetcher)).rejects.toThrow("Try again in about 61 hours");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("lean Figma import", () => {
  const icon = {
    id: "1:4", type: "FRAME", name: "Cart", absoluteBoundingBox: { x: 100, y: 50, width: 24, height: 24 },
    children: [
      {
        id: "1:5", type: "VECTOR", absoluteBoundingBox: { x: 102, y: 53, width: 20, height: 18 }, size: { x: 20, y: 18 },
        relativeTransform: [[1, 0, 2], [0, 1, 3]], fills: [{ type: "SOLID", color: { r: 0, g: 0, b: 0 } }],
        fillGeometry: [{ path: "M0 0L20 0L10 18Z", windingRule: "NONZERO" }],
      },
    ],
  };
  const home = { id: "1:2", type: "FRAME", name: "Home", absoluteBoundingBox: { x: 0, y: 0, width: 1200, height: 800 }, children: [icon] };

  it("draws icons from the design read, so only the page itself is rendered", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) =>
      String(url).includes("/nodes?") ? Response.json({ nodes: { "1:2": { document: home } } }) : Response.json({ images: {} }),
    );
    const result = await retrieveFigmaReference("https://www.figma.com/design/AbcD12345/file?node-id=1-2", "lean-token", fetcher);
    const drawn = result.assets.find((asset) => asset.name === "Icon: i01")?.sourceUrl ?? "";
    expect(Buffer.from(drawn.split(",")[1], "base64").toString()).toContain('<path transform="matrix(1 0 0 1 2 3)" d="M0 0L20 0L10 18Z" fill="#000000"/>');
    expect(fetcher.mock.calls.map((call) => String(call[0])).filter((url) => url.includes("/v1/"))).toHaveLength(2);

    // Figma refuses the next read: the copy from a moment ago is used and marked as such.
    const limited = vi.fn<typeof fetch>().mockResolvedValue(new Response("", { status: 429, headers: { "retry-after": "3600" } }));
    const again = await retrieveFigmaReference("https://www.figma.com/design/AbcD12345/file?node-id=1-2", "lean-token", limited);
    expect(again.savedCopyFrom).toBe(result.retrievedAt);
    // Never handed to a different sign-in.
    await expect(
      retrieveFigmaReference("https://www.figma.com/design/AbcD12345/file?node-id=1-2", "stranger-token", limited),
    ).rejects.toThrow("usage limit");
  });

  it("leaves path text that is not a path out of the markup", () => {
    const bad = { ...icon, children: [{ ...icon.children[0], fillGeometry: [{ path: '"/><script>' }] }] };
    expect(readFrameLayout({ ...home, children: [bad] }).icons[0].svg).toBeUndefined();
  });
});

describe("cropped photos", () => {
  const area = { x: 0, y: 0, width: 576, height: 1117 };
  const photo = (fill: Record<string, unknown>) => ({
    id: "1:1", type: "FRAME", name: "Home", absoluteBoundingBox: area,
    children: [{ id: "1:2", type: "RECTANGLE", absoluteBoundingBox: area, fills: [{ type: "IMAGE", imageRef: "a", ...fill }] }],
  });

  it("says which part of the upload the design shows", () => {
    const cropped = photo({ scaleMode: "STRETCH", imageTransform: [[0.282, 0, 0.236], [0, 1, 0]] });
    expect(readFrameLayout(cropped).text).toContain("picture p01 (crop: object-fit cover, object-position 33% 50%)");
  });

  it("says nothing about a centred photo", () => {
    expect(readFrameLayout(photo({ scaleMode: "FILL" })).text).not.toContain("crop:");
  });
});
