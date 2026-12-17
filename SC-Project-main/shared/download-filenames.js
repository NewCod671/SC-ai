const templates = {
  manload: ["1", "Manload-V1.0"],
  proposal: ["2.1", "Technical Proposal-V6.0"],
  org_chart: ["2.2", "OrganizationChart-V1.0"],
  timeline: ["2.3", "Timeline-V1.0"],
  team_profile: ["3", "Team Profile-V3.0"],
  kickoff: ["4", "ProjectKickOff-V1.0"],
  audit_checklist: ["6.1", "IAChecklist-V1"],
  IACLOSE: ["7", "IAClose-V1.0"],
  close_meeting: ["7", "IAClose-V1.0"],
  close_summary: ["7", "IAClose-V1.0"],
  audit_report: ["8", "InternalAuditReport-V1"]
};

const policies = {
  isms_manual: "10.1 ISMS-PL-01 ISMS Manual",
  policy: "10.2 ISMS-PL-03 IT Security Policy",
  procedure: "10.3 ISMS-PC-03 Internal Audit Procedure",
  user_access_procedure: "10.4 ISMS-PC-10 User Access Management Procedure"
};

function safePart(text) {
  return String(text).replace(/[^\p{L}\p{M}\p{N}_. -]+/gu, "-").replace(/-+/g,"-").replace(/^[-. ]+|[-. ]+$/g,"").slice(0,65);
}

export function projectDownloadFilename(project,type,extension,plan=null) {
  const code=safePart(plan?.manload_project_code || project?.project_code || project?.id || "Project") || "Project";
  const customer=safePart(plan?.manload_customer_name || project?.client || "Customer").replace(/ +/g,"-") || "Customer";
  const prefix=customer==="Customer" || code.toLowerCase().endsWith("-"+customer.toLowerCase()) ? code : code+"-"+customer;
  const ext=safePart(extension || "bin");
  if (type==="audit_plan") {
    const org=safePart(project?.organization || project?.client || customer).replace(/ +/g,"_");
    return "5. "+prefix+"_"+org+"_Internal_Audit_Plan_v2.0."+ext;
  }
  if (type==="car_form") {
    const year=String(project?.audit_start || "").match(/20[0-9]{2}/)?.[0] || new Date().getFullYear();
    return "9. ISMS-"+year+"-IA - Corrective Action Request (CAR) form."+ext;
  }
  if (Object.hasOwn(policies,type)) return policies[type]+" v1.0_Master Template."+ext;
  if (Object.hasOwn(templates,type)) {
    const [number,label]=templates[type];
    return number+(number.includes(".") ? " " : ". ")+prefix+"-"+label+"."+ext;
  }
  return prefix+"-"+safePart(type || "Document").replaceAll("_","-")+"-V1.0."+ext;
}

export function downloadDisposition(filename) {
  const fallback = filename.replace(/[^ -~]/g,"_");
  const base = 'attachment; filename="' + fallback + '"';
  return filename === fallback ? base : base + "; filename*=UTF-8''" + encodeURIComponent(filename);
}

export function responseFilename(response) {
  const header = response.headers.get("Content-Disposition") || "";
  const encoded = header.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try { return decodeURIComponent(encoded); } catch {}
  }
  return header.match(/filename="([^"]+)"/i)?.[1];
}
