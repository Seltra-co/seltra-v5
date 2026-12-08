/**
 * Reads one Figma frame into what the builder needs to rebuild it: every visible layer with its position,
 * text, fonts and colours, plus the list of pictures and icons to download. Pure functions, no network.
 */
export type LayoutColor = { r?: number; g?: number; b?: number; a?: number };
type Box = { x?: number; y?: number; width?: number; height?: number };
type Paint = {
  type?: string;
  visible?: boolean;
  color?: LayoutColor;
  opacity?: number;
  imageRef?: string;
  /** How a cropped photo is placed: which part of the original fills the layer. */
  scaleMode?: string;
  imageTransform?: number[][];
  gradientStops?: { color?: LayoutColor }[];
};
export type LayoutNode = {
  id?: string;
  name?: string;
  type?: string;
  visible?: boolean;
  opacity?: number;
  characters?: string;
  fills?: Paint[];
  strokes?: Paint[];
  strokeWeight?: number;
  cornerRadius?: number;
  clipsContent?: boolean;
  style?: {
    fontFamily?: string;
    fontWeight?: number;
    fontSize?: number;
    lineHeightPx?: number;
    letterSpacing?: number;
    textAlignHorizontal?: string;
  };
  effects?: { type?: string; visible?: boolean; radius?: number; offset?: { x?: number; y?: number }; color?: LayoutColor }[];
  layoutMode?: string;
  itemSpacing?: number;
  absoluteBoundingBox?: Box;
  /** Shape data, sent by Figma when the read asks for geometry=paths. */
  fillGeometry?: { path?: string; windingRule?: string }[];
  strokeGeometry?: { path?: string; windingRule?: string }[];
  relativeTransform?: number[][];
  size?: { x?: number; y?: number };
  children?: LayoutNode[];
};

export type LayoutPicture = { key: string; imageRef: string };
export type LayoutIcon = { key: string; nodeId: string; svg?: string };
export type FrameLayout = {
  text: string;
  pictures: LayoutPicture[];
  icons: LayoutIcon[];
  brandName?: string;
};

const MAX_PICTURES = 36;
const MAX_ICONS = 12;
const MAX_LAYOUT_CHARS = 48_000;
const NODE_ID = /^[I\d:;]{1,80}$/;
const MAX_ICON_SVG_CHARS = 6_000;
const SVG_PATH = /^[MmLlHhVvCcSsQqTtAaZzeE\d\s.,+-]+$/;

type Rect = { x: number; y: number; w: number; h: number };
const rectOf = (box: Box | undefined): Rect | null =>
  box && box.width && box.height ? { x: box.x ?? 0, y: box.y ?? 0, w: box.width, h: box.height } : null;
const intersect = (a: Rect, b: Rect): Rect | null => {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0.5 && h > 0.5 ? { x, y, w, h } : null;
};
const contains = (outer: Rect, inner: Rect) =>
  inner.x >= outer.x - 1 && inner.y >= outer.y - 1 && inner.x + inner.w <= outer.x + outer.w + 1 && inner.y + inner.h <= outer.y + outer.h + 1;

const shown = (node: LayoutNode) => node.visible !== false && node.opacity !== 0;
const paints = (list: Paint[] | undefined) => (list ?? []).filter((paint) => paint.visible !== false && paint.opacity !== 0);
const imageFill = (node: LayoutNode) => paints(node.fills).find((paint) => paint.type === "IMAGE" && paint.imageRef);

const channel = (value: number | undefined) =>
  Math.round(Math.min(1, Math.max(0, value ?? 0)) * 255).toString(16).padStart(2, "0").toUpperCase();
function hex(color: LayoutColor, opacity = 1): string {
  const alpha = (color.a ?? 1) * opacity;
  return `#${channel(color.r)}${channel(color.g)}${channel(color.b)}${alpha < 0.995 ? channel(alpha) : ""}`;
}
function fillText(list: Paint[] | undefined): string {
  return paints(list)
    .flatMap((paint) => {
      if (paint.type === "SOLID" && paint.color) return [hex(paint.color, paint.opacity ?? 1)];
      if (paint.type?.startsWith("GRADIENT") && paint.gradientStops)
        return [`gradient(${paint.gradientStops.slice(0, 4).map((stop) => hex(stop.color ?? {})).join(" -> ")})`];
      return [];
    })
    .join(" + ");
}

