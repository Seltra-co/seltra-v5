import { describe, expect, it } from "vitest";
import { parseAppearance } from "./appearance.js";

describe("parseAppearance", () => {
  it("reads title, description, social image and the first icon", () => {
    const html = `<!doctype html><html><head>
      <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
      <link rel="icon" type="image/png" href="/favicon.png" />
      <title>Munchr &amp; Co — food delivery</title>
      <meta name="description" content="Order from nearby restaurants." />
      <meta property="og:image" content="https://cdn.example.com/card.png" />
    </head><body></body></html>`;
    expect(parseAppearance(html)).toEqual({
      title: "Munchr & Co — food delivery",
      description: "Order from nearby restaurants.",
      siteName: "",
      image: "https://cdn.example.com/card.png",
      icon: "/favicon.svg",
    });
  });

  it("prefers Open Graph text and tolerates a page with no tags", () => {
    expect(parseAppearance(`<title>Plain</title><meta property="og:title" content="Card title"><meta property="og:description" content="Card text">`)).toMatchObject({ title: "Card title", description: "Card text" });
    expect(parseAppearance("<html></html>")).toEqual({ title: "", description: "", siteName: "", image: "", icon: "" });
  });
});
