import React, { useEffect, useRef, useState } from "react";
import { ArrowDownToLine, FileText, LoaderCircle } from "lucide-react";
import { projectDownloadFilename, responseFilename } from "../shared/download-filenames.js";

const types = {
  manload: [["manload","Manloading Plan & Tracking"]],
  proposal: [
    ["proposal","Proposal"], ["org_chart","Organization Chart"],
    ["timeline","Timeline"], ["team_profile","Team Profile"]
  ],
  kickoff: [["kickoff","Project Kick-off"]],
  audit: [["audit_plan","Internal Audit Plan"], ["audit_checklist","Internal Audit Checklist"]],
  checklist: [["audit_checklist","Internal Audit Checklist"]],
  audit_report: [["audit_report","Internal Audit Report"]],
  car: [["car_form","Corrective Action Request"]],
  close: [["close_meeting","Closing Meeting"]],
  report: [["audit_report","Internal Audit Report"], ["car_form","Corrective Action Request"]],
  policy: [["isms_manual","ISMS Manual"], ["policy","IT Security Policy"],
    ["procedure","Internal Audit Procedure"], ["user_access_procedure","User Access Management Procedure"]]
};

async function readError(response) {
  const payload = await response.json().catch(() => ({}));
  return new Error(payload.error || "The Example template could not be loaded.");
}

export default function ExampleTemplatePanel({ category, projectId }) {
  const entries = types[category] || [];
  const [type,setType] = useState(entries[0]?.[0] || "");
  const [template,setTemplate] = useState(null);
  const [values,setValues] = useState({});
  const [query,setQuery] = useState("");
  const [visibleCount,setVisibleCount] = useState(24);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [file,setFile] = useState(null);
  const operation = useRef(0);
  useEffect(() => {
    setTemplate(null);setValues({});setFile(null);setError("");setBusy(false);setQuery("");setVisibleCount(24);
    return () => { operation.current++; };
  },[projectId,type]);
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); },[file]);

  if (!entries.length || !projectId) return null;
  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/example-template/${encodeURIComponent(type)}`;
  const run = async callback => {
    const id = ++operation.current;
    setBusy(true);setError("");setFile(null);
    try { await callback(() => id === operation.current); }
    catch(error) { if (id === operation.current) setError(error.message); }
    finally { if (id === operation.current) setBusy(false); }
  };
  const open = () => run(async current => {
    const response = await fetch(endpoint,{cache:"no-store"});
    if (!response.ok) throw await readError(response);
    const data = await response.json();
    if (current()) { setTemplate(data);setValues(data.suggestedValues || {}); }
  });
  const download = () => run(async current => {
    const response = await fetch(endpoint,{
      method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({revision:template.revision,values})
    });
    if (!response.ok) throw await readError(response);
    if (!response.headers.get("Content-Disposition")?.includes("attachment")) throw new Error("The server did not return an Office attachment.");
    const blob = await response.blob();
    if (!current()) return;
    const url = URL.createObjectURL(blob), filename = responseFilename(response)||projectDownloadFilename({id:projectId},type,template.extension);
    setFile({url,filename});
    const link=document.createElement("a");
    link.href=url;link.download=filename;
    document.body.appendChild(link);link.click();link.remove();
  });
  const setField = (field,value) => {
    setFile(null);
    setValues(previous => {
      const next = {...previous};
      if (value===field.sample) delete next[field.id];
      else next[field.id]=value;
      return next;
    });
  };
  const search=query.trim().toLowerCase();
  const fields=template?.fields.filter(field=>!search||[field.label,field.part,field.sample].some(text=>text.toLowerCase().includes(search)))||[];
  return <section className="panel project-doc-panel">
    <div className="panel-heading"><div><h3>Export with Example template</h3><p>Replace highlighted values in the original Office file. Unmapped sample content remains in the download and must be checked before sharing.</p></div><FileText size={17}/></div>
    <div className="project-doc-form">
      {error&&<div className="auth-error" role="alert">{error}</div>}
      <div className="project-doc-actions">
        <label className="project-doc-field">Template<select value={type} disabled={busy} onChange={event=>setType(event.target.value)}>
          {entries.map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </select></label>
        <button className="secondary-button" type="button" onClick={open} disabled={busy||Boolean(template)}>{busy&&!template?<LoaderCircle className="spin" size={14}/>:null} Open template fields</button>
      </div>
      {template?.extension === "pdf" && <a className="secondary-button" href={endpoint + "?download=1"}>Download IACLOSE example (PDF)</a>}
      {template && template.extension !== "pdf" && <>
        <label className="project-doc-field">Find highlighted text or cell<input type="search" value={query} onChange={event=>{setQuery(event.target.value);setVisibleCount(24);}}/></label>
        <div className="project-doc-fields-grid">
          {fields.slice(0,visibleCount).map(field=><div className="project-doc-field" key={field.id}>
            <label className="project-doc-field">{field.label || "Highlighted field"}<small>{field.part}</small>
              <textarea rows={2} disabled={busy} value={values[field.id]??field.sample} onChange={event=>setField(field,event.target.value)}/>
            </label>
            {!field.numeric&&template.sources.length>0&&<label className="project-doc-field">Insert project value
              <select disabled={busy} value="" onChange={event=>{if(event.target.value!=="")setField(field,template.sources[Number(event.target.value)][1]);}}>
                <option value="">Choose saved data</option>
                {template.sources.map(([label,value],index)=><option key={index} value={index}>{label} · {String(value).slice(0,72)}</option>)}
              </select>
            </label>}
          </div>)}
        </div>
        {!fields.length&&<p>No matching highlighted fields.</p>}
        <div className="project-doc-actions">
          {fields.length>visibleCount&&<button className="secondary-button" type="button" onClick={()=>setVisibleCount(count=>count+24)}>Show more fields</button>}
          <button type="button" className="primary-button" onClick={download} disabled={busy||!Object.keys(values).length}><ArrowDownToLine size={14}/> Download from Example (.{template.extension})</button>
          {file&&<a className="secondary-button" href={file.url} download={file.filename}>Download prepared file</a>}
        </div>
      </>}
    </div>
  </section>;
}
