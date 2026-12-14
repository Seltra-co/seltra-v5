import { describe, expect, it, vi } from "vitest";
import {
  anotherDirection, clipText, colourDistance, difference, directionsPatch, DirectionsError, extractJson, MAX_REGENERATIONS,
  normaliseCopy, normaliseDirection, proposeDirections, replyDiagnosis, quality, refineDirection, type Complete, type DesignDirection, type DirectionContext,
} from "./directions.js";

const context: DirectionContext = { request: "A kente and adinkra textile shop in Kumasi", storeName: "Kente House", products: ["Kente stole", "Adinkra cloth"] };

// Two fixtures a designer would call clearly different.
const editorial = {
  name: "Heritage editorial", rationale: "Large photography of the weave sells the craft and the story behind each cloth.",
  layout: "Full-bleed photo hero, story, wide product grid, testimonials, footer", navigation: "Top bar with Shop, Our story, Journal and Cart",
  palette: { background: "#FAF6EF", surface: "#F1E8D8", text: "#1E1A16", primary: "#8A3B12", accent: "#D9A441" },
  typography: { display: "Cormorant Garamond", body: "Lora" }, density: "airy", imagery: "full-bleed photo",
  sections: [{ kind: "hero-editorial" }, { kind: "story" }, { kind: "product-grid" }, { kind: "testimonials" }, { kind: "footer" }],
};
const market = {
  name: "Market bold", rationale: "Bright colour blocks and quick add-to-bag buttons turn browsers into buyers fast.",
  layout: "Offer hero, category strip, compact carousel, promo banner, FAQ, footer", navigation: "Sticky bottom bar on mobile: Home, Categories, Search, Bag",
  palette: { background: "#0F172A", surface: "#1E293B", text: "#F8FAFC", primary: "#22C55E", accent: "#F59E0B" },
  typography: { display: "Syne", body: "DM Sans" }, density: "compact", imagery: "product cutouts",
  sections: [{ kind: "hero-offer" }, { kind: "category-strip" }, { kind: "product-carousel" }, { kind: "promo-banner" }, { kind: "faq" }, { kind: "footer" }],
};
// A near copy of `editorial` with a new name: the case the owner does not want.
const lookalike = { ...editorial, name: "Classic craft", palette: { ...editorial.palette, primary: "#8B3D14" } };

const dir = (value: unknown, id: string) => normaliseDirection(value, id)!;
const ids = () => { let n = 0; return () => `d${++n}`; };

function scripted(replies: unknown[]) {
  const calls: Array<Array<{ role: string; content: string }>> = [];
  const complete: Complete = vi.fn(async (messages) => {
    calls.push(messages);
    const next = replies.shift();
    if (next === undefined) throw new Error("no more scripted replies");
    return typeof next === "string" ? next : JSON.stringify(next);
  });
  return { complete, calls };
}

describe("parsing model replies", () => {
  it("reads JSON inside code fences and prose, and normalises case and colours", () => {
    const text = 'Here you go:\n```json\n{"directions":[' + JSON.stringify({ ...editorial, density: "AIRY", palette: { ...editorial.palette, primary: "#8a3b12" } }) + "]}\n```";
    const parsed = extractJson(text) as { directions: unknown[] };
    const d = dir(parsed.directions[0], "a");
    expect(d).toMatchObject({ id: "a", version: 1, density: "airy", palette: { primary: "#8A3B12" } });
  });

  it("keeps fonts on the allow-list by mapping others to a close allowed family", () => {
    expect(dir({ ...editorial, typography: { display: "Comic Sans", body: "Lora" } }, "a").typography).toEqual({ display: "Space Grotesk", body: "Lora" });
    expect(dir({ ...editorial, typography: { display: "Merriweather, serif", body: "'Open Sans', sans-serif" } }, "a").typography).toEqual({ display: "Fraunces", body: "Inter" });
    expect(dir({ ...editorial, typography: { display: "Playfair Display SC", body: "inter" } }, "a").typography).toEqual({ display: "Playfair Display", body: "Inter" });
  });

  it("accepts the ways a model writes colours, density and imagery", () => {
    const d = dir({ ...editorial, palette: { ...editorial.palette, text: "#222", accent: "rgb(217, 164, 65)" }, density: "spacious", imagery: "Lifestyle photography, full-bleed" }, "a");
    expect(d.palette).toMatchObject({ text: "#222222", accent: "#D9A441" });
    expect(d).toMatchObject({ density: "airy", imagery: "full-bleed photo" });
    expect(dir({ ...editorial, imagery: "product cutouts on soft colour" }, "a").imagery).toBe("product cutouts");
  });

  it("fills in missing card text rather than losing the direction", () => {
    const { rationale: _r, layout: _l, navigation: _n, ...bare } = editorial;
    const d = dir(bare, "a");
    expect(d.navigation).toBe("Top bar: Shop, About, Cart");
    expect(d.layout).toContain("hero editorial");
    expect(d.rationale.length).toBeGreaterThan(0);
  });

  it("refuses bad colours and too few sections", () => {
    expect(normaliseDirection({ ...editorial, palette: { ...editorial.palette, text: "black" } }, "a")).toBeUndefined();
    expect(normaliseDirection({ ...editorial, sections: [{ kind: "footer" }] }, "a")).toBeUndefined();
    expect(normaliseDirection({ ...editorial, sections: [{ kind: "carousel-3d" }, { kind: "footer" }] }, "a")).toBeUndefined();
  });

  it("drops HTML-looking fields: only the spec survives", () => {
    const d = dir({ ...editorial, html: "<script>alert(1)</script>" }, "a");
    expect(JSON.stringify(d)).not.toContain("script");
  });
});

