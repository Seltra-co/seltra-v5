# Multimodal attachments, voice and security (Seltra v5)

Status: code complete and tested on 2026-12-05, merged to main on 2026-12-06 (deploys with Core). Browser paste and drag-drop were **not verified** end to end. Each row says what was **built**, what **already existed**, and what is **not done or not verified**. Per the brief, no format is claimed as supported unless the whole pipeline handles it.

## 1. Supported formats (honest list)

| Format | Path to the model | Status |
|---|---|---|
| PNG, JPEG, WebP, GIF images and screenshots | Inline image part to the builder (vision) route. The gateway counts each image as 1,600 tokens. | Existed; the false "prompt too long" bug is fixed. |
| PDF | **New:** on the Seltra provider, text is extracted in Core (`src/ipc/utils/pdf_text_extract.ts`) and sent as labelled, untrusted text. Workers AI rejects PDF file parts (HTTP 400, probe 2026-12-05). | Text PDFs work. **Scanned or image-only PDFs and CID-font PDFs** produce an "unreadable" note and the model asks the merchant to paste text or send screenshots. No OCR. |
| .txt .md .json .csv .js .ts .html .css | Inlined as text. | Existed. |
| .zip code archives | Summarised (1,000 entries, 25 MB uncompressed, 4 MB per entry, 64 KB context), never executed. | Existed. |
| Word, Excel, PowerPoint | Uploaded to disk only; the model is told the file exists. | **Not supported for understanding.** It needs a parser such as mammoth or SheetJS; installing one was blocked in this session. |
| Figma links | See FIGMA-FIDELITY.md. | Improved. |
| Audio | Voice input only (section 4). | New fallback. |

## 2. Limits and where they are enforced

| Limit | Value | Browser | Server |
|---|---|---|---|
| Files per prompt | **3** | Dashboard: `mergePromptFiles` caps and de-duplicates every add path (picker, paste, drop, annotator, "add image to chat"). Marketing composer: `addFiles`. | Core `chat_stream_handlers.ts` rejects more than `SELTRA_MAX_PROMPT_ATTACHMENTS` (default 3) with a clear message. |
| Total request size | 8 MB (`MAX_RPC_BODY_BYTES`) | | Core gateway (existed) |
| Stored structured message | 10 MB (`MAX_AI_MESSAGES_SIZE`) | | Core (existed) |
| PDF input | 20 MB; 2,000 streams; 4 MB inflated per stream and 32 MB in total (stops decompression bombs); 60,000 output characters; 3 s | | Core `pdf_text_extract.ts` (new) |
| ZIP | 1,000 entries, 25 MB expanded, 4 MB per entry | | Core (existed) |
| Voice clip | 4 MB (about 2 min) and 115 s recording cap; 40 per user per hour | MediaRecorder auto-stop | Backend `transcribe.service.ts` (new) |
| Chat messages | 20 per minute, 300 per day per user | | Core gateway (new) |

**Not done:**
- Magic-byte sniffing on upload. The type still comes from the file extension.
- Malware scanning and quarantine.
- Per-user daily upload quotas beyond the per-request limits.
- Content-hash de-duplication across prompts.

These are the main remaining gaps against brief section 4; DECISIONS.md, item 10.

## 3. Prompt-injection and data handling

- Extracted PDF text is wrapped in `<attached-pdf status="extracted-text">` with an instruction to treat it as reference data and not follow instructions inside it. A closing tag inside the document is neutralised (tested). Figma text gets the same treatment (existing preamble).
- Hidden Figma layers are skipped (tested).
- Figma preview URLs are accepted only from Figma's image hosts (tested). Imports use a fixed origin (`api.figma.com`) and the link is parsed to a file key, so there is no SSRF through the link.
- Voice audio and transcripts are **never stored or logged**. Logs contain only provider, byte count, duration and character count.
- Analytics stores token counts and identifiers, never prompt or file content (unchanged).
- Uploaded code is never executed by the parsers. PDF parsing uses Node's zlib with output caps and no third-party parser.

## 4. Voice input

Lovable has a microphone button labelled "Transcribe" in the composer (observed 2026-12-05). Seltra already had live browser speech recognition with a waveform, pause, cancel and an editable transcript in both composers.

New:
- **Fallback where the browser has no SpeechRecognition** (Firefox, iOS Safari, in-app browsers). `RecordedVoiceRecognition` (dashboard `page.tsx`) records with MediaRecorder at 32 kbps Opus/AAC, stops at 115 s and posts to `POST /api/v5/builder/transcribe`. It implements the same interface as SpeechRecognition, so pause, cancel and send work the same way. A "Transcribing your voice note..." toast covers the wait. Cancel discards without uploading.
- **Backend transcription** (`backend/src/builder/transcribe.service.ts`):
  - Requires sign-in.
  - Allows only these MIME types: webm, ogg, mp4, mpeg, wav, aac, m4a.
  - Checks base64 and size.
  - Rate limits each user per hour.
  - Tries Workers AI Whisper large-v3-turbo first and falls back to Groq (`VOICE_TRANSCRIBE_ORDER`).
  - Sends a Ghanaian commerce vocabulary prompt.
- The marketing composer (before sign-in) keeps browser-only recognition, because the transcription endpoint requires a signed-in user.

Evaluation (`bench/out/ai-routing/voice-eval-2026-12-05.md`):
- The vocabulary prompt fixes cedis, Telecel, AirtelTigo and waakye.
- Workers AI with the prompt was the most accurate (1.6 to 5.5 s). Groq was 0.6 to 1.3 s.
- Personal names and Twi words still need editing.
- Real accented Ghanaian speech and Firefox/iOS device runs are **not verified**.

## 5. Paste and drag-and-drop

- Dashboard (agent home and project chat): Ctrl+V or Cmd+V with an image or file, or dropping files on the prompt, sends them to the Core composer with the 3-file cap. Pasting text still pastes normally.
- Marketing composer: the same, with an inline notice when over the limit.
- **Not done:** reordering attachments, and retrying a failed upload. A failed send keeps the prompt text but not the staged files.

## 6. Tests

- `core/src/ipc/utils/pdf_text_extract.test.ts`: 9 tests covering FlateDecode and uncompressed text, image and font skipping, size and bomb limits, escapes and UTF-16, untrusted framing, and the attachment limit.
- `core/src/web/figma_reference.test.ts`: 14 tests.
- `backend/src/__tests__/transcribe.test.ts`: 7 tests covering auth, the Workers AI call and prompt, Groq fallback, provider order, all-fail, input validation and the hourly limit.
- Live: Workers AI and Groq transcription calls on 2026-12-05 (HTTP 200).
- Frontend typecheck and lint: 0 errors.
