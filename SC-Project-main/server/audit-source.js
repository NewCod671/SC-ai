import {auditPlanInputs} from "./audit-plan-template.js";

export function isCurrentRun(run,revision){
  return revision!=null && run?.revision===revision && run.stale===false && Array.isArray(run.results) &&
    (["completed","completed_with_warnings"].includes(run.status)||(!run.status&&run.processing_mode!=="codex"));
}

export function timelineSource(data){
  const {dates,mode}=auditPlanInputs(data);
  const rows=[];
  if(dates.length)rows.push("Audit dates: "+[...new Set([dates[0],dates.at(-1)])].join(" – "));
  if(mode&&!mode.startsWith("["))rows.push("Delivery mode: "+mode);
  for(const [key,re] of [
    ["Closing meeting date",/\bclos(?:e|ing)[ -]meeting\b|ประชุมปิด/i],
    ["Audit report date",/\baudit report\b/i],
    ["Audit plan date",/\baudit plan(?:ning)?\b/i],
    ["CAR due date",/\bCAR due\b/i]
  ]){
    const matches=(data.phases||[]).filter(task=>re.test(task.phase_name)&&task.end_date);
    if(matches.length===1)rows.push(key+": "+matches[0].end_date);
  }
  return rows.join("\n");
}
