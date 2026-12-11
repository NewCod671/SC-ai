import test from "node:test";
import assert from "node:assert/strict";
import { applyDeterministicSowPatterns, extractSowFacts, groundSowFacts, validateSowFacts } from "../server/llm/sow-extract.js";

const source = "The project covers ISO/IEC 27001:2022 certification for 12 departments. Kickoff is planned for 2026-12-01.";

function validFacts() {
  return {
    client: { legal_name: null, end_user: null, country: null, address: null },
    service: { type: null, standards: ["ISO/IEC 27001:2022"], certification_type: null, certification_count: null, certification_body: null },
    scope: { departments: [], department_count: 12, headcount_in_scope: null, sites: [], primary_storage: null, third_parties: [], exclusions: [] },
    delivery: { mode: null, comms_language: null, doc_language: null },
    dates: { kickoff: "2026-12-01", audit_window: null, certification_deadline: null },
    maturity: { existing_isms: null, existing_documents: [] },
    commercial: { payment_terms: null, budget_cap: null },
    special_requirements: [],
    evidence: {
      "service.standards": { quote: "ISO/IEC 27001:2022 certification", confidence: 0.98 },
      "scope.department_count": { quote: "12 departments", confidence: 0.95 },
      "dates.kickoff": { quote: "Kickoff is planned for 2026-12-01.", confidence: 0.9 }
    },
    missing: [{ field: "scope.sites", why_it_matters: "Site count affects audit planning.", question: "How many sites are in scope?" }]
  };
}

test("SOW facts schema accepts source-grounded bilingual-safe structured data", () => {
  assert.deepEqual(validateSowFacts(validFacts(), source), []);
});

test("SOW facts schema requires evidence for every extracted fact", () => {
  const facts = validFacts();
  delete facts.evidence["scope.department_count"];
  assert.ok(validateSowFacts(facts, source).some((error) => error.includes("Missing source evidence for scope.department_count")));
});

test("SOW facts schema rejects evidence quotes not present in the source", () => {
  const facts = validFacts();
  facts.evidence["service.standards"].quote = "ISO/IEC 9001 certification";
  assert.ok(validateSowFacts(facts, source).some((error) => error.includes("not present")));
});

test("SOW facts schema rejects invalid dates, enums and negative counts", () => {
  const facts = validFacts();
  facts.dates.kickoff = "next Friday";
  facts.service.certification_type = "unknown";
  facts.scope.department_count = -3;
  const errors = validateSowFacts(facts, source);
  assert.ok(errors.some((error) => error.includes("ISO-8601")));
  assert.ok(errors.some((error) => error.includes("certification_type")));
  assert.ok(errors.some((error) => error.includes("counts")));
});


test("SOW extraction returns validated suggestions for human review", async () => {
  const result = await extractSowFacts(source, {
    chatImpl: async () => ({ text: JSON.stringify(validFacts()), model: "synthetic-qwen", usage: { total_tokens: 20 } })
  });
  assert.equal(result.model, "synthetic-qwen");
  assert.equal(result.requiresReview, true);
  assert.equal(result.facts.scope.department_count, 12);
});

test("SOW extraction retries once when the first JSON fails validation", async () => {
  let calls = 0;
  const result = await extractSowFacts(source, {
    chatImpl: async ({ messages }) => {
      calls += 1;
      return { text: JSON.stringify(calls === 1 ? { ...validFacts(), client: "invalid section" } : validFacts()), model: "synthetic-qwen" };
    }
  });
  assert.equal(calls, 2);
  assert.equal(result.requiresReview, true);
});

test("SOW extraction rejects empty or oversized source text before calling the model", async () => {
  let calls = 0;
  const chatImpl = async () => { calls += 1; return { text: "{}" }; };
  await assert.rejects(() => extractSowFacts(" ", { chatImpl }), /Provide SOW text/);
  await assert.rejects(() => extractSowFacts("x".repeat(20_001), { chatImpl }), /20,000/);
  assert.equal(calls, 0);
});