describe("difference (the owner's four groups)", () => {
  it("two genuinely different directions are distinct in every group", () => {
    const diff = difference(dir(editorial, "a"), dir(market, "b"));
    expect(diff.distinct).toBe(true);
    expect(diff.layout).toBeGreaterThan(0.5);
    expect(diff.palette).toBeGreaterThan(0.5);
    expect(diff.typography).toBe(1);
    expect(diff.densityImagery).toBe(1);
  });

  it("a renamed near-copy is not distinct, and says what is too close", () => {
    const diff = difference(dir(editorial, "a"), dir(lookalike, "b"));
    expect(diff.distinct).toBe(false);
    expect(diff.tooClose).toEqual(expect.arrayContaining(["layout and section order", "colours and typefaces"]));
  });

  it("same layout but different look is still too similar (layout must differ)", () => {
    const recoloured = { ...market, sections: editorial.sections, layout: editorial.layout };
    expect(difference(dir(editorial, "a"), dir(recoloured, "b")).tooClose).toContain("layout and section order");
  });

  it("colour distance: identical is 0, near shades are small, opposites are 1", () => {
    expect(colourDistance("#8A3B12", "#8A3B12")).toBe(0);
    expect(colourDistance("#8A3B12", "#8B3D14")).toBeLessThan(0.05);
    expect(colourDistance("#000000", "#FFFFFF")).toBe(1);
  });

  it("quality prefers a selling layout with a hero, products and a footer", () => {
    const weak = dir({ ...editorial, sections: [{ kind: "faq" }, { kind: "story" }] }, "w");
    expect(quality(dir(editorial, "a"), context)).toBeGreaterThan(quality(weak, context));
  });
});

describe("proposeDirections", () => {
  it("one call when the pair is already distinct", async () => {
    const model = scripted([{ directions: [editorial, market] }]);
    const result = await proposeDirections({ complete: model.complete, context, newId: ids() });
    expect(result.calls).toBe(1);
    expect(result.directions.map((d) => d.name)).toEqual(["Heritage editorial", "Market bold"]);
    expect(result.directions.map((d) => d.id)).toEqual(["d1", "d2"]);
    expect(model.calls[0][1].content).toContain("Kente House");
  });

  it("regenerates only the weaker of a too-similar pair, keeping its id, and tells the model what to change", async () => {
    const weakLookalike = { ...lookalike, sections: [{ kind: "hero-editorial" }, { kind: "story" }, { kind: "testimonials" }, { kind: "footer" }] }; // no products
    const model = scripted([{ directions: [editorial, weakLookalike] }, { direction: market }]);
    const result = await proposeDirections({ complete: model.complete, context, newId: ids() });
    expect(result.calls).toBe(2);
    expect(result.directions[0].name).toBe("Heritage editorial"); // the stronger one is untouched
    expect(result.directions[1]).toMatchObject({ id: "d2", name: "Market bold" });
    expect(model.calls[1][1].content).toContain("Heritage editorial");
    expect(model.calls[1][1].content).toMatch(/layout and section order/);
  });

  it("gives up after the bounded number of regenerations", async () => {
    const model = scripted([{ directions: [editorial, lookalike] }, ...Array.from({ length: MAX_REGENERATIONS }, () => ({ direction: lookalike }))]);
    await expect(proposeDirections({ complete: model.complete, context, newId: ids() })).rejects.toMatchObject({ code: "DIRECTIONS_TOO_SIMILAR" });
    expect(model.complete).toHaveBeenCalledTimes(1 + MAX_REGENERATIONS);
  });

  it("recovers when the model returns only one usable direction", async () => {
    const model = scripted([{ directions: [editorial, { name: "broken" }] }, { direction: market }]);
    const result = await proposeDirections({ complete: model.complete, context, newId: ids() });
    expect(result.directions.map((d) => d.name)).toEqual(["Heritage editorial", "Market bold"]);
  });

  it("reports an unreadable reply instead of inventing directions", async () => {
    const model = scripted(["sorry, I cannot", "still no", "nope"]);
    await expect(proposeDirections({ complete: model.complete, context, newId: ids() })).rejects.toBeInstanceOf(DirectionsError);
  });
});

