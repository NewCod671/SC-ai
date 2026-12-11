const documentNames = {
  manload:"Manload",
  proposal:"Proposal",
  org_chart:"OrganizationChart",
  timeline:"Timeline",
  team_profile:"Team-Profile",
  kickoff:"Kick-off",
  audit_plan:"Internal-Audit-Plan",
  audit_checklist:"Internal-Audit-Checklist",
  audit_report:"Internal-Audit-Report",
  close_meeting:"Closing-Meeting",
  close_summary:"Closing-Summary",
  car_register:"CAR-Register",
  car_form:"Corrective-Action-Request",
  isms_manual:"ISMS-Manual",
  policy:"IT-Security-Policy",
  procedure:"Internal-Audit-Procedure",
  user_access_procedure:"User-Access-Management-Procedure"
};

export function projectDownloadFilename(project,type,extension,plan=null) {
  const code=plan?.manload_project_code||project?.project_code||project?.id||"Project";
  const customer=plan?.manload_customer_name||project?.client||"Customer";
  const document=documentNames[type]||String(type||"Document").replace(/[_\s]+/g,"-");
  const suffix=`.${String(extension||"bin").replace(/^\./,"")}`;
  const base=`${code}-${customer}-${document}-V1.0`
    .normalize("NFKD")
    .replace(/[^\w.-]+/g,"-")
    .replace(/-+/g,"-")
    .replace(/^-|-$/g,"");
  return `${base.slice(0,Math.max(1,120-suffix.length))}${suffix}`;
}