function hasText(node: LayoutNode): boolean {
  return shown(node) && (node.type === "TEXT" || (node.children ?? []).some(hasText));
}
const VECTOR_TYPES = new Set(["VECTOR", "BOOLEAN_OPERATION", "STAR", "LINE", "REGULAR_POLYGON"]);
function hasVector(node: LayoutNode): boolean {
  return shown(node) && (VECTOR_TYPES.has(node.type ?? "") || (node.children ?? []).some(hasVector));
}
function hasImage(node: LayoutNode): boolean {
  return shown(node) && (!!imageFill(node) || (node.children ?? []).some(hasImage));
}

/** True when every picture inside fills the layer, so the layer renders as one photo, cropped as designed. */
function isPicture(node: LayoutNode, visible: Rect): boolean {
  if (!hasImage(node) || hasText(node) || hasVector(node)) return false;
  const covers = (child: LayoutNode): boolean => {
    if (!shown(child)) return true;
    if (imageFill(child)) {
      const rect = rectOf(child.absoluteBoundingBox);
      const part = rect && intersect(rect, visible);
      if (!part || part.w * part.h < visible.w * visible.h * 0.9) return false;
    }
    return (child.children ?? []).every(covers);
  };
  return covers(node);
}

const round = (value: number) => Math.round(value);

/** The photo that is actually seen in a layer: the one drawn last. */
function topImage(node: LayoutNode): LayoutNode | undefined {
  if (!shown(node)) return undefined;
  for (const child of [...(node.children ?? [])].reverse()) {
    const found = topImage(child);
    if (found) return found;
  }
  return imageFill(node) ? node : undefined;
}

/**
 * Where the visible part of a photo sits within the original upload, as CSS. Figma crops two ways: a transform on
 * the fill, and a photo layer larger than the box that clips it. Nothing is said when the photo is simply centred.
 */
function cropCss(layer: LayoutNode, visible: Rect): string {
  const own = rectOf(layer.absoluteBoundingBox);
  const paint = imageFill(layer);
  if (!own || !paint) return "";
  const [[a = 1, , x = 0] = [], [, d = 1, y = 0] = []] = paint.scaleMode === "STRETCH" ? (paint.imageTransform ?? []) : [];
  const axis = (start: number, size: number, from: number, length: number, scale: number, offset: number) => {
    const shownFrom = offset + ((from - start) / size) * scale;
    const shownSize = Math.min(1, (length / size) * scale);
    const position = shownSize < 0.995 ? Math.min(1, Math.max(0, shownFrom / (1 - shownSize))) : 0.5;
    return { shownSize, position: Math.round(position * 100) };
  };
  const across = axis(own.x, own.w, visible.x, visible.w, a, x);
  const down = axis(own.y, own.h, visible.y, visible.h, d, y);
  const zoom = 1 / Math.max(across.shownSize, down.shownSize);
  const moved = Math.abs(across.position - 50) > 2 || Math.abs(down.position - 50) > 2;
  if (!moved && zoom <= 1.02) return "";
  const position = `${across.position}% ${down.position}%`;
  const zoomed = zoom > 1.02 ? `, zoomed with transform: scale(${Math.round(zoom * 100) / 100}) from transform-origin ${position} inside an overflow-hidden box` : "";
  return ` (crop: object-fit cover, object-position ${position}${zoomed})`;
}

/**
 * Draws an icon from the shape data in the design read, so Figma never has to render it (renders are tightly
 * limited). Returns nothing when the shapes are missing or too heavy; the icon is then rendered by Figma instead.
 */
