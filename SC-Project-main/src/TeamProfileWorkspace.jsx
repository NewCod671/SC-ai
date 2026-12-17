import { useConfirmation } from "./AppDialog.jsx";
import React, { useEffect, useMemo, useState } from "react";
import { Users, Search, Plus, RefreshCw, UserRound, BriefcaseBusiness, GraduationCap, Award, Wrench, ChevronRight, X, CheckCircle2, AlertCircle, Power, ImagePlus, Trash2, FileImage } from "lucide-react";
import { createTeamProfileDraft, formatProfessionalRole, isTeamProfileDraftDirty } from "../shared/team-profile.js";

const emptyDraft = createTeamProfileDraft();
const list = value => { try { const parsed = Array.isArray(value) ? value : JSON.parse(value || "[]"); return Array.isArray(parsed) ? parsed : []; } catch { return []; } };
const initials = name => String(name || "?").trim().split(/\s+/).slice(0,2).map(part => part[0] || "").join("").toUpperCase();

function WorkContactFields({draft, updateDraft}) {
 return <div className="planning-grid two">
  <label className="planning-field">Work phone<input type="tel" maxLength={40} value={draft.workPhone} onChange={event=>updateDraft("workPhone",event.target.value)}/></label>
  <label className="planning-field">Work email<input type="email" maxLength={254} value={draft.workEmail} onChange={event=>updateDraft("workEmail",event.target.value)}/></label>
 </div>;
}

