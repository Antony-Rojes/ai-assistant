# Law Lens

**Law Lens** is a case-reading desk for small criminal litigation chambers (1–15 advocates), focused on **bail applications** at launch. The advocate still files; Law Lens does the reading, the conflict check, and the cited first draft.

## Core Features

1. **Matter Vault** — Each client file is isolated inside its own matter with strict access control (signing advocates see all matters; juniors see only assigned matters) and a chronological audit log.
2. **Cited Fact Record** — PDF uploads (including scanned documents when Gemini OCR is configured) are chunked into passages. Extracted facts are kept only when their verbatim quote appears inside that passage. Clicking any fact opens the slide-over source inspector with the exact quote highlighted and an authenticated PDF viewer.
3. **Bail Readiness Gate** — Before any bail worksheet opens, required fields (court, FIR number, sections, accused, custody status, previous bail) and recommended fields are marked `found`, `blank`, or `missing` with passage links. Contradictions (such as conflicting arrest dates) are surfaced side by side with both quotes.
4. **Event Possibilities** — Case papers are sequenced into chains of time, person, action, place, and source quote. Conflicting documents preserve **separate parallel chains**, unknown steps remain `unknown`, and the score explicitly reflects *how much of the chain is quoted*.
5. **Bail Worksheet & Export** — Server-locked until the Readiness Gate has run (`HTTP 409`). Sentences are labeled `Fact`, `Standard wording`, or `Missing`, and advocates can accept or edit each line. Exporting **DOCX** or **PDF** (with `[n]` citations, short source list, and signing advocate approval stamp) is server-locked until approved by a signing advocate.
6. **Matter Question Box & Law Library** — Answers quote only the active matter's files or state that the file does not contain the answer. Statutory references appear only from texts imported by the chamber, with section numbers and validated `http:`/`https:` source links.
7. **Chamber Controls** — Invite juniors by email with one-time invite tokens (seat-capped), assign matters, enforce open-matter caps, and record every action in the chamber audit trail.

## Tech Stack

- **Runtime**: Node.js 22+, TypeScript, Express 5
- **Document Processing & Exports**: `unpdf`, `docx`, `pdfkit`
- **Optional AI (server-side only)**: `@google/genai` (Interactions API via `GEMINI_API_KEY`)
- **Frontend**: Vanilla ES modules/scripts, HTML5, CSS (no build step required)

## Configuration

Copy `.env.example` to `.env` if you want to enable optional Gemini OCR, extraction, contradiction checking, drafting, and Q&A:

```
GEMINI_API_KEY=
GEMINI_MODEL=
GEMINI_FALLBACK_MODEL=
GEMINI_EMBED_MODEL=
SESSION_SECRET=
```

Without `GEMINI_API_KEY`, Law Lens runs deterministically using its built-in PDF parser, quote-verified fact extractor, rule-based conflict detector, event-chain builder, verified-fact bail worksheet generator, BM25 matter Q&A, and DOCX/PDF exporters.

## Running Locally

```bash
npm install
npm run build   # Type-checks TypeScript
npm run dev     # Starts Law Lens on http://0.0.0.0:3000
```

On first launch, create your chamber and signing advocate account. You can optionally load the included sample matter (**State vs. Ramesh Kumar Yadav — FIR 214/2024**) built from three real PDF files containing an arrest-date conflict (`12.03.2024` vs `13.03.2024`).
