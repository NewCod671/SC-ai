export const workflowOrder = [
  "Manload", "Proposal", "Team Profile", "Kick-off", "Audit Plan",
  "Audit Checklist", "Close Meeting", "Audit Report", "CAR", "Policy"
];

export function workflowPagesWithDocumentSteps(pages) {
  const visible = new Set(pages);
  if (visible.has("Audit Checklist")) visible.add("Audit Plan");
  if (visible.has("Audit Report")) visible.add("CAR");
  return [...visible];
}

export const workflowDocumentPages = Object.freeze({audit_plan:"Audit Plan",checklist:"Audit Checklist",close:"Close Meeting",audit_report:"Audit Report",car:"CAR",policy:"Policy"});
export function nextDocumentWorkflowPage(category) {
  const page = workflowDocumentPages[category];
  return page ? workflowOrder[workflowOrder.indexOf(page)+1] || null : null;
}
