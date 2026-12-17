import { auditPlanInputs, auditPlanDetails } from "./audit-plan-template.js";

function cleanText(value) {
  return String(value ?? "").trim();
}

function joinText(value) {
  if (Array.isArray(value)) return uniqueList(value).join(", ");
  return cleanText(value);
}

function uniqueList(items) {
  const seen = new Set();
  const out = [];
  for (const raw of items || []) {
    const item = cleanText(raw);
    if (!item) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function splitItems(value) {
  return uniqueList(String(value ?? "").split(/[,;\n]+/));
}

function splitSemicolonItems(value) {
  return uniqueList(String(value ?? "").split(/[;\n]+/));
}

function formatDateRange(start, end) {
  const s = cleanText(start);
  const e = cleanText(end);
  if (s && e && s !== e) return `${s} to ${e}`;
  return s || e || "";
}

function findMatchingPhase(phases, patterns) {
  const list = Array.isArray(phases) ? phases : [];
  for (const pattern of patterns) {
    const hit = list.find(phase => pattern.test(cleanText(phase?.phase_name)));
    if (hit) return hit;
  }
  return null;
}

export function buildWorkflowContext({
  project = {},
  plan = {},
  phases = [],
  team = [],
  brief = {},
  dossier = {},
  interviewees = []
} = {}) {
  const safeProject = project || {};
  const safePlan = plan || {};
  const safePhases = Array.isArray(phases) ? phases : [];
  const safeTeam = Array.isArray(team) ? team : [];
  const safeBrief = brief || {};
  const safeDossier = dossier || {};
  const clientDossier = safeDossier.client || {};
  const engagementDossier = safeDossier.engagement || {};
  const safeInterviewees = Array.isArray(interviewees) ? interviewees : [];

  const planInputs = auditPlanInputs({
    plan: safePlan,
    brief: safeBrief,
    team: safeTeam,
    phases: safePhases
  });
  const planDetails = auditPlanDetails({
    plan: safePlan,
    brief: safeBrief,
    project: safeProject,
    client: clientDossier,
    engagement: engagementDossier
  });

  const organization = cleanText(clientDossier.registeredName) || cleanText(clientDossier.end_user) || cleanText(clientDossier.legal_name) || cleanText(safePlan.manload_customer_name) || cleanText(safeProject.client);
  const projectCode = cleanText(safePlan.manload_project_code) || cleanText(engagementDossier.project_code) || cleanText(safeProject.project_code) || cleanText(safeProject.id);
  const siteAddress = joinText(planDetails.address) || joinText(engagementDossier.siteAddresses) || joinText(engagementDossier.sites) || cleanText(clientDossier.registered_address) || cleanText(safeBrief.locations) || cleanText(safePlan.audit_locations);
  const siteName = joinText(engagementDossier.sites) || cleanText(clientDossier.registered_address) || "";
  const country = cleanText(clientDossier.country);
  const departments = joinText(planDetails.departments) || joinText(engagementDossier.departments) || cleanText(safePlan.in_scope_departments);
  const departmentList = splitItems(departments);
  const scope = cleanText(planDetails.scope) || cleanText(engagementDossier.scopeStatement) || cleanText(safePlan.onsite_scope) || cleanText(safePlan.offsite_scope) || cleanText(safePlan.scope) || cleanText(safeProject.scope_of_work);
  const planMode = cleanText(planInputs.mode);
  const validPlanMode = planMode && planMode !== "[TO BE CONFIRMED]" ? planMode : "";
  const deliveryMode = validPlanMode || cleanText(engagementDossier.deliveryMode) || cleanText(engagementDossier.delivery_mode) || cleanText(safePlan.delivery_mode);
  const primaryStorage = joinText(engagementDossier.primaryStorage || engagementDossier.primary_storage) || cleanText(safePlan.primary_storage);
  const thirdParties = joinText(engagementDossier.thirdParties || engagementDossier.third_parties) || cleanText(safePlan.third_parties);
  const standard = cleanText(safeBrief.standard) || joinText(engagementDossier.standards);

  const leadMember = safeTeam.find(member => /lead/i.test(cleanText(member?.role_title))) || safeTeam[0] || null;
  const leadAuditor = cleanText(leadMember?.display_name);
  const auditTeam = safeTeam
    .map(member => {
      const name = cleanText(member?.display_name);
      const role = cleanText(member?.role_title);
      if (!name) return "";
      return role ? `${name} (${role})` : name;
    })
    .filter(Boolean);

  const preparedBy = cleanText(safePlan.prepared_by) || leadAuditor;
  const revision = cleanText(safePlan.proposal_revision) || cleanText(safePlan.revision);

  const intervieweeByControl = {};
  const auditeeNames = [];
  for (const row of safeInterviewees) {
    const rawNames = cleanText(row?.interviewee_name ?? row?.names);
    const controlRef = cleanText(row?.control_ref ?? row?.control_id);
    const parts = splitSemicolonItems(rawNames);
    auditeeNames.push(...parts);
    if (controlRef && parts.length && !intervieweeByControl[controlRef]) {
      intervieweeByControl[controlRef] = parts.join("; ");
    }
  }
  const auditeeList = uniqueList(auditeeNames);
  const auditees = auditeeList.join("; ");

  const planPhase = findMatchingPhase(safePhases, [/audit\s*plan/i, /planning/i]);
  const activityPhase = findMatchingPhase(safePhases, [
    /audit\s*activity/i,
    /fieldwork/i,
    /interview/i,
    /assessment/i,
    /execution/i,
    /^(?=.*audit)(?!.*plan)(?!.*close)(?!.*closing)(?!.*report).*$/i
  ]);
  const closingPhase = findMatchingPhase(safePhases, [/closing\s*meeting/i, /close\s*meeting/i, /ia\s*close/i, /closing/i]);
  const reportPhase = findMatchingPhase(safePhases, [/audit\s*report/i, /reporting/i, /final\s*report/i]);
  const carPhase = findMatchingPhase(safePhases, [/\bcar\b/i, /corrective\s*action/i]);

  const phaseStartDates = safePhases.map(p => cleanText(p?.start_date)).filter(Boolean).sort();
  const phaseEndDates = safePhases.map(p => cleanText(p?.end_date)).filter(Boolean).sort();
  const planInputDateRange = Array.isArray(planInputs.dates) && planInputs.dates.length
    ? formatDateRange(planInputs.dates[0], planInputs.dates.at(-1))
    : cleanText(planInputs.dates);
  const auditPlanDate = formatDateRange(planPhase?.start_date, planPhase?.end_date);
  const auditActivityDate =
    formatDateRange(activityPhase?.start_date, activityPhase?.end_date) ||
    planInputDateRange ||
    formatDateRange(safePlan.start_date || phaseStartDates[0], safePlan.end_date || phaseEndDates.at(-1));
  const closingMeetingDate = formatDateRange(closingPhase?.start_date, closingPhase?.end_date) || cleanText(safePlan.end_date) || cleanText(phaseEndDates.at(-1));
  const auditReportDate = formatDateRange(reportPhase?.start_date, reportPhase?.end_date);
  const carDueDate = formatDateRange(carPhase?.start_date, carPhase?.end_date);

  const phasesMandays = safePhases.reduce((sum, p) => sum + Number(p?.mandays || 0), 0);
  const computedMandays =
    Number(safePlan.total_mandays) ||
    (Number(safePlan.onsite_mandays || 0) + Number(safePlan.offsite_mandays || 0)) ||
    phasesMandays ||
    0;
  const activityMandays = Number(activityPhase?.mandays || 0);
  const auditDuration = activityMandays
    ? `${activityMandays} manday(s)`
    : computedMandays
      ? `${computedMandays} manday(s)`
      : "";

  return {
    projectCode,
    organization,
    siteAddress,
    siteName,
    country,
    departments,
    departmentList,
    scope,
    deliveryMode,
    primaryStorage,
    thirdParties,
    standard,
    preparedBy,
    revision,
    leadAuditor,
    auditTeam,
    auditeeList,
    auditees,
    intervieweeByControl,
    timeline: {
      auditPlanDate,
      auditActivityDate,
      auditDuration,
      closingMeetingDate,
      auditReportDate,
      carDueDate
    }
  };
}
