// Source fields are intentionally immutable in snapshot-based proposal drafts.
// Correct the Manload and regenerate to update team, dates, tasks or effort.
const editable = new Set(["revision","date","author","reviewer","approver","contact-name","contact-role","contact-phone","contact-email","outputs","terms"]);
export function isProposalFieldEditable(draft,field){
  return draft?.snapshotVersion!==1 || editable.has(field.id);
}

export function proposalReadinessBlocker({hasManloadAccess,hasPlan,activityCount,timelineDirty,timelineIncomplete}={}){
  if(!hasManloadAccess)return "Manload access is required to generate a proposal.";
  if(!hasPlan||!activityCount)return "Save Manload with at least one activity.";
  if(timelineDirty)return "Save Timeline changes before creating a Proposal draft.";
  if(timelineIncomplete)return "Complete and save dates for every activity before creating a Proposal draft.";
  return "";
}

export function missingProposalFields(draft){
  return (draft?.fields||[]).filter(f=>!String(f.value??"").trim()||
    /\bto (?:be )?confirm(?:ed)?\b|\bTBC\b|\bTBD\b/i.test(f.value+" "+f.label));
}
export function scheduleMatches(draft,phases){
  const tasks=draft.fields.filter(f=>f.id.startsWith("task-"));
  if(!tasks.length || tasks.length!==phases.length)return false;
  const remaining=new Map();
  for(const p of phases){
    const key=JSON.stringify([p.phase_code,p.phase_name,p.start_date,p.end_date]);
    remaining.set(key,(remaining.get(key)||0)+1);
  }
  return tasks.every(f=>{
    if(!f.startDate||!f.endDate)return false;
    const key=JSON.stringify([f.label,f.activity,f.startDate,f.endDate]);
    const count=remaining.get(key);
    if(!count)return false;
    remaining.set(key,count-1);
    return true;
  });
}
