import type { DraftType } from "./filingTypes.ts";
export type { DraftType };
export type MemberRole = "signing_advocate" | "junior";

export interface Member {
  id: string;
  name: string;
  email: string;
  role: MemberRole;
  status: "active" | "invited";
  password_hash: string | null;
  salt: string | null;
  invite_token_hash: string | null;
  invite_expires_at: string | null;
  invited_by: string | null;
  created_at: string;
}

export interface SafeMember {
  id: string;
  name: string;
  email: string;
  role: MemberRole;
  status: "active" | "invited";
  invited_by: string | null;
  created_at: string;
}

export interface Chamber {
  name: string;
  seat_limit: number;
  open_matter_cap: number;
  created_at: string;
}

export interface Chunk {
  chunk_id: string;
  page: number;
  paragraph: number;
  text: string;
  source: "text_layer" | "ocr" | string;
}

export interface Fact {
  value: string;
  chunk_id: string;
  quote: string;
  source_method?: "gemini" | "parser";
}

export interface CaseDocument {
  doc_id: string;
  filename: string;
  file_hash: string;
  uploaded_at: string;
  uploaded_by: string;
  page_count: number;
  ocr_pages: number[];
  document_type: string;
  chunks: Chunk[];
  facts: Record<string, Fact>;
  unverified_facts: string[];
  extraction_method: "gemini" | "parser";
}

export interface Citation {
  chunk_id: string;
  quote: string;
}

export interface Sentence {
  text: string;
  type: string;
  citations: Citation[];
  status?: string;
  issues?: string[];
  original_text?: string;
}

export interface DraftSection {
  id: string;
  heading: string;
  sentences: Sentence[];
}

export interface RemovedRecord {
  original_text: string;
  type: string;
  reason: string;
  issues: string[];
  section?: string;
}

export interface WorksheetSentence {
  id: string;
  section_id: string;
  section_heading: string;
  text: string;
  original_text?: string;
  type: "fact" | "template" | "missing";
  citations: Citation[];
  validator_status: string;
  issues: string[];
  review_state: "pending" | "accepted" | "edited";
  edited_by: string | null;
  edited_at: string | null;
  approved: boolean;
  approved_by: string | null;
  approved_at: string | null;
}

export interface ValidationStats {
  sentences: number;
  fact_claims: number;
  verified: number;
  repaired: number;
  replaced: number;
  removed: number;
  template: number;
  missing: number;
  citations_total: number;
  citations_verified: number;
  citations_corrected: number;
  citations_invalid: number;
  unsupported_tokens: string[];
  groundedness_before_pct: number;
  groundedness_after_pct: number;
  fabrications_left: number;
}

export interface ContradictionSide {
  doc_id: string;
  filename?: string;
  chunk_id: string;
  quote: string;
  value?: string;
}

export interface ContradictionItem {
  id: string;
  scope: "cross-document" | "within-document";
  topic: string;
  explanation: string;
  severity: "high" | "medium" | "low";
  detected_by: string;
  sides: ContradictionSide[];
}

export interface ContradictionReport {
  checked_by: string[];
  gemini_error: string | null;
  dropped_unverified: number;
  items: ContradictionItem[];
  analyzed_at: string;
  doc_ids: string[];
}

export interface MissingFieldSource {
  doc_id: string;
  key: string;
  value: string;
  chunk_id: string;
  quote: string;
}

export interface MissingFieldEntry {
  id: string;
  label: string;
  importance: "required" | "recommended";
  status: "found" | "blank" | "missing";
  confidence: "high" | "medium" | "low" | "none";
  reason: string;
  sources: MissingFieldSource[];
  possible_mentions?: Array<{ chunk_id: string; text: string }>;
}

export interface Readiness {
  required_total: number;
  required_found: number;
  percent: number;
  ready_for_draft: boolean;
  status: string;
}

export interface ReadinessReport {
  draft_type: DraftType;
  label: string;
  readiness: Readiness;
  fields: MissingFieldEntry[];
  questions: string[];
  unverified_extractions: Array<{ doc_id: string; keys: string[] }>;
  contradictions: ContradictionReport;
  analyzed_at: string;
  doc_ids: string[];
}

export interface EventStep {
  id: string;
  order: number;
  label: string;
  time: string | null;
  person: string | null;
  action: string;
  place: string | null;
  doc_id: string | null;
  chunk_id: string | null;
  quote: string | null;
  status: "quoted" | "unknown";
  conflict_note?: string | null;
}

export interface EventChain {
  id: string;
  title: string;
  basis: string;
  has_conflict: boolean;
  quoted_steps: number;
  total_steps: number;
  quoted_pct: number;
  steps: EventStep[];
}

export interface EventChainsReport {
  generated_at: string;
  doc_ids: string[];
  note: string;
  chains: EventChain[];
}

export interface BailWorksheet {
  draft_type: DraftType;
  label: string;
  title: string;
  generated_at: string;
  generated_by: string;
  doc_ids: string[];
  source: "gemini" | "backup_template";
  instructions: string;
  retrieval_mode: string;
  notes: string[];
  sections: Array<{ id: string; heading: string }>;
  sentences: WorksheetSentence[];
  removed: RemovedRecord[];
  validation: ValidationStats;
  approval: {
    status: "draft" | "awaiting_approval" | "approved";
    submitted_by: string | null;
    submitted_at: string | null;
    approved_by: string | null;
    approved_by_name: string | null;
    approved_at: string | null;
    approval_note: string | null;
  };
}

export interface BailFactorItem {
  id: string;
  label: string;
  status: "favorable" | "attention" | "missing";
  summary: string;
  citations: Citation[];
}

export interface BailFactorReport {
  checked_at: string;
  doc_ids: string[];
  disclaimer: string;
  counts: {
    favorable: number;
    attention: number;
    missing: number;
  };
  factors: BailFactorItem[];
  law_references: LawCitation[];
}

export interface LawCitation {
  law_id: string;
  title: string;
  section: string;
  source_url: string;
  excerpt: string;
}

export interface QaTurn {
  id: string;
  question: string;
  sentences: Sentence[];
  law_citations: LawCitation[];
  validation: ValidationStats;
  source: string;
  notes: string[];
  asked_by: string;
  asked_at: string;
}

export interface LawText {
  id: string;
  title: string;
  section: string;
  source_url: string;
  excerpt: string;
  imported_by: string;
  imported_at: string;
  origin?: "builtin" | "chamber";
}

export interface AuditEntry {
  id: string;
  at: string;
  actor_id: string;
  actor_name: string;
  actor_role: string;
  action: string;
  detail: string;
}

export interface Matter {
  id: string;
  title: string;
  case_number: string;
  court: string;
  police_station: string;
  sections: string;
  filing_type?: DraftType;
  status: "intake" | "readiness_checked" | "drafting" | "awaiting_approval" | "approved" | "archived";
  owner_id: string;
  assigned_to_ids: string[];
  doc_counter: number;
  created_at: string;
  updated_at: string;
  documents: CaseDocument[];
  readiness: ReadinessReport | null;
  events: EventChainsReport | null;
  bail_factors?: BailFactorReport | null;
  worksheet: BailWorksheet | null;
  questions: QaTurn[];
  audit_log: AuditEntry[];
  embeddings?: {
    model: string;
    dims: number;
    vectors: Record<string, number[]>;
  };
}

export interface LawLensStore {
  chamber: Chamber | null;
  members: Member[];
  matters: Matter[];
  law_texts: LawText[];
  chamber_audit_log: AuditEntry[];
}
