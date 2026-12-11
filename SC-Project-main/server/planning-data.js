const dayMs = 86_400_000;
import { mergeManloadWorksheetAllocations } from "../shared/manload.js";

function dateValue(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : null;
}

export function workingDaysBetween(startDate, endDate) {
  const start = dateValue(startDate);
  const end = dateValue(endDate);
  if (start === null || end === null || end < start) return null;
  const days = (end - start) / dayMs + 1;
  const weeks = Math.floor(days / 7);
  let result = weeks * 5;
  for (let offset = 0; offset < days % 7; offset++) {
    const weekday = (new Date(start).getUTCDay() + offset) % 7;
    if (weekday > 0 && weekday < 6) result++;
  }
  return result;
}

export function planningWorksheet(deliveryMode) {
  return "onsiteSheet";
}

export function planningTask(phase, team, sheet) {
  let allocations;
  try { allocations = JSON.parse(phase.member_allocations || "{}") || {}; }
  catch { allocations = {}; }
  allocations = mergeManloadWorksheetAllocations(allocations);
  const totals = bucket => Object.values(bucket || {}).reduce((sum, days) => ({
    onsiteDays: sum.onsiteDays + Number(days?.onsiteDays || 0),
    offsiteDays: sum.offsiteDays + Number(days?.offsiteDays || 0)
  }), { onsiteDays: 0, offsiteDays: 0 });
  const hasSeparateDays = Object.values(allocations.onsiteSheet || {}).some(days => Number(days?.onsiteDays || 0) + Number(days?.offsiteDays || 0) > 0);
  const bucket = hasSeparateDays ? allocations.onsiteSheet : allocations.legacyShared;
  const days = totals(bucket);
  const hasDays = days.onsiteDays > 0 || days.offsiteDays > 0;
  const teamAllocations = team.flatMap(member => {
    const allocation = bucket?.[member.id];
    const onsiteDays = Number(allocation?.onsiteDays || 0);
    const offsiteDays = Number(allocation?.offsiteDays || 0);
    return onsiteDays || offsiteDays ? [{ name: member.display_name, role: member.role_title, onsiteDays, offsiteDays }] : [];
  });
  const useAllocations = hasSeparateDays || hasDays;
  const { member_allocations, ...fields } = phase;
  return {
    ...fields,
    mandays: useAllocations ? days.onsiteDays + days.offsiteDays : Number(phase.mandays || 0),
    onsite_days: useAllocations ? days.onsiteDays : Number(phase.onsite_days || 0),
    offsite_days: useAllocations ? days.offsiteDays : Number(phase.offsite_days || 0),
    responsible_members: useAllocations ? teamAllocations.map(member => member.name).filter(Boolean).join(", ") : phase.responsible_members,
    workingDays: workingDaysBetween(phase.start_date, phase.end_date),
    teamAllocations
  };
}

// Downstream documents must not attribute work to missing or unnamed team slots.
export function unassignedAllocationTasks(phases,team,sheet){
  const assigned=new Set(team.filter(m=>String(m.display_name||"").trim()&&String(m.role_title||"").trim()).map(m=>String(m.id)));
  return phases.filter(phase=>{
    let allocation;try{allocation=JSON.parse(phase.member_allocations||"{}");}catch{return true;}
    allocation=mergeManloadWorksheetAllocations(allocation);
    return Object.entries(allocation.onsiteSheet||{}).some(([id,v])=>!assigned.has(id)&&Number(v?.onsiteDays||0)+Number(v?.offsiteDays||0)>0);
  }).map(t=>t.phase_code);
}