export function iconSvg(icon: LayoutNode): string | undefined {
  const origin = icon.absoluteBoundingBox;
  if (!origin?.width || !origin.height) return undefined;
  const shapes: string[] = [];
  let incomplete = false;
  const num = (value: number) => String(Math.round(value * 1_000) / 1_000);
  const walk = (node: LayoutNode, parent: number[]) => {
    if (!shown(node)) return;
    const [[a = 1, c = 0] = [], [b = 0, d = 1] = []] = node.relativeTransform ?? [];
    const [pa, pb, pc, pd] = parent;
    const matrix = [pa * a + pc * b, pb * a + pd * b, pa * c + pc * d, pb * c + pd * d];
    const box = node.absoluteBoundingBox;
    const layers = [
      { geometry: node.fillGeometry, fill: paints(node.fills) },
      { geometry: node.strokeGeometry, fill: paints(node.strokes) },
    ];
    for (const { geometry, fill } of layers) {
      const paint = fill[fill.length - 1];
      if (!paint) continue;
      const color = paint.color ?? paint.gradientStops?.[0]?.color;
      if (!color) continue;
      if (!geometry || !box) {
        if (VECTOR_TYPES.has(node.type ?? "")) incomplete = true;
        continue;
      }
      // Figma's paths are in the layer's own space: turn them, then line the result up with the layer's box.
      const width = node.size?.x ?? box.width ?? 0;
      const height = node.size?.y ?? box.height ?? 0;
      const xs = [0, matrix[0] * width, matrix[2] * height, matrix[0] * width + matrix[2] * height];
      const ys = [0, matrix[1] * width, matrix[3] * height, matrix[1] * width + matrix[3] * height];
      const move = [(box.x ?? 0) - (origin.x ?? 0) - Math.min(...xs), (box.y ?? 0) - (origin.y ?? 0) - Math.min(...ys)];
      for (const { path, windingRule } of geometry) {
        if (!path || !SVG_PATH.test(path)) continue;
        const rule = windingRule === "EVENODD" ? ' fill-rule="evenodd"' : "";
        shapes.push(`<path transform="matrix(${[...matrix, ...move].map(num).join(" ")})" d="${path}" fill="${hex(color, paint.opacity ?? 1)}"${rule}/>`);
      }
    }
    for (const child of node.children ?? []) walk(child, matrix);
  };
  walk(icon, [1, 0, 0, 1]);
  if (incomplete || !shapes.length) return undefined;
  const size = `${num(origin.width)} ${num(origin.height)}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${num(origin.width)}" height="${num(origin.height)}" viewBox="0 0 ${size}">${shapes.join("")}</svg>`;
  return svg.length <= MAX_ICON_SVG_CHARS ? svg : undefined;
}

