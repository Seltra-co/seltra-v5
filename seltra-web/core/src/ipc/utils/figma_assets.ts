import fs from "node:fs";
import path from "node:path";

/**
 * Photos and icons of an imported Figma design, saved into the app, and the visual check against the design.
 *
 * The import lists temporary download links in the design data attached to the prompt. They are fetched here,
 * before the agent starts, so it uses real files and spends no tokens moving them. Only Figma's own hosts are
 * fetched, only images are kept, and an SVG that could run code is dropped.
 */
export const FIGMA_MARKER = "Figma design reference imported by Seltra.";
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_BYTES = 40 * 1024 * 1024;
// A full landing page easily has 20 photos plus logos and icons.
const MAX_FILES = 48;
// One look at the finished page: a second round added about two minutes to a build.
export const MAX_FIGMA_COMPARISONS = 1;
const COMPARISON_WINDOW_MS = 45 * 60_000;

const ASSET = /\{\s*"name":\s*"((?:Image|Icon): (?:[^"\\]|\\.)*)",(?:\s*"mimeType":\s*"[^"]*",)?\s*"sourceUrl":\s*"((?:https:|data:image\/svg\+xml;base64,)[^"\\\s]+)"\s*\}/g;

export function isFigmaHost(url: URL): boolean {
  return url.protocol === "https:" && (url.hostname.endsWith(".figma.com") || /^figma[a-z0-9-]*\.s3[a-z0-9.-]*\.amazonaws\.com$/.test(url.hostname));
}

export function imageExtension(bytes: Buffer): "png" | "jpg" | "webp" | "gif" | "svg" | null {
  if (bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "jpg";
  if (bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP") return "webp";
  if (bytes.subarray(0, 3).toString() === "GIF") return "gif";
  const text = bytes.toString("utf8");
  if (!/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(text)) return null;
  const unsafe = /<script|<foreignObject|<!ENTITY|\son[a-z]+\s*=|javascript:|href\s*=\s*["']\s*(?!#|data:image\/)/i;
  return unsafe.test(text) ? null : "svg";
}

export async function saveFigmaAssets(prompt: string, appPath: string, fetcher: typeof fetch = fetch): Promise<string> {
  if (!prompt.includes(FIGMA_MARKER)) return prompt;
  try {
    // The marker file switches on the comparison with the design for this build.
    fs.mkdirSync(path.join(appPath, ".dyad"), { recursive: true });
    fs.writeFileSync(path.join(appPath, ".dyad", "figma-target.json"), JSON.stringify({ at: Date.now(), compared: 0 }));
  } catch {
    return prompt;
  }
  let total = 0;
  const saved: string[] = [];
  let result = prompt;
  for (const [index, match] of [...prompt.matchAll(ASSET)].slice(0, MAX_FILES).entries()) {
    try {
      let bytes: Buffer;
      if (match[2].startsWith("data:")) {
        // An icon Seltra drew itself from the design: already here, nothing to download.
        bytes = Buffer.from(match[2].slice(match[2].indexOf(",") + 1), "base64");
      } else {
        const url = new URL(match[2]);
        if (!isFigmaHost(url)) continue;
        const response = await fetcher(url.toString(), { redirect: "error", signal: AbortSignal.timeout(15_000) });
        if (!response.ok || Number(response.headers.get("content-length") ?? 0) > MAX_FILE_BYTES) continue;
        bytes = Buffer.from(await response.arrayBuffer());
      }
      const extension = imageExtension(bytes);
      if (!extension || bytes.length > MAX_FILE_BYTES || total + bytes.length > MAX_TOTAL_BYTES) continue;
      total += bytes.length;
      const slug = match[1].replace(/^(Image|Icon): /, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
      const file = `${String(index + 1).padStart(2, "0")}-${slug || "asset"}.${extension}`;
      fs.mkdirSync(path.join(appPath, "public", "figma"), { recursive: true });
      fs.writeFileSync(path.join(appPath, "public", "figma", file), bytes);
      saved.push(`/figma/${file} (${match[1].replace(/[<>]/g, "")})`);
      result = result.replace(match[2], `/figma/${file}`);
    } catch {
      // One missing picture never stops the build.
    }
  }
  if (!saved.length) return result;
  return `${result}\n\nSeltra saved the design's own pictures into public/figma/. Use these files where the design shows them instead of generating or inventing images. All of them are saved, including large ones that a file listing or search may not show, so never treat one as missing:\n${saved.join("\n")}`;
}

/** True while an imported design is being rebuilt: the design answers the questions, so none are asked. */
export function isRebuildingFigmaDesign(appPath: string): boolean {
  try {
    const state = JSON.parse(fs.readFileSync(path.join(appPath, ".dyad", "figma-target.json"), "utf8")) as { at: number };
    return Date.now() - state.at <= COMPARISON_WINDOW_MS;
  } catch {
    return false;
  }
}

/** The desktop screenshot to compare with the design, once per import. */
export function takeFigmaComparison(appPath: string): Array<{ type: "text"; text: string } | { type: "image-url"; url: string }> | null {
  const marker = path.join(appPath, ".dyad", "figma-target.json");
  try {
    const state = JSON.parse(fs.readFileSync(marker, "utf8")) as { at: number; compared: number };
    if (Date.now() - state.at > COMPARISON_WINDOW_MS || state.compared >= MAX_FIGMA_COMPARISONS) return null;
    const shot = fs.readFileSync(path.join(appPath, ".dyad", "qa", "desktop-home.jpg"));
    fs.writeFileSync(marker, JSON.stringify({ ...state, compared: state.compared + 1 }));
    const last = state.compared + 1 >= MAX_FIGMA_COMPARISONS;
    return [
      {
        type: "text",
        text: `This is your page at desktop width. Compare it with the Figma design render attached to the request: section order, layout and proportions, colours, fonts, spacing, wording and pictures. Fix the clear differences in one step. ${last ? "This is the final comparison; do not check again." : "Then run check_in_browser once more."} If it already matches, say so and stop.`,
      },
      { type: "image-url", url: `data:image/jpeg;base64,${shot.toString("base64")}` },
    ];
  } catch {
    return null;
  }
}
