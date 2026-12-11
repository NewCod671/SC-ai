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