describe("refine and another touch one direction only", () => {
  const a = dir(editorial, "a");
  const b = dir(market, "b");

  it("refine returns the same id at the next version, and only that direction", async () => {
    const warmer = { ...editorial, palette: { ...editorial.palette, primary: "#B5471B" } };
    const model = scripted([{ direction: warmer }]);
    const result = await refineDirection({ complete: model.complete, context, target: a, other: b, instruction: "warmer colours, bigger buttons" });
    expect(result.direction).toMatchObject({ id: "a", version: 2, palette: { primary: "#B5471B" } });
    expect(model.calls[0][1].content).toContain("warmer colours, bigger buttons");
    expect(model.complete).toHaveBeenCalledTimes(1);
  });

  it("refine retries when the change would make it look like the other direction", async () => {
    const copiesOther = { ...market, name: "Heritage editorial" };
    const model = scripted([{ direction: copiesOther }, { direction: editorial }]);
    const result = await refineDirection({ complete: model.complete, context, target: a, other: b, instruction: "make it pop" });
    expect(result.calls).toBe(2);
    expect(model.calls[1][1].content).toContain("clearly different");
  });

  it("another replaces the unchosen direction with a new id, distinct from the kept one", async () => {
    const third = { ...market, name: "Studio minimal", typography: { display: "Space Grotesk", body: "Inter" }, imagery: "minimal", palette: { background: "#FFFFFF", surface: "#F4F4F5", text: "#18181B", primary: "#2563EB", accent: "#E11D48" }, sections: [{ kind: "hero-split" }, { kind: "product-grid" }, { kind: "faq" }, { kind: "footer" }], navigation: "Left rail with categories and a search box" };
    const model = scripted([{ direction: third }]);
    const result = await anotherDirection({ complete: model.complete, context, keep: a, replace: b, newId: () => "c" });
    expect(result.direction).toMatchObject({ id: "c", name: "Studio minimal" });
  });
});

describe("directionsPatch", () => {
  const a = dir(editorial, "a");
  const b = dir(market, "b");

  it("propose supersedes the earlier pair and clears a selection", () => {
    const next = directionsPatch([a, b], { kind: "propose", directions: [{ ...a, id: "c" }, { ...b, id: "d" }] }, "a");
    expect(next.directions.filter((d) => !d.superseded).map((d) => d.id)).toEqual(["c", "d"]);
    expect(next.selectedDirectionId).toBeNull();
  });

  it("refining the chosen direction keeps the choice; replacing it clears the choice", () => {
    const refined = directionsPatch([a, b], { kind: "replace", replacedId: "a", direction: { ...a, version: 2 } }, "a");
    expect(refined.selectedDirectionId).toBeUndefined();
    expect(refined.directions.filter((d) => d.id === "a").map((d) => [d.version, Boolean(d.superseded)])).toEqual([[1, true], [2, false]]);
    const replaced = directionsPatch([a, b], { kind: "replace", replacedId: "a", direction: { ...b, id: "c" } }, "a");
    expect(replaced.selectedDirectionId).toBeNull();
  });

  it("keeps history within the Backend's limit without dropping current directions", () => {
    let all: DesignDirection[] = [a, b];
    for (let i = 0; i < 10; i++) all = directionsPatch(all, { kind: "propose", directions: [{ ...a, id: `x${i}` }, { ...b, id: `y${i}` }] }).directions;
    expect(all.length).toBeLessThanOrEqual(12);
    expect(all.filter((d) => !d.superseded).map((d) => d.id)).toEqual(["x9", "y9"]);
  });

  it("refuses to replace a direction that is not current", () => {
    expect(() => directionsPatch([{ ...a, superseded: true }, b], { kind: "replace", replacedId: "a", direction: a })).toThrow(DirectionsError);
  });
});