test("source grounding creates verbatim evidence and removes inferred facts", () => {
  const sourceText = "Acme Company requests ISO/IEC 27001:2022 first certification consulting. The scope includes 12 departments and 250 employees at two offices in Bangkok and Chiang Mai. Kickoff planned 2026-12-01. Delivery is hybrid. Communication and documents in English. Primary storage is AWS cloud. Payment terms net 30 days.";
  const facts = validFacts();
  facts.client.legal_name = "Acme Company";
  facts.client.end_user = "Acme Company";
  facts.client.country = "Thailand";
  facts.service.type = "consulting";
  facts.service.certification_type = "first";
  facts.scope.department_count = 12;
  facts.scope.headcount_in_scope = 250;
  facts.scope.departments = [null];
  facts.scope.sites = ["Bangkok", "Chiang Mai"];
  facts.scope.primary_storage = "AWS cloud";
  facts.delivery.mode = "hybrid";
  facts.delivery.comms_language = "English";
  facts.delivery.doc_language = "English";
  facts.commercial.payment_terms = "net 30 days";
  const grounded = groundSowFacts(facts, sourceText);
  assert.equal(grounded.client.country, null);
  assert.equal(grounded.client.legal_name, null);
  assert.equal(grounded.client.end_user, null);
  assert.deepEqual(grounded.scope.departments, []);
  assert.ok(grounded.evidence["scope.department_count"].quote.includes("12 departments"));
  assert.ok(grounded.evidence["scope.sites"].quote.includes("Bangkok"));
  assert.ok(grounded.missing.some((item) => item.field === "client.country"));
  assert.ok(grounded.missing.some((item) => item.field === "scope.departments"));
  assert.ok(grounded.missing.some((item) => item.field === "scope.sites" && /addresses/i.test(item.question)));
  assert.ok(!grounded.missing.some((item) => item.field === "scope.department_count"));
  assert.deepEqual(validateSowFacts(grounded, sourceText), []);
});


test("deterministic SOW patterns recover explicit counts, sites, dates and delivery facts", () => {
  const sourceText = "Acme Company requests ISO/IEC 27001:2022 first certification consulting. The scope includes 12 departments and 250 employees at two offices in Bangkok and Chiang Mai. Kickoff planned 2026-12-01. Delivery is hybrid. Communication and documents in English. Primary storage is AWS cloud. Payment terms net 30 days.";
  const facts = validFacts();
  facts.service.standards = [];
  facts.service.certification_type = null;
  facts.scope.department_count = null;
  facts.scope.headcount_in_scope = null;
  facts.scope.sites = [];
  facts.scope.primary_storage = null;
  facts.delivery.mode = null;
  facts.delivery.comms_language = null;
  facts.delivery.doc_language = null;
  facts.dates.kickoff = null;
  facts.commercial.payment_terms = null;
  const grounded = groundSowFacts(applyDeterministicSowPatterns(facts, sourceText), sourceText);
  assert.equal(grounded.scope.department_count, 12);
  assert.equal(grounded.scope.headcount_in_scope, 250);
  assert.deepEqual(grounded.scope.sites, ["Bangkok", "Chiang Mai"]);
  assert.equal(grounded.delivery.mode, "hybrid");
  assert.equal(grounded.delivery.comms_language, "English");
  assert.equal(grounded.dates.kickoff, "2026-12-01");
  assert.equal(grounded.scope.primary_storage, "AWS cloud");
  assert.equal(grounded.commercial.payment_terms, "net 30 days");
  assert.deepEqual(validateSowFacts(grounded, sourceText), []);
});