export default function TeamProfileWorkspace({reportProfile,navigate,initialProjectId="",allowedPages=[]}) {
 const confirm = useConfirmation();
 const [profiles,setProfiles] = useState([]);
 const [loading,setLoading] = useState(true);
 const [saving,setSaving] = useState(false);
 const [error,setError] = useState("");
 const [notice,setNotice] = useState("");
 const [query,setQuery] = useState("");
 const [filter,setFilter] = useState("all");
 const [selectedId,setSelectedId] = useState(null);
 const [showAdd,setShowAdd] = useState(false);
 const [editing,setEditing] = useState(false);
 const [editingId,setEditingId] = useState(null);
 const [deleting,setDeleting] = useState(false);
 const [draft,setDraft] = useState(emptyDraft);
 const [certificateUploading,setCertificateUploading] = useState(false);

 const load = async () => {
  setLoading(true); setError("");
  try {
   const response = await fetch("/api/team-profiles");
   const data = await response.json();
   if (!response.ok) throw new Error(data.error || "Could not load team profiles.");
   const rows = data.profiles || [];
   setProfiles(rows);
   setSelectedId(current => rows.some(profile => profile.id === current) ? current : (rows[0]?.id ?? null));
  } catch (err) { setError(err.message); }
  finally { setLoading(false); }
 };
 useEffect(() => { load(); }, []);

 const activeCount = profiles.filter(profile => profile.active).length;
 const filtered = useMemo(() => {
  const term = query.trim().toLowerCase();
  return profiles.filter(profile => {
   const statusMatch = filter === "all" || (filter === "active" ? profile.active : !profile.active);
   const searchable = [profile.display_name,profile.title,profile.level,profile.biography,profile.education,profile.experience,...list(profile.skills_json),...list(profile.certifications_json)].join(" ").toLowerCase();
   return statusMatch && (!term || searchable.includes(term));
  }).sort((a,b) => a.display_name.localeCompare(b.display_name));
 }, [profiles,query,filter]);
 const roleSuggestions = useMemo(() => [...new Map(profiles.map(profile=>String(profile.title||"").trim()).filter(Boolean).map(role=>[role.toLocaleLowerCase(),role])).values()].sort((a,b)=>a.localeCompare(b)),[profiles]);
 const editingProfile = profiles.find(profile => profile.id === editingId) || null;
 const selected = editingProfile || profiles.find(profile => profile.id === selectedId) || filtered[0] || null;
 const editHasChanges = () => Boolean(editingProfile && isTeamProfileDraftDirty(editingProfile,draft));
 const leaveEdit = async () => {
  if (!editing) return true;
  if (editHasChanges() && !await confirm({title:"Discard profile changes?",description:"Unsaved changes to this Team Profile will be lost.",confirmLabel:"Discard changes",intent:"danger"})) return false;
  setEditing(false);setEditingId(null);setDraft(emptyDraft);
  return true;
 };
 const chooseProfile = async profile => {
  if (!profile) return;
  if (editing && profile.id !== editingId && !await leaveEdit()) return;
  setSelectedId(profile.id);
 };
 const toggleAdd = async () => {
  if (!await leaveEdit()) return;
  setShowAdd(value=>!value);setError("");
 };

 const add = async event => {
  event.preventDefault(); if (saving) return;
  setSaving(true); setError(""); setNotice("");
  try {
   const payload = { ...draft, skills:draft.skills.split(/\r?\n/).map(item=>item.trim()).filter(Boolean), certifications:draft.certifications.split(/\r?\n/).map(item=>item.trim()).filter(Boolean) };
   const response = await fetch("/api/team-profiles",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
   const data = await response.json();
   if (!response.ok) throw new Error(data.error || "Could not save team profile.");
   setProfiles(rows => [...rows,data.profile].sort((a,b)=>a.display_name.localeCompare(b.display_name)));
   setSelectedId(data.profile.id); setDraft(emptyDraft); setShowAdd(false);
   setNotice("Member added. The profile is now available for Manload team selection.");
  } catch (err) { setError(err.message); }
  finally { setSaving(false); }
 };
 const startEdit = profile => {
  setDraft(createTeamProfileDraft(profile));
  setEditing(true);setEditingId(profile.id);setSelectedId(profile.id);setShowAdd(false);setError("");setNotice("");
 };
 const saveEdit = async event => {
  event.preventDefault();if(!editingProfile||saving)return;
  setSaving(true);setError("");setNotice("");
  try {
   const target=editingProfile;
   const payload={...draft,skills:draft.skills.split(/\r?\n/).map(item=>item.trim()).filter(Boolean),certifications:draft.certifications.split(/\r?\n/).map(item=>item.trim()).filter(Boolean),active:Boolean(target.active)};
   const response=await fetch("/api/team-profiles/"+target.id,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
   const data=await response.json();if(!response.ok)throw new Error(data.error||"Could not update profile.");
   setProfiles(rows=>rows.map(row=>row.id===target.id?{...data.profile,certificate_images:row.certificate_images||[]}:row));
   setEditing(false);setEditingId(null);setDraft(emptyDraft);setNotice("Team member profile updated successfully.");
  } catch(err){setError(err.message);}
  finally{setSaving(false);}
 };
 const uploadCertificate = async file => {
  if (!file || !selected || certificateUploading) return;
  setCertificateUploading(true); setError(""); setNotice("");
  try {
   if (!file.type.startsWith("image/")) throw new Error("Please choose a certificate image (JPG, PNG or WebP).");
   const bitmap = await createImageBitmap(file);
   const scale = Math.min(1, 2200 / Math.max(bitmap.width, bitmap.height));
   const canvas = document.createElement("canvas");
   canvas.width = Math.max(1, Math.round(bitmap.width * scale));
   canvas.height = Math.max(1, Math.round(bitmap.height * scale));
   const context = canvas.getContext("2d");
   context.fillStyle = "#ffffff"; context.fillRect(0,0,canvas.width,canvas.height);
   context.drawImage(bitmap,0,0,canvas.width,canvas.height); bitmap.close();
   const image = canvas.toDataURL("image/jpeg",0.84);
   const response = await fetch("/api/team-profiles/"+selected.id+"/certificates",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({image,originalName:file.name,title:file.name.replace(/\.[^.]+$/,"")})});
   const data = await response.json();
   if (!response.ok) throw new Error(data.error || "Could not upload certificate image.");
   setNotice("Certificate image uploaded to "+selected.display_name+"'s profile.");
   await load();
  } catch (err) { setError(err.message || "Could not upload certificate image."); }
  finally { setCertificateUploading(false); }
 };
 const deleteCertificate = async certificate => {
  if (!selected || !await confirm({title:"Remove certificate image?",description:"This image will be removed from the team member’s profile.",confirmLabel:"Remove image",intent:"danger"})) return;
  setError(""); setNotice("");
  try {
   const response = await fetch("/api/team-profiles/"+selected.id+"/certificates/"+certificate.id,{method:"DELETE"});
   const data = await response.json();
   if (!response.ok) throw new Error(data.error || "Could not remove certificate image.");
   setProfiles(rows=>rows.map(row=>row.id===selected.id?{...row,certificate_images:(row.certificate_images||[]).filter(item=>item.id!==certificate.id)}:row));
   setNotice("Certificate image removed.");
  } catch (err) { setError(err.message); }
 };
 const toggle = async profile => {
  setError(""); setNotice("");
  try {
   const response = await fetch("/api/team-profiles/"+profile.id,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({
    displayName:profile.display_name,title:profile.title,level:profile.level,biography:profile.biography,education:profile.education,experience:profile.experience,
    languages:list(profile.languages_json),skills:list(profile.skills_json),certifications:list(profile.certifications_json),active:!profile.active
   })});
   const data = await response.json();
   if (!response.ok) throw new Error(data.error || "Could not update profile.");
   setProfiles(rows=>rows.map(row=>row.id===profile.id?{...row,...data.profile}:row));
   setNotice(profile.active ? "Member marked as inactive." : "Team member reactivated.");
  } catch (err) { setError(err.message); }
 };
 const removeProfile = async profile => {
  if (!profile || deleting || !await confirm({title:"Delete Team Profile?",description:`${profile.display_name}’s profile and certificate images will be permanently deleted. Existing project assignments will be kept.`,confirmLabel:"Delete profile",intent:"danger"})) return;
  setDeleting(true); setError(""); setNotice("");
  try {
   const response=await fetch("/api/team-profiles/"+profile.id,{method:"DELETE"});
   const data=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(data.error||"Could not delete team profile.");
   setProfiles(rows=>rows.filter(row=>row.id!==profile.id));
   setSelectedId(null);setEditing(false);setDraft(emptyDraft);
   setNotice("Team Profile and certificate images deleted.");
  } catch(err){setError(err.message);}
  finally{setDeleting(false);}
 };
 const updateDraft = (key,value) => setDraft(current=>{
  if(key!=="title")return {...current,[key]:value};
  const match=profiles.find(p=>p.title.trim().toLowerCase()===value.trim().toLowerCase()&&p.responsibilities);
  const previous=profiles.some(p=>p.title===current.title&&p.responsibilities===current.responsibilities);
  return {...current,title:value,responsibilities:previous||!current.responsibilities?match?.responsibilities||"":current.responsibilities};
 });

 return <section className="module-page team-profile-page">
  <datalist id="team-profile-role-options">{roleSuggestions.map(role=><option key={role} value={role}/>)}</datalist>
  <header className="team-directory-header">
   <div className="team-directory-title">
    <div className="team-directory-icon"><Users size={23}/></div>
    <div><small>RESOURCE MANAGEMENT</small><h2>Team Profile</h2><p>Manage team profiles, education, project experience, skills and certifications for project staffing.</p></div>
   </div>
   <button className="primary-button team-add-trigger" onClick={toggleAdd}>
    {showAdd?<X size={16}/>:<Plus size={16}/>} {showAdd?"Close":"Add member"}
   </button>
  </header>

  <div className="team-stat-strip">
   <div><span>Total members</span><strong>{profiles.length}</strong></div>
   <div><span>Active members</span><strong className="team-stat-active">{activeCount}</strong></div>
   <div><span>Inactive members</span><strong>{profiles.length-activeCount}</strong></div>
   <div className="team-stat-note"><Users size={17}/><span>Profiles are reusable in Manload team planning.</span></div>
  </div>

  {error && <div className="auth-error"><AlertCircle size={15}/>{error}</div>}
  {notice && <div className="project-intake-success"><CheckCircle2 size={15}/>{notice}</div>}

  {showAdd && <section className="panel team-add-panel">
    <div className="panel-heading"><div><h3>Add Team Member</h3><p>Name, Professional Role and Level are required. Add the other details now or fill them in later.</p></div></div>
   <form className="planning-form" onSubmit={add}>
    {reportProfile?.displayName && <button type="button" className="secondary-button" onClick={()=>setDraft(current=>Object.fromEntries(Object.keys(emptyDraft).map(key=>[key,current[key]||reportProfile[{workPhone:"phone",workEmail:"email"}[key]||key]||""]))) }>Fill blank fields from My Profile</button>}
    <div className="planning-grid three">
     <label className="planning-field">Full name<input required maxLength={120} value={draft.displayName} onChange={event=>updateDraft("displayName",event.target.value)} placeholder="Full name"/></label>
     <label className="planning-field">Professional Role<input required list="team-profile-role-options" maxLength={120} value={draft.title} onChange={event=>updateDraft("title",event.target.value)} placeholder="Choose or type a role"/></label>
     <label className="planning-field">Level<input required type="text" inputMode="numeric" pattern="[1-9][0-9]{0,2}" maxLength={3} value={draft.level} onChange={event=>updateDraft("level",event.target.value.replace(/\D/g,""))}/></label>
    </div>
    <WorkContactFields draft={draft} updateDraft={updateDraft}/>
    <label className="planning-field">Roles &amp; Responsibilities<textarea rows={3} maxLength={2000} value={draft.responsibilities} onChange={e=>updateDraft("responsibilities",e.target.value)} placeholder="Responsibilities for this role in the Proposal"/></label>
    <details className="team-add-more" open><summary>Profile details (optional) <span>Profile, educational qualifications, projects experience, skills and certification</span></summary>
     <div className="team-add-more-grid">
      <label className="planning-field">Profile<textarea rows={3} value={draft.biography} onChange={event=>updateDraft("biography",event.target.value)} placeholder="Short professional profile"/></label>
      <label className="planning-field">Educational Qualifications<textarea rows={3} value={draft.education} onChange={event=>updateDraft("education",event.target.value)} placeholder="One qualification per line"/></label>
      <label className="planning-field">Projects Experience<textarea rows={4} value={draft.experience} onChange={event=>updateDraft("experience",event.target.value)} placeholder="Projects and experience, one item per line"/></label>
      <label className="planning-field">Skills<textarea rows={4} value={draft.skills} onChange={event=>updateDraft("skills",event.target.value)} placeholder="One skill per line"/></label>
      <label className="planning-field">Certification<textarea rows={4} value={draft.certifications} onChange={event=>updateDraft("certifications",event.target.value)} placeholder="One certification per line"/></label>
     </div>
    </details>
    <div className="planning-actions"><span>New members can be selected in Manload after saving.</span><button className="primary-button" type="submit" disabled={saving}><Plus size={15}/>{saving?"Saving...":"Save member"}</button></div>
   </form>
  </section>}

  <section className="team-directory-layout">
   <aside className="panel team-member-panel">
    <div className="team-list-heading"><div><h3>Team members</h3><span>{filtered.length} shown · {profiles.length} total</span></div><button className="team-icon-button" title="Refresh members" onClick={load} disabled={loading||editing}><RefreshCw size={15}/></button></div>
    <label className="team-search"><Search size={16}/><input value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search by name, role or skill…"/>{query&&<button onClick={()=>setQuery("")} aria-label="Clear search"><X size={14}/></button>}</label>
    <div className="team-filter-tabs">
     {["all","active","inactive"].map(value=><button key={value} className={filter===value?"active":""} onClick={()=>setFilter(value)}>{value==="all"?"All":value==="active"?"Active":"Inactive"}</button>)}
    </div>
    <div className="team-member-list">
     {loading?<div className="team-list-empty">Loading team members...</div>:filtered.length===0?<div className="team-list-empty"><Users size={23}/><b>No matching members</b><span>Try another name, role or filter.</span></div>:filtered.map(profile=><button key={profile.id} className={"team-member-row"+(selected?.id===profile.id?" selected":"")} onClick={()=>chooseProfile(profile)}>
      <span className="team-avatar">{initials(profile.display_name)}</span>
      <span className="team-member-copy"><b>{profile.display_name}</b><small>{formatProfessionalRole(profile.title,profile.level)}{!profile.level?" · Level required":""}</small><span className={"team-member-status"+(profile.active?"":" inactive")}><i/>{profile.active?"Active":"Inactive"}</span></span>
      <ChevronRight size={16} className="team-row-chevron"/>
     </button>)}
    </div>
   </aside>

   <main className="panel team-profile-view">
    {!selected?<div className="team-profile-empty"><UserRound size={30}/><h3>Select a team member</h3><p>Select a member to review their qualifications and experience.</p></div>:<>
     <div className="team-profile-hero">
      <div className="team-profile-avatar">{initials(selected.display_name)}</div>
      <div className="team-profile-identity"><span className="team-eyebrow">TEAM MEMBER PROFILE</span><h3>{selected.display_name}</h3>{selected.responsibilities&&<p>{selected.responsibilities}</p>}<p>{formatProfessionalRole(selected.title,selected.level)}{!selected.level?" · Level required":""}</p><span className={"team-profile-status"+(selected.active?"":" inactive")}><i/>{selected.active?"Active member":"Inactive member"}</span></div>
      {!editing&&<div className="team-profile-actions"><button className="secondary-button" onClick={()=>startEdit(selected)}><Wrench size={14}/>Edit profile</button><button className="secondary-button team-status-action" onClick={()=>toggle(selected)}><Power size={14}/>{selected.active?"Deactivate":"Activate"}</button><button type="button" className="delete-user-button" onClick={()=>removeProfile(selected)} disabled={deleting}><Trash2 size={14}/>{deleting?"Deleting...":"Delete profile"}</button></div>}
     </div>
     {editing&&<section className="panel team-add-panel team-edit-panel">
      <div className="panel-heading"><div><h3>Edit team member</h3><p>Editing {editingProfile?.display_name}. Changing members will ask before discarding unsaved changes.</p></div></div>
      <form className="planning-form" onSubmit={saveEdit}>
       <div className="planning-grid three">
        <label className="planning-field">Full name<input required maxLength={120} value={draft.displayName} onChange={event=>updateDraft("displayName",event.target.value)}/></label>
        <label className="planning-field">Professional Role<input required list="team-profile-role-options" maxLength={120} value={draft.title} onChange={event=>updateDraft("title",event.target.value)} placeholder="Choose or type a role"/></label>
        <label className="planning-field">Level<input required type="text" inputMode="numeric" pattern="[1-9][0-9]{0,2}" maxLength={3} value={draft.level} onChange={event=>updateDraft("level",event.target.value.replace(/\D/g,""))}/></label>
       </div>
       <WorkContactFields draft={draft} updateDraft={updateDraft}/>
    <label className="planning-field">Roles &amp; Responsibilities<textarea rows={3} maxLength={2000} value={draft.responsibilities} onChange={e=>updateDraft("responsibilities",e.target.value)} placeholder="Responsibilities for this role in the Proposal"/></label>
       <div className="team-add-more-grid">
        <label className="planning-field">Profile<textarea rows={3} value={draft.biography} onChange={event=>updateDraft("biography",event.target.value)}/></label>
        <label className="planning-field">Educational Qualifications<textarea rows={3} value={draft.education} onChange={event=>updateDraft("education",event.target.value)}/></label>
        <label className="planning-field">Projects Experience<textarea rows={4} value={draft.experience} onChange={event=>updateDraft("experience",event.target.value)}/></label>
        <label className="planning-field">Skills<textarea rows={4} value={draft.skills} onChange={event=>updateDraft("skills",event.target.value)}/></label>
        <label className="planning-field">Certification<textarea rows={4} value={draft.certifications} onChange={event=>updateDraft("certifications",event.target.value)}/></label>
       </div>
       <div className="planning-actions"><button type="button" className="secondary-button" onClick={()=>{setEditing(false);setEditingId(null);setDraft(emptyDraft);}}>Cancel</button><button className="primary-button" type="submit" disabled={saving}><CheckCircle2 size={15}/>{saving?"Saving...":"Save changes"}</button></div>
      </form>
     </section>}
     {!editing&&<div className="team-profile-sections">
      <section className="team-info-card"><div className="team-info-heading"><UserRound size={17}/><h4>Work contact</h4></div><p>Phone · {selected.work_phone||"Not provided"}</p><p>Email · {selected.work_email||"Not provided"}</p></section>
      {selected.biography&&<section className="team-info-card team-profile-about-card"><div className="team-info-heading"><UserRound size={17}/><h4>Profile</h4></div><p className="team-preline">{selected.biography}</p></section>}
      <section className="team-info-card"><div className="team-info-heading"><GraduationCap size={17}/><h4>Educational Qualifications</h4></div>{selected.education?<p className="team-preline">{selected.education}</p>:<p className="team-no-data">No education details added.</p>}</section>
      <section className="team-info-card"><div className="team-info-heading"><BriefcaseBusiness size={17}/><h4>Projects Experience</h4></div>{selected.experience?<p className="team-preline">{selected.experience}</p>:<p className="team-no-data">No project experience added.</p>}</section>
      <section className="team-info-card"><div className="team-info-heading"><Wrench size={17}/><h4>Skills</h4><span>{list(selected.skills_json).length}</span></div>{list(selected.skills_json).length?<div className="team-chip-list">{list(selected.skills_json).map((item,index)=><span key={index}>{item}</span>)}</div>:<p className="team-no-data">No skills added.</p>}</section>
      <section className="team-info-card"><div className="team-info-heading"><Award size={17}/><h4>Certification</h4><span>{list(selected.certifications_json).length}</span></div>{list(selected.certifications_json).length?<ul className="team-cert-list">{list(selected.certifications_json).map((item,index)=><li key={index}>{item}</li>)}</ul>:<p className="team-no-data">No certifications added.</p>}</section>
     </div>}
     {!editing&&<section className="team-cert-gallery">
      <div className="team-cert-gallery-heading"><div><span className="team-eyebrow">PROFESSIONAL CREDENTIALS</span><h4>Certification Evidence</h4><p>Maintain supporting certificate images for verified qualifications and Team Profile exports.</p></div>
       <label className="secondary-button team-cert-upload"><ImagePlus size={15}/>{certificateUploading?"Uploading...":"Add certificate"}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={certificateUploading} onChange={event=>{const file=event.target.files?.[0];if(file)uploadCertificate(file);event.target.value="";}}/></label>
      </div>
      {(selected.certificate_images||[]).length===0?<div className="team-cert-empty"><FileImage size={22}/><span>No certificate images yet</span><small>Add JPG, PNG or WebP images. They will appear here in this profile.</small></div>:<div className="team-cert-image-grid">
       {(selected.certificate_images||[]).map(certificate=><article className="team-cert-image-card" key={certificate.id}>
        <a href={"/api/team-profiles/"+selected.id+"/certificates/"+certificate.id+"/image"} target="_blank" rel="noreferrer" title="Open full-size certificate"><img src={"/api/team-profiles/"+selected.id+"/certificates/"+certificate.id+"/image"} alt={certificate.title||"Certificate"} loading="lazy"/></a>
        <div><b>{certificate.title||certificate.original_name}</b><small>{certificate.original_name}</small></div>
        <button type="button" className="team-cert-remove" title="Remove certificate image" onClick={()=>deleteCertificate(certificate)}><Trash2 size={14}/></button>
       </article>)}
      </div>}
     </section>}
     {!editing&&<div className="team-profile-footer"><span><CheckCircle2 size={14}/> Profile details are used for team planning.</span><span>Member ID · {selected.id}</span></div>}
    </>}
   </main>
  </section>
 </section>;
}
