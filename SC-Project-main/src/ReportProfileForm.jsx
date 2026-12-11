import React, { useState } from "react";
import { reportFields } from "../shared/report-profile.js";

export default function ReportProfileForm({ user, onUpdated }) {
  const [draft, setDraft] = useState(() => Object.fromEntries(reportFields.map(([key]) => [key, user.reportProfile?.[key] || ""])));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/account/report-profile", {method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(draft)});
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save the report profile.");
      setDraft(data.user.reportProfile);
      onUpdated(data);
      setMessage("Report profile saved.");
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  }
  return <section className="panel profile-form-panel">
    <div className="panel-heading"><div><h3>Report profile</h3><p>Use your document name in Manload, your work contact details in proposals and your qualifications in Team Profile.</p></div></div>
    <form className="profile-form" onSubmit={save}>
      <fieldset disabled={saving} className="report-profile-fields">
        {reportFields.map(([key,label,maxLength]) => {
          const props = {value:draft[key], maxLength, onChange:event=>setDraft({...draft,[key]:event.target.value})};
          return <label key={key} className="field">{label}{maxLength>254 ? <textarea rows={3} {...props}/> : <input type={key==="email"?"email":key==="phone"?"tel":"text"} {...props}/>}</label>;
        })}
      </fieldset>
      {error && <p role="alert" className="auth-error">{error}</p>}
      {message && <p role="status">{message}</p>}
      <div className="profile-actions"><button className="primary-button action-positive" disabled={saving}>{saving?"Saving…":"Save report profile"}</button></div>
    </form>
  </section>;
}