export function readFrameLayout(frame: LayoutNode): FrameLayout {
  const origin = rectOf(frame.absoluteBoundingBox) ?? { x: 0, y: 0, w: 0, h: 0 };
  const pictures: (LayoutPicture & { rect: Rect; line: number })[] = [];
  const icons = new Map<string, LayoutIcon>();
  const lines: (string | null)[] = [];
  let brandName: string | undefined;
  let visited = 0;

  const place = (rect: Rect) => `[${round(rect.x - origin.x)},${round(rect.y - origin.y)} ${round(rect.w)}x${round(rect.h)}]`;
  const addPicture = (node: LayoutNode, rect: Rect, depth: number, label: string, layer: LayoutNode | undefined) => {
    const imageRef = layer && imageFill(layer)?.imageRef;
    if (!layer || !imageRef || pictures.length >= MAX_PICTURES) return;
    const key = `p${String(pictures.length + 1).padStart(2, "0")}`;
    const radius = node.cornerRadius ? ` radius ${round(node.cornerRadius)}` : "";
    pictures.push({ key, imageRef, rect, line: lines.length });
    lines.push(`${"  ".repeat(depth)}${place(rect)} ${label} ${key}${radius}${cropCss(layer, rect)}`);
  };

  const visit = (node: LayoutNode, clip: Rect, depth: number) => {
    if (!shown(node) || ++visited > 5_000) return;
    const own = rectOf(node.absoluteBoundingBox);
    const rect = own ? intersect(own, clip) : null;
    if (own && !rect) return;
    const area = rect ?? clip;
    const indent = "  ".repeat(depth);

    if (node.type === "TEXT") {
      const words = node.characters?.trim();
      if (!words) return;
      const copyright = /©\s*(?:\d{4}\s*)?([^.|©\n,]{2,40})/.exec(words);
      if (copyright && !brandName) brandName = copyright[1].replace(/all rights.*$/i, "").trim() || undefined;
      const style = node.style ?? {};
      const font = style.fontFamily
        ? ` ${style.fontFamily} ${style.fontWeight ?? 400} ${round(style.fontSize ?? 16)}/${round(style.lineHeightPx ?? style.fontSize ?? 16)}`
        : "";
      const spacing = style.letterSpacing ? ` tracking ${Math.round(style.letterSpacing * 10) / 10}` : "";
      const align = style.textAlignHorizontal && style.textAlignHorizontal !== "LEFT" ? ` ${style.textAlignHorizontal.toLowerCase()}` : "";
      lines.push(`${indent}${place(area)} text ${JSON.stringify(words.slice(0, 600))}${font}${spacing} ${fillText(node.fills)}${align}`);
      return;
    }

    if (isPicture(node, area)) {
      addPicture(node, area, depth, "picture", topImage(node));
      return;
    }

    if (own && own.w <= 64 && own.h <= 64 && hasVector(node) && !hasText(node) && !hasImage(node) && node.id && NODE_ID.test(node.id)) {
      const name = `${node.name ?? "icon"} ${round(own.w)}x${round(own.h)}`;
      let icon = icons.get(name);
      if (!icon && icons.size < MAX_ICONS) {
        const svg = iconSvg(node);
        icon = { key: `i${String(icons.size + 1).padStart(2, "0")}`, nodeId: node.id, ...(svg ? { svg } : {}) };
        icons.set(name, icon);
      }
      lines.push(`${indent}${place(area)} icon ${icon?.key ?? ""} (${(node.name ?? "icon").slice(0, 40)})`);
      return;
    }

    const looks: string[] = [];
    const background = fillText(node.fills);
    if (background) looks.push(`fill ${background}`);
    const border = fillText(node.strokes);
    if (border) looks.push(`border ${Math.round((node.strokeWeight ?? 1) * 10) / 10} ${border}`);
    if (node.cornerRadius) looks.push(`radius ${round(node.cornerRadius)}`);
    for (const effect of node.effects ?? []) {
      if (effect.visible === false || effect.type !== "DROP_SHADOW") continue;
      looks.push(`shadow ${round(effect.offset?.x ?? 0)} ${round(effect.offset?.y ?? 0)} ${round(effect.radius ?? 0)} ${hex(effect.color ?? {})}`);
    }
    const children = (node.children ?? []).filter(shown);
    if (node.layoutMode && node.layoutMode !== "NONE" && children.length > 1)
      looks.push(`${node.layoutMode === "VERTICAL" ? "column" : "row"} gap ${round(node.itemSpacing ?? 0)}`);
    let inner = depth;
    // A plain wrapper adds nothing; its children are listed at its own level.
    if (depth === 0 || looks.length) {
      lines.push(`${indent}${place(area)} box ${looks.join(", ")}`.trimEnd());
      inner = depth + 1;
    }
    const background_ = imageFill(node);
    if (background_) addPicture(node, area, inner, "background picture", node);
    const nextClip = node.clipsContent && own ? area : clip;
    // Top to bottom, then left to right; layers at the same place keep their draw order.
    for (const child of [...children].sort((a, b) => {
      const first = a.absoluteBoundingBox ?? {};
      const second = b.absoluteBoundingBox ?? {};
      return (first.y ?? 0) - (second.y ?? 0) || (first.x ?? 0) - (second.x ?? 0);
    }))
      visit(child, nextClip, inner);
  };

  const everywhere = { x: -1e7, y: -1e7, w: 2e7, h: 2e7 };
  // The space between sections is easy to lose from positions alone, so it is stated.
  let bottom = origin.y;
  for (const child of [...(frame.children ?? [])].sort((a, b) => (a.absoluteBoundingBox?.y ?? 0) - (b.absoluteBoundingBox?.y ?? 0))) {
    const rect = shown(child) ? rectOf(child.absoluteBoundingBox) : null;
    if (rect) {
      if (rect.y - bottom >= 24) lines.push(`(${round(rect.y - bottom)}px of space above the next section)`);
      bottom = Math.max(bottom, rect.y + rect.h);
    }
    visit(child, rectOf(frame.absoluteBoundingBox) ?? everywhere, 0);
  }

  // A photo completely covered by a later one is never seen: leave it out.
  const covered = new Set(
    pictures.filter((below, index) => pictures.slice(index + 1).some((above) => contains(above.rect, below.rect))).map((p) => p.key),
  );
  for (const picture of pictures) if (covered.has(picture.key)) lines[picture.line] = null;

  const header = `Frame "${(frame.name ?? "Frame").slice(0, 80)}" ${round(origin.w)}x${round(origin.h)}, background ${fillText(frame.fills) || "#FFFFFF"}. Positions are [x,y widthxheight] in design pixels.`;
  let text = [header, ...lines.filter((line): line is string => line !== null)].join("\n");
  if (text.length > MAX_LAYOUT_CHARS) text = `${text.slice(0, MAX_LAYOUT_CHARS)}\n(The rest of the design was cut off; follow the rendered image for it.)`;
  return {
    text,
    pictures: pictures.filter((p) => !covered.has(p.key)).map(({ key, imageRef }) => ({ key, imageRef })),
    icons: [...icons.values()],
    brandName,
  };
}
