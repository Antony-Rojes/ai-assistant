export type DraftType =
  | "bail_application"
  | "anticipatory_bail"
  | "legal_notice"
  | "affidavit"
  | "appeal";

export interface FieldSpec {
  id: string;
  label: string;
  pattern: RegExp;
  importance: "required" | "recommended";
  hints: string[];
}

export interface FilingTypeSpec {
  id: DraftType;
  label: string;
  shortLabel: string;
  description: string;
  fields: FieldSpec[];
  sections: Array<[string, string]>;
  templates: Record<string, string[]>;
}

export const FILING_TYPES: Record<DraftType, FilingTypeSpec> = {
  bail_application: {
    id: "bail_application",
    label: "Bail Application",
    shortLabel: "Bail",
    description: "Regular bail application filed after arrest or custody.",
    fields: [
      { id: "court", label: "Court", pattern: /^court/, importance: "required", hints: ["court", "magistrate", "judge"] },
      { id: "fir_number", label: "FIR / Case number", pattern: /^(case|fir|crime)_?(no|num)/, importance: "required", hints: ["fir no", "f.i.r", "case no"] },
      { id: "sections_of_law", label: "Sections of law", pattern: /section/, importance: "required", hints: ["u/s", "section", "sections"] },
      { id: "accused_names", label: "Accused", pattern: /^accused(_\d+)?_name$/, importance: "required", hints: ["accused"] },
      { id: "custody_status", label: "Custody / arrest status", pattern: /arrest|custody|surrender|remand/, importance: "required", hints: ["arrest", "arrested", "custody", "remand", "surrender"] },
      { id: "previous_bail", label: "Previous bail", pattern: /(previous|prior|earlier)_bail|bail_order/, importance: "required", hints: ["previous bail", "earlier bail", "rejected"] },
      { id: "police_station", label: "Police station", pattern: /police_station/, importance: "recommended", hints: ["p.s.", "police station"] },
      { id: "district", label: "District", pattern: /^district/, importance: "recommended", hints: ["district"] },
      { id: "complainant", label: "Complainant", pattern: /complainant|informant/, importance: "recommended", hints: ["complainant", "informant"] },
      { id: "accused_addresses", label: "Accused address", pattern: /^accused(_\d+)?_address/, importance: "recommended", hints: ["resident", "residing", "address"] },
      { id: "date_of_incident", label: "Date of incident", pattern: /(incident|occurrence|offence)_date|date_of_(incident|occurrence|offence)/, importance: "recommended", hints: ["incident", "occurrence"] },
      { id: "date_of_fir", label: "Date of FIR", pattern: /fir_date|date_of_fir/, importance: "recommended", hints: ["date of fir", "lodged", "registered"] },
      { id: "advocate", label: "Advocate for accused", pattern: /advocate|counsel/, importance: "recommended", hints: ["advocate", "counsel"] },
    ],
    sections: [
      ["header", "Court and case details"],
      ["parties", "Parties"],
      ["facts", "Facts from the file"],
      ["grounds", "Grounds for bail"],
      ["prayer", "Prayer"],
      ["verification", "Verification"],
    ],
    templates: {
      prayer: [
        "It is therefore most respectfully prayed that the Ld. Court may be pleased to grant bail to the accused person(s) on such terms and conditions as the Ld. Court may deem fit and proper.",
        "The accused person(s) undertake to abide by every condition that may be imposed by the Ld. Court.",
      ],
      verification: [
        "The contents of this application are true to the best of the knowledge and belief of the applicant(s), and nothing material has been concealed.",
      ],
    },
  },

  anticipatory_bail: {
    id: "anticipatory_bail",
    label: "Anticipatory Bail",
    shortLabel: "Ant. Bail",
    description: "Pre-arrest bail application when arrest is apprehended.",
    fields: [
      { id: "court", label: "Sessions / High Court", pattern: /^court/, importance: "required", hints: ["sessions", "high court", "court"] },
      { id: "fir_number", label: "FIR / Case number", pattern: /^(case|fir|crime)_?(no|num)/, importance: "required", hints: ["fir no", "f.i.r", "case no"] },
      { id: "sections_of_law", label: "Sections of law", pattern: /section/, importance: "required", hints: ["u/s", "section", "sections"] },
      { id: "accused_names", label: "Applicant / Accused", pattern: /^(accused|applicant|petitioner)(_\d+)?_name$/, importance: "required", hints: ["accused", "applicant", "petitioner"] },
      { id: "apprehension", label: "Apprehension of arrest / notice", pattern: /arrest|notice|41a|apprehension|custody/, importance: "required", hints: ["arrest", "41a", "notice", "apprehend"] },
      { id: "previous_bail", label: "Prior anticipatory bail", pattern: /(previous|prior|earlier)_bail|bail_order/, importance: "required", hints: ["previous bail", "earlier bail", "rejected"] },
      { id: "police_station", label: "Police station", pattern: /police_station/, importance: "recommended", hints: ["p.s.", "police station"] },
      { id: "complainant", label: "Complainant", pattern: /complainant|informant/, importance: "recommended", hints: ["complainant", "informant"] },
      { id: "accused_addresses", label: "Applicant address", pattern: /^accused(_\d+)?_address/, importance: "recommended", hints: ["resident", "residing", "address"] },
      { id: "date_of_fir", label: "Date of FIR", pattern: /fir_date|date_of_fir/, importance: "recommended", hints: ["date of fir", "lodged", "registered"] },
      { id: "advocate", label: "Advocate for applicant", pattern: /advocate|counsel/, importance: "recommended", hints: ["advocate", "counsel"] },
    ],
    sections: [
      ["header", "Court and case details"],
      ["parties", "Applicant and respondent"],
      ["facts", "Facts from the file"],
      ["grounds", "Grounds for pre-arrest protection"],
      ["prayer", "Prayer"],
      ["verification", "Verification"],
    ],
    templates: {
      grounds: [
        "The applicant undertakes to join and cooperate with the investigation as and when called by the investigating officer.",
        "The applicant undertakes not to tamper with evidence, influence witnesses, or leave the jurisdiction without permission of the Ld. Court.",
      ],
      prayer: [
        "It is therefore most respectfully prayed that the Ld. Court may be pleased to direct that in the event of arrest, the applicant be released on bail on such terms and conditions as the Ld. Court may deem fit and proper.",
      ],
      verification: [
        "The contents of this anticipatory bail application are true to the best of the knowledge and belief of the applicant, and nothing material has been concealed.",
      ],
    },
  },

  legal_notice: {
    id: "legal_notice",
    label: "Legal Notice",
    shortLabel: "Notice",
    description: "Formal demand or representation notice backed by cited facts.",
    fields: [
      { id: "sender", label: "Sender / Client", pattern: /^(accused|applicant|petitioner|complainant|sender)(_\d+)?_name$/, importance: "required", hints: ["sender", "client", "applicant", "on behalf of"] },
      { id: "recipient", label: "Recipient / Opposite party", pattern: /^(complainant|informant|respondent|police_station|recipient)/, importance: "required", hints: ["to,", "noticee", "police station", "respondent"] },
      { id: "case_ref", label: "FIR / Reference number", pattern: /^(case|fir|crime)_?(no|num)/, importance: "required", hints: ["fir no", "ref", "case no"] },
      { id: "date_of_incident", label: "Relevant date", pattern: /(incident|occurrence|fir|arrest|order)_date|date_of_/, importance: "required", hints: ["dated", "date"] },
      { id: "advocate", label: "Issuing advocate", pattern: /advocate|counsel/, importance: "required", hints: ["advocate", "counsel"] },
      { id: "sections_of_law", label: "Applicable provisions", pattern: /section/, importance: "recommended", hints: ["section", "u/s"] },
      { id: "accused_addresses", label: "Address on record", pattern: /address/, importance: "recommended", hints: ["address", "residing", "resident"] },
      { id: "district", label: "District", pattern: /^district/, importance: "recommended", hints: ["district"] },
    ],
    sections: [
      ["header", "Notice reference and date"],
      ["parties", "Sender and recipient"],
      ["facts", "Statement of cited facts"],
      ["grounds", "Legal basis and demand"],
      ["prayer", "Compliance timeline"],
      ["verification", "Advocate sign-off"],
    ],
    templates: {
      prayer: [
        "You are hereby called upon to comply with the demand stated above and preserve all relevant records within the period specified by counsel, failing which appropriate legal remedies shall be pursued in accordance with law.",
      ],
      verification: [
        "Issued under instructions of our client. Copy retained in chamber records.",
      ],
    },
  },

  affidavit: {
    id: "affidavit",
    label: "Affidavit",
    shortLabel: "Affidavit",
    description: "Sworn factual affidavit strictly tied to verified file quotes.",
    fields: [
      { id: "court", label: "Court / Forum", pattern: /^court/, importance: "required", hints: ["court", "before", "magistrate"] },
      { id: "deponent", label: "Deponent name", pattern: /^(accused|applicant|petitioner|deponent)(_\d+)?_name$/, importance: "required", hints: ["deponent", "accused", "applicant"] },
      { id: "case_ref", label: "Case / FIR number", pattern: /^(case|fir|crime)_?(no|num)/, importance: "required", hints: ["case no", "fir no"] },
      { id: "accused_addresses", label: "Deponent address", pattern: /address/, importance: "required", hints: ["address", "resident", "residing"] },
      { id: "sections_of_law", label: "Sections of law", pattern: /section/, importance: "recommended", hints: ["section", "u/s"] },
      { id: "district", label: "District", pattern: /^district/, importance: "recommended", hints: ["district"] },
      { id: "custody_status", label: "Custody / arrest details", pattern: /arrest|custody|remand/, importance: "recommended", hints: ["arrest", "custody", "remand"] },
    ],
    sections: [
      ["header", "Court and case title"],
      ["parties", "Deponent particulars"],
      ["facts", "Solemnly affirmed statements"],
      ["grounds", "Additional declarations"],
      ["prayer", "Sworn declaration"],
      ["verification", "Verification clause"],
    ],
    templates: {
      prayer: [
        "I, the deponent above named, do hereby solemnly affirm and declare that the statements made in this affidavit are true based on the records cited herein.",
      ],
      verification: [
        "Verified at the place and date written below that the contents of this affidavit are true and correct to the best of my knowledge and belief and nothing material has been concealed therefrom.",
      ],
    },
  },

  appeal: {
    id: "appeal",
    label: "Criminal Appeal",
    shortLabel: "Appeal",
    description: "Appeal memorandum against an order or conviction on record.",
    fields: [
      { id: "court", label: "Appellate court", pattern: /^court/, importance: "required", hints: ["court", "high court", "sessions"] },
      { id: "fir_number", label: "Case / FIR number", pattern: /^(case|fir|crime)_?(no|num)/, importance: "required", hints: ["case no", "fir no", "sessions trial"] },
      { id: "order_date", label: "Impugned order / judgment date", pattern: /order_date|judgment_date|date_of_order/, importance: "required", hints: ["order dated", "judgment", "impugned"] },
      { id: "sections_of_law", label: "Sections of law", pattern: /section/, importance: "required", hints: ["u/s", "section", "sections"] },
      { id: "appellant", label: "Appellant / Accused", pattern: /^(accused|appellant|petitioner)(_\d+)?_name$/, importance: "required", hints: ["appellant", "accused"] },
      { id: "police_station", label: "Police station", pattern: /police_station/, importance: "recommended", hints: ["police station", "p.s."] },
      { id: "custody_status", label: "Custody / sentence status", pattern: /arrest|custody|remand|sentence/, importance: "recommended", hints: ["custody", "remand", "sentence"] },
      { id: "advocate", label: "Advocate for appellant", pattern: /advocate|counsel/, importance: "recommended", hints: ["advocate", "counsel"] },
    ],
    sections: [
      ["header", "Appellate court and case reference"],
      ["parties", "Appellant and respondent"],
      ["facts", "Record facts and impugned order"],
      ["grounds", "Grounds of appeal"],
      ["prayer", "Relief sought"],
      ["verification", "Verification"],
    ],
    templates: {
      prayer: [
        "It is therefore most respectfully prayed that the Hon'ble Court may be pleased to call for the records, allow the present appeal, and pass such other order as the Court deems fit in the interest of justice.",
      ],
      verification: [
        "The contents of this memorandum of appeal are true to the best of the knowledge and belief of the appellant based on the records attached.",
      ],
    },
  },
};

export const FILING_TYPE_LIST: Array<{
  id: DraftType;
  label: string;
  shortLabel: string;
  description: string;
}> = Object.values(FILING_TYPES).map(({ id, label, shortLabel, description }) => ({
  id,
  label,
  shortLabel,
  description,
}));

export function resolveFilingType(raw: unknown): FilingTypeSpec {
  const key = String(raw || "bail_application").trim().toLowerCase() as DraftType;
  return FILING_TYPES[key] || FILING_TYPES.bail_application;
}
