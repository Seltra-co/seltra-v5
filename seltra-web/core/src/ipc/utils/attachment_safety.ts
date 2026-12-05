/**
 * Upload safety for prompt attachments.
 *
 * 1. Content sniffing: the real type is read from the file's first bytes ("magic bytes") and must match
 *    its extension. A renamed executable ("photo.png" that starts with MZ) is refused.
 * 2. Malware screening (always on, in process): executables, the EICAR test file, Office macros
 *    (vbaProject.bin), legacy binary Office files, PDFs with JavaScript / Launch / embedded files, SVGs
 *    with scripts or event handlers, and archives that hide executables are refused.
 * 3. Optional antivirus: when CLAMAV_HOST is set, each file is also streamed to clamd (INSTREAM) and an
 *    infected verdict refuses it. A scanner outage fails closed only if CLAMAV_REQUIRED=1.
 *
 * Nothing here executes or renders the file. Messages are safe to show the merchant; they never
 * include file content.
 */
import net from "node:net";
import path from "node:path";
import type { Entry } from "yauzl";
import { isSymlink, normalizeEntryName, openZip } from "./zip_attachment_summary";

export type SniffedKind =
  | "png"
  | "jpeg"
  | "gif"
  | "webp"
  | "bmp"
  | "ico"
  | "heic"
  | "avif"
  | "pdf"
  | "zip"
  | "ole2"
  | "gzip"
  | "rar"
  | "7z"
  | "executable"
  | "audio"
  | "video"
  | "text"
  | "binary";

export type SafetyVerdict =
  | { ok: true; kind: SniffedKind }
  | { ok: false; kind: SniffedKind; code: string; message: string };

const startsWith = (buffer: Buffer, bytes: number[], offset = 0) =>
  buffer.length >= offset + bytes.length && bytes.every((byte, index) => buffer[offset + index] === byte);
const ascii = (buffer: Buffer, start: number, end: number) => buffer.subarray(start, end).toString("latin1");

function looksLikeText(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, 8_192);
  if (sample.length === 0) return true;
  let control = 0;
  for (const byte of sample) {
    if (byte === 0) return false;
    if (byte < 0x09 || (byte > 0x0d && byte < 0x20)) control++;
  }
  return control / sample.length < 0.02;
}

