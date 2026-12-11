export const manloadRoleSlots = [
  "Project Manager Level 1",
  "Consultant Level 3",
  "Consultant Level 2",
  "Project Manager Assistant Level 1"
];
const manloadRoleOrder = manloadRoleSlots.map(role=>role.toLocaleLowerCase());

export function orderManloadTeam(team = []) {
  const positions = team.map(member => Number(member.position));
  if (positions.every(position => Number.isInteger(position) && position >= 0) && new Set(positions).size === positions.length) {
    return [...team].sort((left, right) => Number(left.position) - Number(right.position));
  }
  return [...team].sort((left, right) => {
    const roleIndex = role => {
      const normalized = String(role || "").trim().replace(/\s+/g, " ").toLocaleLowerCase();
      const knownIndex = manloadRoleOrder.indexOf(normalized);
      return knownIndex < 0 ? manloadRoleOrder.length : knownIndex;
    };
    return roleIndex(left.role_title) - roleIndex(right.role_title);
  });
}

export const minimumManloadTeamSlots = 2;
export const manloadWorkbookLayout = "team-columns-v2";

// Older workbooks stored the same activity list twice. Prefer the Onsite
// copy when both contain a value and fall back to Offsite for missing slots.
export function mergeManloadWorksheetAllocations(allocations = {}) {
  if (!allocations || typeof allocations !== "object" || Array.isArray(allocations)) allocations = {};
  const onsite = allocations.onsiteSheet || {};
  const offsite = allocations.offsiteSheet || {};
  const legacy = allocations.legacyShared || {};
  const memberIds = new Set([...Object.keys(onsite), ...Object.keys(offsite), ...Object.keys(legacy)]);
  const merged = {};
  for (const id of memberIds) {
    const values = {};
    for (const field of ["offsiteDays", "onsiteDays"]) {
      const preferred = onsite[id]?.[field];
      const fallback = offsite[id]?.[field];
      const older = legacy[id]?.[field];
      values[field] = preferred !== undefined && preferred !== "" ? preferred
        : fallback !== undefined && fallback !== "" ? fallback
        : older ?? preferred ?? fallback ?? "";
    }
    merged[id] = values;
  }
  return { onsiteSheet: merged };
}

export function manloadAllocationHeadings(slot) {
  return slot === 0 ? ["OFFSITE", "ONSITE"] : [`OFFSITE${slot * 2 - 1}`, `ONSITE${slot * 2}`];
}

export function remapManloadDraftAllocations(allocations, memberIds) {
  const remapped = { ...allocations };
  for (const sheet of ["onsiteSheet", "offsiteSheet"]) {
    if (!allocations[sheet]) continue;
    remapped[sheet] = Object.fromEntries(
      Object.entries(allocations[sheet]).flatMap(([key, value]) => {
        if (!key.startsWith("draft-")) return [[key, value]];
        const id = memberIds.get(key);
        return id ? [[String(id), value]] : [];
      })
    );
  }
  return remapped;
}
