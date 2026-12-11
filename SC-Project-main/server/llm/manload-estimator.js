import { mergeManloadWorksheetAllocations } from "../../shared/manload.js";
import { formatProfessionalRole } from "../../shared/team-profile.js";

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const roundHalf = value => Math.round(value * 2) / 2;
const normalize = value => String(value || "").trim().replace(/\s+/g, " ").toLowerCase();

export function detectScopeWarnings(sourceText = "") {
  const text = String(sourceText || "");
  const warnings = [];
  if (/\b27701\b/i.test(text)) warnings.push("The TOR also references ISO/IEC 27701. The current Manload template estimates ISO/IEC 27001:2022 only; PIMS work must be separately scoped and estimated.");
  if (/\b20000\s*-\s*1\b/i.test(text)) warnings.push("The TOR also references ISO/IEC 20000-1 / IT Service Management. ITSMS activities are not separately estimated in the current ISO/IEC 27001 Manload template.");
  if (/IT Governance|ธรรมาภิบาล.*เทคโนโลยี|ITG\b/i.test(text)) warnings.push("Additional IT Governance requirements were detected. Review and add the required governance activities and specialist effort before approving this Manload.");
  if (/Cyber Resilience|CRAF|NIST Cybersecurity/i.test(text)) warnings.push("Cyber Resilience / NIST assessment requirements were detected. These activities are not explicitly represented in the current ISO/IEC 27001 baseline template.");
  return warnings;
}