/** Reads the real type from the file's first bytes. */
export function sniffFileType(buffer: Buffer): SniffedKind {
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return "jpeg";
  if (ascii(buffer, 0, 6) === "GIF87a" || ascii(buffer, 0, 6) === "GIF89a") return "gif";
  if (ascii(buffer, 0, 4) === "RIFF" && ascii(buffer, 8, 12) === "WEBP") return "webp";
  if (ascii(buffer, 0, 4) === "RIFF" && ascii(buffer, 8, 12) === "WAVE") return "audio";
  if (ascii(buffer, 0, 4) === "RIFF" && ascii(buffer, 8, 12) === "AVI ") return "video";
  if (ascii(buffer, 0, 2) === "BM" && buffer.length > 26) return "bmp";
  if (startsWith(buffer, [0x00, 0x00, 0x01, 0x00])) return "ico";
  if (ascii(buffer, 4, 8) === "ftyp") {
    const brand = ascii(buffer, 8, 12);
    if (/^(heic|heix|hevc|mif1|msf1)$/.test(brand)) return "heic";
    if (/^avi[fs]$/.test(brand)) return "avif";
    if (/^(M4A |M4B |mp42|isom|M4V |qt  |mp41|3gp)/.test(brand)) return brand.startsWith("M4A") ? "audio" : "video";
    return "video";
  }
  if (startsWith(buffer, [0x1a, 0x45, 0xdf, 0xa3])) return "video"; // webm / mkv
  if (ascii(buffer, 0, 4) === "OggS" || ascii(buffer, 0, 3) === "ID3" || startsWith(buffer, [0xff, 0xfb]) || startsWith(buffer, [0xff, 0xf3]) || ascii(buffer, 0, 4) === "fLaC") return "audio";
  if (ascii(buffer, 0, 5) === "%PDF-" || buffer.subarray(0, 1024).includes("%PDF-")) return "pdf";
  if (startsWith(buffer, [0x50, 0x4b, 0x03, 0x04]) || startsWith(buffer, [0x50, 0x4b, 0x05, 0x06])) return "zip";
  if (startsWith(buffer, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return "ole2";
  if (startsWith(buffer, [0x1f, 0x8b])) return "gzip";
  if (ascii(buffer, 0, 4) === "Rar!") return "rar";
  if (startsWith(buffer, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return "7z";
  if (
    ascii(buffer, 0, 2) === "MZ" ||
    startsWith(buffer, [0x7f, 0x45, 0x4c, 0x46]) || // ELF
    startsWith(buffer, [0xcf, 0xfa, 0xed, 0xfe]) || // Mach-O 64
    startsWith(buffer, [0xce, 0xfa, 0xed, 0xfe]) ||
    startsWith(buffer, [0xca, 0xfe, 0xba, 0xbe]) || // Mach-O universal / Java class
    startsWith(buffer, [0x00, 0x61, 0x73, 0x6d]) // WebAssembly
  )
    return "executable";
  return looksLikeText(buffer) ? "text" : "binary";
}

const IMAGE_EXT: Record<string, SniffedKind[]> = {
  ".png": ["png"],
  ".jpg": ["jpeg"],
  ".jpeg": ["jpeg"],
  ".gif": ["gif"],
  ".webp": ["webp"],
  ".bmp": ["bmp"],
  ".ico": ["ico", "png"],
  ".heic": ["heic"],
  ".heif": ["heic"],
  ".avif": ["avif"],
};

const EXPECTED: Record<string, SniffedKind[]> = {
  ...IMAGE_EXT,
  ".pdf": ["pdf"],
  ".zip": ["zip"],
  ".docx": ["zip"],
  ".xlsx": ["zip"],
  ".pptx": ["zip"],
  ".odt": ["zip"],
  ".ods": ["zip"],
  ".odp": ["zip"],
  ".fig": ["zip", "binary"],
  ".mp3": ["audio"],
  ".wav": ["audio"],
  ".m4a": ["audio", "video"],
  ".ogg": ["audio"],
  ".webm": ["video", "audio"],
  ".mp4": ["video", "audio"],
  ".mov": ["video"],
};

const EXECUTABLE_EXT = new Set([
  ".exe", ".dll", ".com", ".scr", ".msi", ".msp", ".bat", ".cmd", ".ps1", ".psm1", ".vbs", ".vbe", ".wsf", ".wsh",
  ".hta", ".cpl", ".jar", ".apk", ".app", ".dmg", ".pkg", ".deb", ".rpm", ".lnk", ".reg", ".iso", ".img", ".so", ".dylib",
  ".appimage", ".xll", ".docm", ".xlsm", ".pptm", ".dotm", ".xltm", ".potm",
]);

const TEXT_EXT = new Set([
  ".txt", ".csv", ".tsv", ".md", ".markdown", ".json", ".html", ".htm", ".css", ".scss", ".js", ".jsx", ".mjs", ".ts",
  ".tsx", ".svg", ".xml", ".yaml", ".yml", ".toml", ".sql", ".py", ".rb", ".php", ".go", ".rs", ".java", ".vue", ".svelte",
]);

const LEGACY_OFFICE_EXT = new Set([".doc", ".xls", ".ppt", ".dot", ".xlt", ".pot", ".msg"]);

/** The EICAR antivirus test string, built at runtime so this file is not itself flagged. */
const EICAR = ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"].join("");

const refuse = (kind: SniffedKind, code: string, message: string): SafetyVerdict => ({ ok: false, kind, code, message });

function pdfThreat(buffer: Buffer): string | undefined {
  const text = buffer.toString("latin1");
  // Names may be hex-escaped (#4A for J); normalise the common escapes before matching.
  const normalised = text.replace(/#([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  if (/\/(JavaScript|JS)\b/.test(normalised)) return "it contains JavaScript";
  if (/\/Launch\b/.test(normalised)) return "it tries to launch a program";
  if (/\/EmbeddedFile\b/.test(normalised)) return "it carries embedded files";
  if (/\/RichMedia\b|\/XFA\b/.test(normalised)) return "it contains active content";
  return undefined;
}

function svgThreat(text: string): string | undefined {
  if (/<script\b/i.test(text)) return "it contains a script";
  if (/\son[a-z]+\s*=/i.test(text)) return "it contains event handlers";
  if (/(href|src)\s*=\s*["']?\s*(javascript|data:text\/html)/i.test(text)) return "it contains a script link";
  if (/<foreignObject\b/i.test(text)) return "it embeds HTML";
  return undefined;
}

/** Lists ZIP entry names (bounded) without extracting anything. */
async function zipEntryNames(buffer: Buffer, limit = 5_000): Promise<string[]> {
  const zip = await openZip(buffer);
  try {
    return await new Promise<string[]>((resolve, reject) => {
      const names: string[] = [];
      zip.once("error", () => reject(new Error("The archive is invalid or unsupported.")));
      zip.once("end", () => resolve(names));
      zip.on("entry", (entry: Entry) => {
        try {
          if (names.length >= limit) throw new Error("The archive contains too many entries.");
          if (isSymlink(entry)) throw new Error("The archive contains a symbolic link.");
          names.push(normalizeEntryName(entry.fileName));
          zip.readEntry();
        } catch (error) {
          reject(error);
        }
      });
      zip.readEntry();
    });
  } finally {
    zip.close();
  }
}

/** Checks one attachment. Returns a merchant-safe refusal or the sniffed kind. */
export async function checkAttachmentSafety(name: string, buffer: Buffer): Promise<SafetyVerdict> {
  const ext = path.extname(name).toLowerCase();
  const kind = sniffFileType(buffer);
  const label = `"${path.basename(name).slice(0, 120)}"`;

  if (kind === "executable" || EXECUTABLE_EXT.has(ext))
    return refuse(kind, "attachment_executable", `${label} was not attached: programs, scripts and macro-enabled files can't be uploaded.`);
  if (buffer.includes(EICAR))
    return refuse(kind, "attachment_malware", `${label} was not attached: it matched a known malware signature.`);
  if (LEGACY_OFFICE_EXT.has(ext) || kind === "ole2")
    return refuse(kind, "attachment_legacy_office", `${label} was not attached: old Office formats (.doc, .xls, .ppt) can hide macros. Save it as .docx, .xlsx or .pptx (or PDF) and attach it again.`);
  if (kind === "rar" || kind === "7z" || kind === "gzip")
    return refuse(kind, "attachment_archive_unsupported", `${label} was not attached: only .zip archives are supported.`);

  const expected = EXPECTED[ext];
  if (expected && !expected.includes(kind))
    return refuse(kind, "attachment_type_mismatch", `${label} was not attached: its contents are not a real ${ext.slice(1).toUpperCase()} file.`);
  // Text formats (CSV, code, Markdown, SVG...) must really be text, not a binary under a text name.
  if (!expected && TEXT_EXT.has(ext) && kind !== "text")
    return refuse(kind, "attachment_type_mismatch", `${label} was not attached: its extension does not match its contents.`);

  if (kind === "pdf") {
    const threat = pdfThreat(buffer);
    if (threat) return refuse(kind, "attachment_active_pdf", `${label} was not attached: ${threat}. Export or print it to a plain PDF and attach it again.`);
  }
  if (ext === ".svg" || (kind === "text" && /^\s*(<\?xml[^>]*>\s*)?<svg\b/i.test(buffer.subarray(0, 2_048).toString("utf8")))) {
    const threat = svgThreat(buffer.toString("utf8"));
    if (threat) return refuse(kind, "attachment_active_svg", `${label} was not attached: ${threat}.`);
  }
  if (kind === "zip") {
    let names: string[];
    try {
      names = await zipEntryNames(buffer);
    } catch (error) {
      return refuse(kind, "attachment_bad_archive", `${label} was not attached: ${(error as Error).message}`);
    }
    if (names.some((entry) => /(^|\/)vba[A-Za-z]*\.bin$/i.test(entry)))
      return refuse(kind, "attachment_macro", `${label} was not attached: it contains macros. Save it without macros (.docx, .xlsx, .pptx) and attach it again.`);
    if (names.some((entry) => EXECUTABLE_EXT.has(path.extname(entry).toLowerCase()) || /(^|\/)(word|xl|ppt)\/embeddings\/.*\.(exe|bin|dll)$/i.test(entry)))
      return refuse(kind, "attachment_executable", `${label} was not attached: it contains a program or script.`);
  }

  const av = await clamavScan(buffer);
  if (av === "infected") return refuse(kind, "attachment_malware", `${label} was not attached: the virus scanner flagged it.`);
  if (av === "unavailable" && process.env.CLAMAV_REQUIRED === "1")
    return refuse(kind, "attachment_scan_unavailable", `${label} could not be scanned right now. Please try again in a minute.`);
  return { ok: true, kind };
}

/**
 * Streams the file to clamd (INSTREAM) when CLAMAV_HOST is set. Returns "clean", "infected",
 * "unavailable" (scanner down or slow) or "skipped" (not configured).
 */
export function clamavScan(buffer: Buffer, env: NodeJS.ProcessEnv = process.env): Promise<"clean" | "infected" | "unavailable" | "skipped"> {
  const host = env.CLAMAV_HOST?.trim();
  if (!host) return Promise.resolve("skipped");
  const port = Number(env.CLAMAV_PORT ?? 3310);
  return new Promise((resolve) => {
    let reply = "";
    let settled = false;
    const done = (value: "clean" | "infected" | "unavailable") => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    const socket = net.connect({ host, port }, () => {
      socket.write("zINSTREAM\0");
      for (let offset = 0; offset < buffer.length; offset += 64 * 1024) {
        const chunk = buffer.subarray(offset, offset + 64 * 1024);
        const size = Buffer.alloc(4);
        size.writeUInt32BE(chunk.length);
        socket.write(size);
        socket.write(chunk);
      }
      socket.write(Buffer.alloc(4));
    });
    socket.setTimeout(Number(env.CLAMAV_TIMEOUT_MS ?? 15_000), () => done("unavailable"));
    socket.on("data", (data) => {
      reply += data.toString("utf8");
      if (reply.includes("\0") || reply.includes("\n")) done(/FOUND/.test(reply) ? "infected" : /OK/.test(reply) ? "clean" : "unavailable");
    });
    socket.on("error", () => done("unavailable"));
    socket.on("end", () => done(/FOUND/.test(reply) ? "infected" : /OK/.test(reply) ? "clean" : "unavailable"));
  });
}
