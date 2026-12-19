# Law Lens

**Law Lens** is a citation-grounded case-reading desk for small criminal litigation chambers (1–15 advocates). The advocate still files; Law Lens does the reading, conflict check, factor checklist, and cited first draft.

## Core Features

1. **Matter Vault** — Each client file is isolated inside its own matter with strict role-based access (signing advocates see all matters; juniors see only assigned matters) and a chronological audit log.
2. **Cited Fact Record** — PDF uploads (including scanned documents when Gemini OCR is configured) are chunked into passages. Extracted facts are kept only when their verbatim quote appears inside that passage. Clicking any fact opens the slide-over source inspector with the exact quote highlighted and an authenticated PDF viewer.
3. **Multi-Filing Readiness Gate** — Check required and recommended fields plus cross-document contradictions before drafting any of five filing types: **Bail Application**, **Anticipatory Bail**, **Legal Notice**, **Affidavit**, and **Criminal Appeal**.
4. **File-Grounded Bail Factor Check** — Reviews custody/arrest consistency, prior bail history, antecedents, recovery notes, core identifiers, and matching statute references strictly from the active matter's papers (with an explicit disclaimer that it never predicts court outcomes).
5. **Event Possibilities** — Case papers are sequenced into chains of time, person, action, place, and source quote. Conflicting documents preserve **separate parallel chains**, unknown steps remain `unknown`, and the score explicitly reflects *how much of the chain is quoted*.
6. **Filing Worksheet & Export** — Server-locked until the Readiness Gate runs (`HTTP 409`). Sentences are labeled `Fact`, `Standard wording`, or `Missing`, and advocates can accept or edit each line. Exporting **DOCX** or **PDF** (with `[n]` citations, source list, and signing advocate approval stamp) is server-locked until approved by a signing advocate.
7. **Matter Question Box & Statute Library** — Pre-loaded with 18 reference summaries (**Constitution**, **CrPC**, **BNSS**, **IPC**, and **BNS**) linking to official public India Code pages, plus chamber-imported statutory excerpts. Searchable by act, section, or keyword, with one-click default loading for signing advocates.
8. **Chamber Controls** — Invite juniors by email with one-time invite tokens (seat-capped), assign matters, enforce open-matter caps, and record every action in the chamber audit trail.

## Tech Stack

- **Runtime**: Node.js 22+, TypeScript, Express 5
- **Document Processing & Exports**: `unpdf`, `docx`, `pdfkit`
- **Optional AI (server-side only)**: `@google/genai` (Interactions API via `GEMINI_API_KEY`)
- **Frontend**: Vanilla JavaScript, HTML5, CSS (no build step required)

## Configuration

Copy `.env.example` to `.env` if you want to enable optional Gemini OCR, extraction, contradiction checking, drafting, and Q&A:

```
GEMINI_API_KEY=
GEMINI_MODEL=
GEMINI_FALLBACK_MODEL=
GEMINI_EMBED_MODEL=
SESSION_SECRET=
```

Without `GEMINI_API_KEY`, Law Lens runs deterministically using its built-in PDF parser, quote-verified fact extractor, rule-based conflict detector, event-chain builder, bail factor checklist, multi-filing worksheet generator, BM25 matter Q&A, and DOCX/PDF exporters.

## Running Locally

```bash
npm install
npm run build   # Type-checks TypeScript
npm run dev     # Starts Law Lens on http://0.0.0.0:3000
```

On first launch, create your chamber and signing advocate account. You can optionally load the included sample matter (**State vs. Ramesh Kumar Yadav — FIR 214/2024**) built from three real PDF files containing an arrest-date conflict (`12.03.2024` vs `13.03.2024`).