export function normalizeRequiredRoles(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  return value.filter(item => item && typeof item.role === "string").map(item => ({
    role: item.role.trim().slice(0, 120),
    skills: Array.isArray(item.skills) ? [...new Set(item.skills.filter(skill => typeof skill === "string").map(skill => skill.trim().slice(0, 80)).filter(Boolean))].slice(0, 12) : [],
    reason: typeof item.reason === "string" ? item.reason.trim().slice(0, 240) : ""
  })).filter(item => {
    const key = normalize(item.role);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 12);
}

export function validateTeamProfileSelection(selection, profiles, limit = 8, requiredRoles = []) {
  if (!Array.isArray(selection) || !Array.isArray(profiles) || !Array.isArray(requiredRoles)) return [];
  const profileById = new Map(profiles.filter(profile => profile && profile.id !== null && profile.id !== undefined).map(profile => [Number(profile.id), profile]));
  const max = Number.isInteger(Number(limit)) ? clamp(Number(limit), 0, 8) : 0;
  const seen = new Set();
  const accepted = [];
  for (const item of selection) {
    const id = Number(item?.profileId);
    if (!Number.isInteger(id) || !profileById.has(id) || seen.has(id) || accepted.length >= max) continue;
    const profile = profileById.get(id);
    const matchedRole = normalize(item?.matchedRole);
    const role = requiredRoles.find(candidate => normalize(candidate.role) === matchedRole);
    if (!role) continue;
    const evidence = normalize([profile.title, profile.level, profile.biography, profile.education, profile.experience, profile.skills_json, profile.certifications_json].filter(Boolean).join(" "));
    const hasSkillEvidence = role.skills.some(skill => normalize(skill).length >= 3 && evidence.includes(normalize(skill)));
    const roleTerms = normalize(role.role).split(/[^a-z0-9]+/).filter(term => term.length >= 4);
    const roleEvidenceCount = roleTerms.filter(term => evidence.includes(term)).length;
    if (!hasSkillEvidence && roleEvidenceCount < 2) continue;
    seen.add(id);
    accepted.push(id);
  }
  return accepted;
}

export function rankManloadTeamProfiles(profiles = []) {
  const roleCategory = title => {
    const value = normalize(title).replace(/\s+level\s+\d+$/, "");
    if (/project manager assistant/.test(value)) return "project-manager-assistant";
    if (/project manager/.test(value)) return "project-manager";
    if (/senior consultant/.test(value)) return "senior-consultant";
    if (/\bconsultant\b/.test(value)) return "consultant";
    if (/\bauditor\b/.test(value)) return "auditor";
    if (/\bintern(ship)?\b/.test(value)) return "internship";
    return value;
  };
  const priority = ["project-manager", "senior-consultant", "consultant", "project-manager-assistant", "auditor", "internship"];
  const sorted = [...(Array.isArray(profiles) ? profiles : [])]
    .filter(profile => profile && profile.id != null && String(profile.display_name || "").trim() && String(profile.title || "").trim())
    .sort((left, right) => {
      const leftRole = roleCategory(left.title), rightRole = roleCategory(right.title);
      const leftPriority = priority.indexOf(leftRole), rightPriority = priority.indexOf(rightRole);
      const categoryOrder = (leftPriority < 0 ? priority.length : leftPriority) - (rightPriority < 0 ? priority.length : rightPriority);
      return categoryOrder || Number(right.level || 0) - Number(left.level || 0) || String(left.display_name).localeCompare(String(right.display_name));
    });
  const ordered = [], seenCategories = new Set();
  for (const profile of sorted) {
    const category = roleCategory(profile.title);
    if (!seenCategories.has(category)) { ordered.push(profile); seenCategories.add(category); }
  }
  const selectedIds = new Set(ordered.map(profile => Number(profile.id)));
  return [...ordered, ...sorted.filter(profile => !selectedIds.has(Number(profile.id)))];
}

export function suggestManloadAssignments(team, profiles, additionalSlots = 0) {
  const assignedNames = new Set(team.map(member => normalize(member.display_name)).filter(Boolean));
  const candidates = [];
  for (const profile of profiles) {
    const name = normalize(profile.display_name);
    if (!name || assignedNames.has(name)) continue;
    assignedNames.add(name);
    candidates.push(profile);
  }
  const slots = team.filter(member => !normalize(member.display_name)).map(member => ({ member }));
  for (let i = 0; i < additionalSlots; i++) slots.push({ member: null });
  const baseRole = title => normalize(title).replace(/\s+level\s+\d+$/, "").replace(/^senior consultant$/, "consultant");

  for (const compare of [normalize, baseRole]) {
    for (const slot of slots) {
      if (slot.profile || !slot.member?.role_title) continue;
      const role = compare(slot.member.role_title);
      const index = candidates.findIndex(profile => compare(formatProfessionalRole(profile.title, profile.level)) === role);
      if (index >= 0) [slot.profile] = candidates.splice(index, 1);
    }
  }
  return slots.map(slot => ({ ...slot, profile: slot.profile || (!normalize(slot.member?.role_title) ? candidates.shift() : undefined) })).filter(slot => slot.profile);
}

export function deterministicSizingMultiplier(facts = {}) {
  const departments = Number(facts.scope?.department_count);
  const people = Number(facts.scope?.headcount_in_scope);
  const departmentFactor = Number.isFinite(departments) && departments > 0 ? Math.sqrt(departments / 13) : 1;
  const peopleFactor = Number.isFinite(people) && people > 0 ? Math.sqrt(people / 16) : 1;
  return clamp(0.65 + 0.2 * departmentFactor + 0.15 * peopleFactor, 0.75, 1.5);
}

export function recommendManloadTeamSize(facts = {}, projectSize = "M") {
  const departments = Number(facts.scope?.department_count);
  const people = Number(facts.scope?.headcount_in_scope);
  const departmentLoad = Number.isFinite(departments) && departments > 0 ? Math.sqrt(departments / 13) : 1;
  const peopleLoad = Number.isFinite(people) && people > 0 ? Math.sqrt(people / 16) : 1;
  const sizeAdjustment = ({ S: -1, M: 0, L: 1 })[String(projectSize).toUpperCase()] ?? 0;
  return clamp(4 + Math.round((departmentLoad - 1) * 1.2 + (peopleLoad - 1) * 0.8 + sizeAdjustment), 4, 8);
}

function scaleActivityEffort(allocations, factor) {
  if (factor === 1) return allocations;
  const cells = [];
  const scaled = Object.fromEntries(Object.entries(allocations).map(([id, item])=>[id, { ...item }]));
  for (const [id, item] of Object.entries(scaled)) {
    for (const key of ["onsiteDays", "offsiteDays"]) {
      const days = Number(item[key]);
      if (!(days > 0)) continue;
      const units = days * factor * 2;
      cells.push({ item, key, units, floor: Math.floor(units) });
    }
  }
  const target = Math.round(cells.reduce((total, cell)=>total+cell.units, 0));
  let remainder = target - cells.reduce((total, cell)=>total+cell.floor, 0);
  cells.sort((a,b)=>(b.units-b.floor)-(a.units-a.floor));
  for (const cell of cells) {
    cell.item[cell.key] = (cell.floor + (remainder > 0 ? 1 : 0)) / 2;
    if (remainder > 0) remainder--;
  }
  return scaled;
}

export function buildManloadRows({ template, team, phaseMultipliers = {}, overallMultiplier = 1, activityAdjustments }) {
  if (!template?.sheets?.onsite?.sections?.length || !template?.sheets?.offsite?.sections?.length) {
    throw new Error("The historical Manload reference template is unavailable or incomplete.");
  }
  const orderedTeam = [...team].sort((a,b) => Number(a.position) - Number(b.position));
  const referenceMembers = template.team || [];
  // Reserve each slot once. An exact title match takes priority over a positional fallback.
  const targets = new Map();
  const remaining = new Set(orderedTeam);
  const role = value => normalize(value).replace(/\s+level\s+\d+$/, "");
  for (const matches of [
    (ref, member) => normalize(member.role_title) === normalize(ref.role),
    (ref, member) => role(member.role_title) === role(ref.role),
    (ref, member) => Number(member.position) === Number(ref.slot),
    () => true
  ]) {
    for (const ref of referenceMembers) {
      const key = normalize(ref.name);
      if (targets.has(key)) continue;
      const member = [...remaining].find(candidate => matches(ref, candidate));
      if (member) {
        targets.set(key, member);
        remaining.delete(member);
      }
    }
  }
  const sections = template.sheets.onsite.sections.map((section, index) => {
    const multiplier = clamp(Number(phaseMultipliers[section.name] || overallMultiplier || 1), 0.7, 1.6);
    return { name: section.name.trim(), durationDays: Math.max(1, Math.round(Number(section.durationDays || 1) * multiplier)), multiplier, position: index };
  });
  const rows = [];
  template.sheets.onsite.sections.forEach((section, sectionIndex) => {
    section.tasks.forEach(task => {
      let memberAllocations = { onsiteSheet: {}, offsiteSheet: {} };
      for (const sheetKey of ["onsiteSheet", "offsiteSheet"]) {
        const sourceSheet = sheetKey === "onsiteSheet" ? template.sheets.onsite : template.sheets.offsite;
        const sourceTask = sourceSheet.sections[sectionIndex]?.tasks.find(item => item.code === task.code);
        for (const [referenceName, allocation] of Object.entries(sourceTask?.allocations || {})) {
          const member = targets.get(normalize(referenceName));
          if (!member) {
            if (Number(allocation.onsiteDays) || Number(allocation.offsiteDays)) throw new Error("A reference allocation has no matching team slot. Review the project team before generating Manload.");
            continue;
          }
          const scaled = {};
          for (const key of ["offsiteDays", "onsiteDays"]) {
            const raw = allocation[key];
            if (raw === "" || raw === null || raw === undefined) scaled[key] = "";
            else scaled[key] = roundHalf(Number(raw) * sections[sectionIndex].multiplier);
          }
          if (Number(scaled.offsiteDays || 0) || Number(scaled.onsiteDays || 0)) {
            memberAllocations[sheetKey][String(member.id)] = scaled;
          }
        }
      }
      if (activityAdjustments !== undefined) {
        const merged = mergeManloadWorksheetAllocations(memberAllocations);
        const factor = Object.hasOwn(activityAdjustments, task.code) ? activityAdjustments[task.code].factor : 1;
        memberAllocations = { onsiteSheet: scaleActivityEffort(merged.onsiteSheet, factor), offsiteSheet: {} };
      }
      const totals = Object.values(memberAllocations.onsiteSheet).concat(Object.values(memberAllocations.offsiteSheet))
        .reduce((sum, item) => ({ mandays: sum.mandays + Number(item.offsiteDays || 0) + Number(item.onsiteDays || 0),
          onsiteDays: sum.onsiteDays + Number(item.onsiteDays || 0), offsiteDays: sum.offsiteDays + Number(item.offsiteDays || 0) }),
        { mandays: 0, onsiteDays: 0, offsiteDays: 0 });
      rows.push({ sectionName: section.name.trim(), code: task.code, name: task.description, paymentTerms: task.paymentTerms || "",
        durationDays: sections[sectionIndex].durationDays, mandays: totals.mandays, onsiteDays: totals.onsiteDays,
        offsiteDays: totals.offsiteDays, memberAllocations });
    });
  });
  const sheetTotals = Object.fromEntries(["onsiteSheet", "offsiteSheet"].map(sheetKey => [sheetKey,
    rows.reduce((sum, row) => sum + Object.values(row.memberAllocations[sheetKey] || {}).reduce((taskSum, item) => taskSum + Number(item.offsiteDays || 0) + Number(item.onsiteDays || 0), 0), 0)
  ]));
  return { sections, rows, totalDurationDays: sections.reduce((sum, section) => sum + section.durationDays, 0),
    totalManDays: Math.max(sheetTotals.onsiteSheet, sheetTotals.offsiteSheet),
    onsiteWorksheetManDays: sheetTotals.onsiteSheet, offsiteWorksheetManDays: sheetTotals.offsiteSheet,
    combinedWorksheetManDays: sheetTotals.onsiteSheet + sheetTotals.offsiteSheet };
}