test("SOW patterns extract people written as ppl and keep communication/document evidence distinct", () => {
  const sourceText = "The scope includes 13 departments, 16 ppl. Communications are in English. Documents are in English.";
  const facts = validFacts();
  facts.scope.department_count = null;
  facts.scope.headcount_in_scope = null;
  facts.delivery.comms_language = "English";
  facts.delivery.doc_language = "English";
  const grounded = groundSowFacts(applyDeterministicSowPatterns(facts, sourceText), sourceText);
  assert.equal(grounded.scope.headcount_in_scope, 16);
  assert.match(grounded.evidence["delivery.comms_language"].quote, /Communications/);
  assert.match(grounded.evidence["delivery.doc_language"].quote, /Documents/);
  assert.deepEqual(validateSowFacts(grounded, sourceText), []);
});


test("SOW short bullet labels extract end user, certification count, third parties and EN languages", () => {
  const sourceText = "- End-user: Cybersense\n- 1 cert.\n- 13 Departments , 16 ppl\n- Primary Storage: Cloud (SaaS)\n- 3rd parties: HR/Payroll = SimplePay & Cloud hosting/ SaaS providers = M365, Zoom and Xero\n- COMMS: EN\n- DOC: EN";
  const facts = validFacts();
  facts.client.end_user = null;
  facts.service.certification_count = null;
  facts.scope.department_count = null;
  facts.scope.headcount_in_scope = null;
  facts.scope.primary_storage = null;
  facts.scope.third_parties = [];
  facts.delivery.comms_language = null;
  facts.delivery.doc_language = null;
  const grounded = groundSowFacts(applyDeterministicSowPatterns(facts, sourceText), sourceText);
  assert.equal(grounded.client.end_user, "Cybersense");
  assert.equal(grounded.service.certification_count, 1);
  assert.equal(grounded.scope.department_count, 13);
  assert.equal(grounded.scope.headcount_in_scope, 16);
  assert.equal(grounded.scope.primary_storage, "Cloud (SaaS)");
  assert.deepEqual(grounded.scope.third_parties, ["SimplePay", "M365", "Zoom", "Xero"]);
  assert.equal(grounded.delivery.comms_language, "English");
  assert.equal(grounded.delivery.doc_language, "English");
  assert.ok(grounded.evidence["client.end_user"]);
  assert.ok(grounded.evidence["service.certification_count"]);
  assert.ok(grounded.evidence["scope.third_parties"]);
  assert.deepEqual(validateSowFacts(grounded, sourceText), []);
});

test("deterministic SOW fallback returns explicit facts when local AI is unavailable", async () => {
  const sourceText = "- End-user: Cybersense\n- 1 cert.\n- 13 Departments, 16 ppl\n- Primary Storage: Cloud (SaaS)\n- 3rd parties: SimplePay, M365, Zoom and Xero\n- COMMS: EN\n- DOC: EN";
  const result = await extractSowFacts(sourceText, { chatImpl: async () => { throw new Error("LM Studio offline"); } });
  assert.equal(result.model, "deterministic-rules");
  assert.equal(result.facts.client.end_user, "Cybersense");
  assert.equal(result.facts.scope.department_count, 13);
  assert.equal(result.facts.scope.headcount_in_scope, 16);
});

test("explicit short labels override unsupported model values before source grounding", () => {
  const sourceText = "- 3rd parties: HR/Payroll = SimplePay & Cloud hosting/ SaaS providers = M365, Zoom and Xero\n- COMMS: EN\n- DOC: EN";
  const facts = validFacts();
  facts.scope.third_parties = ["Unverified Provider"];
  facts.delivery.comms_language = "EN";
  facts.delivery.doc_language = "EN";
  const grounded = groundSowFacts(applyDeterministicSowPatterns(facts, sourceText), sourceText);
  assert.deepEqual(grounded.scope.third_parties, ["SimplePay", "M365", "Zoom", "Xero"]);
  assert.equal(grounded.delivery.comms_language, "English");
  assert.equal(grounded.delivery.doc_language, "English");
  assert.deepEqual(validateSowFacts(grounded, sourceText), []);
});
