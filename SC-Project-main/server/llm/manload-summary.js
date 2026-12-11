import { mergeManloadWorksheetAllocations } from "../../shared/manload.js";

function effortByPhase(rows, byMember, byActivity) {
  const phases = new Map();
  for (const row of rows) {
    const phase = phases.get(row.sectionName) || { onsite: 0, offsite: 0 };
    let activityTotal = 0;
    const { onsiteSheet } = mergeManloadWorksheetAllocations(row.memberAllocations);
    for (const [id, item] of Object.entries(onsiteSheet)) {
      const onsite = Number(item.onsiteDays || 0);
      const offsite = Number(item.offsiteDays || 0);
      phase.onsite += onsite;
      phase.offsite += offsite;
      activityTotal += onsite + offsite;
      if (byMember) byMember.set(Number(id), (byMember.get(Number(id)) || 0) + onsite + offsite);
    }
    phases.set(row.sectionName, phase);
    if(byActivity)byActivity.set(row.code,activityTotal);
  }
  return phases;
}

export function summarizeManload({ estimate, reference, team, teamReasons, availableProfiles, scope, activityReview }) {
  const memberEffort = new Map();
  const plannedActivities = new Map();
  const referenceActivities = new Map();
  const phaseEffort = effortByPhase(estimate.rows, memberEffort, plannedActivities);
  const referenceEffort = effortByPhase(reference.rows, null, referenceActivities);
  const total = { onsite: 0, offsite: 0, reference: 0 };
  const phases = estimate.sections.map(section => {
    const planned = phaseEffort.get(section.name) || { onsite: 0, offsite: 0 };
    const baseline = referenceEffort.get(section.name) || { onsite: 0, offsite: 0 };
    const referenceDays = baseline.onsite + baseline.offsite;
    total.onsite += planned.onsite;
    total.offsite += planned.offsite;
    total.reference += referenceDays;
    return { name: section.name, referenceDays, plannedDays: planned.onsite + planned.offsite, multiplier: section.multiplier };
  });

  return {
    scope,
    phases,
    activities: estimate.rows.flatMap(row=>{
      const adjustment=activityReview?.adjustments?.[row.code];
      if(!adjustment)return [];
      return [{code:row.code,name:row.name,referenceDays:referenceActivities.get(row.code)||0,plannedDays:plannedActivities.get(row.code)||0,...adjustment}];
    }),
    reviewItems: activityReview?.reviewItems ?? [],
    rejectedAdjustments: activityReview?.rejected ?? 0,
    effort: { ...total, total: total.onsite + total.offsite },
    team: team.map(member => ({
      position: member.position,
      name: member.display_name,
      role: member.role_title,
      manDays: memberEffort.get(Number(member.id)) || 0,
      ...(teamReasons.get(member.position) ?? {
        source: member.display_name?.trim() ? "retained" : "unassigned",
        reason: member.display_name?.trim() ? "Already assigned to this project." : availableProfiles
          ? "No unused Team Profile matched this slot."
          : "No active Team Profiles with a role and numeric level were available."
      })
    }))
  };
}