describe("explaining an unusable reply (shape only)", () => {
  it("names the cause", () => {
    expect(replyDiagnosis("")).toBe("empty reply");
    expect(replyDiagnosis('{"directions":[{"name":"A","palette":{')).toMatch(/^reply cut off/);
    expect(replyDiagnosis("Sorry, I cannot help.")).toMatch(/^no readable JSON/);
    expect(replyDiagnosis('{"ideas":[]}')).toBe("JSON without directions (keys: ideas)");
    expect(replyDiagnosis(JSON.stringify({ directions: [editorial, { ...market, palette: { ...market.palette, text: "white" } }] }))).toBe("#1: ok | #2: palette.text not a colour");
  });

  it("travels with DIRECTIONS_UNREADABLE", async () => {
    const { complete } = scripted(["", "", ""]);
    const error = await proposeDirections({ complete, context, newId: ids() }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DirectionsError);
    expect((error as DirectionsError).detail).toEqual(["empty reply", "empty reply", "empty reply"]);
  });
});

describe("preview copy (real words for the preview)", () => {
  const copy = {
    headline: "Woven in Bonwire, worn everywhere", subhead: "Hand-loomed kente for weddings and everyday pride.", cta: "Shop kente",
    products: [{ name: "Kente stole", price: "GH₵ 450" }, { name: "Adinkra cloth", price: "GH₵ 220" }, "Gift wrap"], categories: ["Stoles", "Cloth", ""],
    story: "Three generations of weavers.", photoQuery: "kente weaving <script>",
  };
  it("keeps usable copy with the direction and cleans it", () => {
    const d = normaliseDirection({ ...editorial, copy }, "a")!;
    expect(d.copy?.headline).toBe("Woven in Bonwire, worn everywhere");
    expect(d.copy?.products).toEqual([{ name: "Kente stole", price: "GH₵ 450" }, { name: "Adinkra cloth", price: "GH₵ 220" }, { name: "Gift wrap" }]);
    expect(d.copy?.categories).toEqual(["Stoles", "Cloth"]);
    expect(d.copy?.photoQuery).toBe("kente weaving script");
  });
  it("drops copy without a headline instead of failing the direction", () => {
    expect(normaliseCopy({ products: [] })).toBeUndefined();
    const d = normaliseDirection({ ...editorial, copy: { products: [{ name: "x" }] } }, "a")!;
    expect(d).toBeDefined();
    expect(d.copy).toBeUndefined();
  });
  it("keeps the shop name the merchant gave, and only when there is one", () => {
    expect(normaliseCopy({ storeName: "Nkuto Naturals", headline: "Shea from the north" })?.storeName).toBe("Nkuto Naturals");
    expect(normaliseCopy({ headline: "Shea from the north" })).not.toHaveProperty("storeName");
  });
  it("caps lists and lengths", () => {
    const many = normaliseCopy({ headline: "h".repeat(200), products: Array.from({ length: 10 }, (_, i) => ({ name: `P${i}` })), categories: Array.from({ length: 9 }, (_, i) => `C${i}`) })!;
    expect(many.headline.length).toBeLessThanOrEqual(80);
    expect(many.products).toHaveLength(6);
    expect(many.categories).toHaveLength(6);
  });
});

describe("clipText", () => {
  it("cuts long direction text at a sentence end, not mid-thought", () => {
    const nav = "Sticky top bar with the logo left, category links (Shea Butter, Black Soap, Oils, Hair, Gifts) centre, and a search icon plus cart with item count right. On mobile it collapses to a hamburger with the categories and a bottom cart button.";
    expect(clipText(nav, 200)).toBe("Sticky top bar with the logo left, category links (Shea Butter, Black Soap, Oils, Hair, Gifts) centre, and a search icon plus cart with item count right.");
    expect(clipText("short", 200)).toBe("short");
    expect(clipText("one two three four five six seven eight nine ten", 20)).toBe("one two three four…");
  });
});
