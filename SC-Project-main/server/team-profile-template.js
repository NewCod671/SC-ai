import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import JSZip from "jszip";
import {DOMParser,XMLSerializer} from "@xmldom/xmldom";
import {imageSize} from "image-size";
import {detachProposalTemplate} from "./proposal-template.js";
import {proposalPages} from "./proposal-pagination.js";
import {assertProposalDocumentStructure} from "./manload-proposal.js";
import {resolveWorkspaceTemplate} from "./template-paths.js";
const TEMPLATE=resolveWorkspaceTemplate("3. SC202512-03-ECQSG-Team Profile-V3.0.docx");
const W="http://schemas.openxmlformats.org/wordprocessingml/2006/main", R="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WP="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing", A="http://schemas.openxmlformats.org/drawingml/2006/main", PIC="http://schemas.openxmlformats.org/drawingml/2006/picture";
const all=(n,t)=>Array.from(n.getElementsByTagName(t)),elements=n=>Array.from(n.childNodes).filter(x=>x.nodeType===1),remove=n=>n.parentNode?.removeChild(n);
const txt=n=>all(n,"w:t").map(t=>t.textContent).join("");
const norm=s=>String(s||"").replace(/\s+/g," ").trim();
const list=v=>Array.isArray(v)?v.join("\n"):String(v||"");
const sectionNames=["Profile","Educational Qualifications","Projects Experience","Skills","Certification"];
const parser=new DOMParser(),serializer=new XMLSerializer();
export async function exportTeamProfileTemplate(data){
  const zip=await JSZip.loadAsync(await fs.readFile(TEMPLATE));
  const parse=async p=>parser.parseFromString(await zip.file(p).async("string"),"application/xml");
  const save=(p,d)=>zip.file(p,serializer.serializeToString(d));
  const doc=await parse("word/document.xml"),body=all(doc,"w:body")[0],blocks=elements(body),rels=await parse("word/_rels/document.xml.rels");
  const relation=id=>elements(rels.documentElement).find(r=>r.getAttribute("Id")===id);
  const images=n=>all(n,"a:blip").map(b=>({b,id:b.getAttribute("r:embed"),target:relation(b.getAttribute("r:embed"))?.getAttribute("Target")}));
  const make=(name,ns=W)=>doc.createElementNS(ns,name);
  function replaceText(p,value){
    const ts=all(p,"w:t");if(!ts.length)return;
    ts[0].textContent=String(value??"");ts[0].setAttribute("xml:space","preserve");for(const t of ts.slice(1))t.textContent="";
  }
  function para(source,value){
    const p=source.cloneNode(true);const prop=all(p,"w:pPr")[0]?.cloneNode(true),rp=all(p,"w:r").map(r=>all(r,"w:rPr")[0]).find(Boolean)?.cloneNode(true);
    for(const c of elements(p))remove(c);if(prop)p.appendChild(prop);const r=make("w:r");if(rp)r.appendChild(rp);
    const t=make("w:t");t.setAttribute("xml:space","preserve");t.textContent=String(value);r.appendChild(t);p.appendChild(r);return p;
  }
  const starts=blocks.map((b,i)=>/^A\d+\s*:\s*PROFILE OF /i.test(txt(b).trim())&&b.nodeName==="w:p"?i:-1).filter(i=>i>=0);
  if(starts.length!==7||blocks.at(-1).nodeName!=="w:sectPr")throw Error("Team Profile reference layout changed; review the template map.");
  const originals=starts.map((start,i)=>{
    const rows=blocks.slice(start,starts[i+1]??blocks.length-1);const heading=txt(rows[0]);
    const name=heading.replace(/^A\d+\s*:\s*PROFILE OF /i,"").split(/\s*[–—]\s*/)[0].trim();
    const sections={};let key="";
    for(const p of rows.slice(1)){const t=txt(p).trim();if(sectionNames.includes(t)){key=t;sections[key]=[];}else if(t&&key)sections[key].push(t);}
    return {name,rows,sections,certs:rows.flatMap(images)};
  });
  const project=data.project,plan=data.plan||{},members=data.team||[];
  if(!members.length)throw Error("Select project team members in Manload first.");
  if(new Set(members.map(m=>norm(m.display_name).toLowerCase())).size!==members.length)throw Error("A team member is listed more than once.");
  const cover=blocks[8];
  const customer=plan.manload_customer_name||project.client||"[TO BE CONFIRMED]";
  const code=plan.manload_project_code||project.project_code||project.id;
  const service=plan.manload_service_name||data.brief?.service_name||project.name;
  const date=new Date().toLocaleDateString("en-GB",{timeZone:"Asia/Bangkok",day:"numeric",month:"long",year:"numeric"});
  for(const p of all(cover,"w:p")){
    const t=txt(p).trim();
    if(/^FOR Empyrion Digital$/i.test(t))replaceText(p,"FOR "+customer);
    else if(/^SC202512-03-ECQSG-Team Profile$/i.test(t))replaceText(p,code+"-Team Profile");
    else if(t==="ISO/IEC 27001:2022 Implement and Certificate")replaceText(p,service);
    else if(/^Versions 3$/i.test(t))replaceText(p,"Versions "+(plan.proposal_revision||"1.0"));
    else if(/^Date: 9 April 2026$/i.test(t))replaceText(p,"Date: "+date);
    else if(t==="Nutchaya Aiempai")replaceText(p,plan.prepared_by||"[TO BE CONFIRMED]");
  }
  // Drop the sample body, then append only the selected profiles.
  const end=blocks.at(-1);
  for(const b of blocks.slice(starts[0],-1))remove(b);
  let imageId=1000,relId=1000;
  const relNs=rels.documentElement.namespaceURI;
  async function addImage(bytes,name){
    const size=imageSize(bytes),ext=size.type==="png"?"png":"jpeg";
    if(!["png","jpg","jpeg"].includes(size.type))throw Error("Unsupported certificate image: "+name);
    const id="rId"+(++relId),target="media/team-profile-"+relId+"."+ext;
    const r=rels.createElementNS(relNs,"Relationship");r.setAttribute("Id",id);r.setAttribute("Type",R+"/image");r.setAttribute("Target",target);rels.documentElement.appendChild(r);zip.file("word/"+target,bytes);
    return {id,size};
  }
  function setBookmark(p,id,name){
    for(const t of ["w:bookmarkStart","w:bookmarkEnd"])for(const n of all(p,t))remove(n);
    const a=make("w:bookmarkStart"),b=make("w:bookmarkEnd");a.setAttributeNS(W,"w:id",String(id));a.setAttributeNS(W,"w:name",name);b.setAttributeNS(W,"w:id",String(id));
    const first=elements(p).find(n=>n.nodeName!=="w:pPr");p.insertBefore(a,first||null);p.appendChild(b);
  }
  function pageBreak(){const p=make("w:p"),r=make("w:r"),br=make("w:br");br.setAttributeNS(W,"w:type","page");r.appendChild(br);p.appendChild(r);return p;}
  async function inlineCertificate(cert){
    const {id,size}=await addImage(cert.bytes,cert.title||"Certificate");const scale=Math.min(5300000/size.width,6500000/size.height),cx=Math.round(size.width*scale),cy=Math.round(size.height*scale);
    const xml='<w:p xmlns:w="'+W+'" xmlns:r="'+R+'" xmlns:wp="'+WP+'" xmlns:a="'+A+'" xmlns:pic="'+PIC+'"><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="'+cx+'" cy="'+cy+'"/><wp:docPr id="'+(++imageId)+'" name="Certificate"/><a:graphic><a:graphicData uri="'+PIC+'"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="Certificate"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="'+id+'"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="'+cx+'" cy="'+cy+'"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
    return doc.importNode(parser.parseFromString(xml,"application/xml").documentElement,true);
  }
  const entries=[];
  for(const [i,m] of members.entries()){
    const displayRole=String(m.role_title||"").replace(/\s+Level\s+\d+\b/ig,"").trim();
    const title="A"+(i+1)+": PROFILE OF "+m.display_name.toUpperCase()+" – "+displayRole.toUpperCase();
    const anchor="_TeamProfile"+(i+1),orig=originals.find(x=>norm(x.name).toLowerCase()===norm(m.display_name).toLowerCase());
    const fields={"Profile":m.biography,"Educational Qualifications":m.education,"Projects Experience":m.experience,"Skills":list(m.skills),"Certification":m.qualifications};
    const certs=m.certificates||[];
    const sameText=orig&&sectionNames.every(k=>norm(fields[k])===norm((orig.sections[k]||[]).join("\n")).replace(/^[-]$/,""));// retain the full original styling for unchanged records
    const byName=new Map(certs.map(c=>[c.original_name,c]));
    const sameImages=orig&&orig.certs.length===certs.length&&orig.certs.every(c=>byName.has(path.basename(c.target||"")));
    let rows;
    if(sameText&&sameImages){
      rows=orig.rows.map(r=>r.cloneNode(true));
      // Existing certificate files are the source of truth; keep the original positioning.
      for(const row of rows)for(const item of images(row)){
        const c=byName.get(path.basename(item.target));const {id}=await addImage(c.bytes,c.title||"Certificate");item.b.setAttributeNS(R,"r:embed",id);
      }
      // Only remove a trailing standalone page break, not any certificate drawing.
      while(rows.length>1&&!txt(rows.at(-1)).trim()&&!all(rows.at(-1),"w:drawing").length&&all(rows.at(-1),"w:br").some(b=>b.getAttribute("w:type")==="page"))rows.pop();
      for(const row of rows)for(const tag of ["w:bookmarkStart","w:bookmarkEnd"])for(const b of all(row,tag))remove(b);
      replaceText(rows[0],title);
    }else{
      rows=[para(blocks[16],title)];
      for(const [k,v] of Object.entries(fields)){
        if(!norm(v)&&k==="Projects Experience")continue;
        const source=blocks[{Profile:17,"Educational Qualifications":21,"Projects Experience":307,Skills:27,Certification:33}[k]];
        rows.push(para(source,k),para(blocks[18],""));
        const values=String(v||"-").split(/\r?\n/).filter(s=>s.trim());
        for(const value of values)rows.push(para(k==="Profile"?blocks[19]:blocks[23],value));
        rows.push(para(blocks[20],""));
      }
      for(const cert of certs){rows.push(pageBreak(),await inlineCertificate(cert));}
    }
    if(i)body.insertBefore(pageBreak(),end);
    setBookmark(rows[0],1000+i,anchor);
    for(const row of rows)body.insertBefore(row,end);
    entries.push({title,anchor});
  }
  // Reuse the original TOC paragraph styles and page fields, without clickable links.
  const toc=blocks[10],links=all(toc,"w:hyperlink"),base=links[1].parentNode.cloneNode(true),container=links[0].parentNode.parentNode;
  for(const l of links.slice(1))remove(l.parentNode);
  for(const p of elements(container))if(p.nodeName==="w:p"&&!txt(p).trim()&&!all(p,"w:bookmarkStart").length&&!all(p,"w:bookmarkEnd").length)remove(p);
  const refLinks=[links[0]],pageNodes=[];
  for(const e of entries){
    const p=base.cloneNode(true),link=all(p,"w:hyperlink")[0];link.setAttributeNS(W,"w:anchor",e.anchor);
    // Keep the source TOC's black, non-underlined member labels instead of
    // Word's default blue Hyperlink character style.
    const titleRun=all(link,"w:r").find(run=>all(run,"w:t").some(node=>node.textContent));
    if(titleRun){
      let properties=all(titleRun,"w:rPr")[0];
      if(!properties){properties=make("w:rPr");titleRun.insertBefore(properties,elements(titleRun)[0]||null);}
      let color=all(properties,"w:color")[0];if(!color){color=make("w:color");properties.appendChild(color);}
      color.setAttributeNS(W,"w:val","000000");color.removeAttributeNS(W,"themeColor");
      let underline=all(properties,"w:u")[0];if(!underline){underline=make("w:u");properties.appendChild(underline);}
      underline.setAttributeNS(W,"w:val","none");
    }
    for(const instr of all(link,"w:instrText"))instr.textContent=" PAGEREF "+e.anchor+" ";
    const texts=all(link,"w:t"),last=texts.at(-1);texts[0].textContent=e.title;for(const t of texts.slice(1,-1))t.textContent="";last.textContent="";container.appendChild(p);refLinks.push(link);
  }
  for(const link of refLinks){
    const ts=all(link,"w:t"),n=ts.at(-1);n.textContent="";
    // The source template marks the whole PAGEREF field as web-hidden. That
    // also hides its visible result in exported Word/PDF files once the
    // hyperlink wrapper is removed, so clear it from the entire field.
    for(const hidden of all(link,"w:webHidden"))remove(hidden);
    pageNodes.push(n);
  }
  // Keep local PAGEREF fields so Word can refresh pagination after edits.
  // Drop the outer TOC field only: rebuilding it would also restore the sample entries.
  for(const tag of ["w:fldChar","w:instrText"])for(const x of all(toc,tag)){
    let parent=x.parentNode;while(parent&&parent!==toc&&parent.nodeName!=="w:hyperlink")parent=parent.parentNode;
    if(parent?.nodeName!=="w:hyperlink")remove(x);
  }
  for(const instr of all(toc,"w:instrText"))instr.textContent=instr.textContent.replace(/\\h/g,"");
  for(const link of all(toc,"w:hyperlink")){
    const titleRun=all(link,"w:r").find(run=>all(run,"w:t").some(node=>node.textContent));
    if(!titleRun)continue;
    let properties=all(titleRun,"w:rPr")[0];if(!properties){properties=make("w:rPr");titleRun.insertBefore(properties,elements(titleRun)[0]||null);}
    const style=all(properties,"w:rStyle")[0];if(style)remove(style);
    let color=all(properties,"w:color")[0];if(!color){color=make("w:color");properties.appendChild(color);}color.setAttributeNS(W,"w:val","000000");color.removeAttributeNS(W,"themeColor");
    let underline=all(properties,"w:u")[0];if(!underline){underline=make("w:u");properties.appendChild(underline);}underline.setAttributeNS(W,"w:val","none");
  }
  // Flatten the TOC links to plain text while keeping their PAGE fields and formatting.
  for(const link of all(toc,"w:hyperlink").reverse()){
    const parent=link.parentNode;
    while(link.firstChild)parent.insertBefore(link.firstChild,link);
    remove(link);
  }
  // Remove orphaned source bookmarks; preserve TOC heading bookmarks.
  const startsMap=new Map(all(body,"w:bookmarkStart").map(n=>[n.getAttribute("w:id"),n]));
  const endsMap=new Map(all(body,"w:bookmarkEnd").map(n=>[n.getAttribute("w:id"),n]));
  for(const [id,a] of startsMap)if(!endsMap.has(id))remove(a);
  for(const [id,b] of endsMap)if(!startsMap.has(id))remove(b);
  for(const p of all(body,"w:p")){p.removeAttribute("w14:paraId");p.removeAttribute("w14:textId");}
  assertProposalDocumentStructure(doc);
  // Remove unselected images and the original document's custom metadata.
  // All relationship-namespace attributes, including legacy VML cover/background images.
  const used=new Set();
  for(const el of [doc.documentElement,...all(doc,"*")])for(const a of Array.from(el.attributes||[]))if(a.namespaceURI===R)used.add(a.value);
  for(const b of all(doc,"w:dataBinding"))remove(b);
  for(const r of elements(rels.documentElement)){
    const type=r.getAttribute("Type"),id=r.getAttribute("Id");
    if(type.endsWith("/image")&&!used.has(id)||type.endsWith("/customXml"))remove(r);
  }
  for(const id of used)if(!relation(id))throw Error("Unresolved Team Profile relationship: "+id);
  save("word/_rels/document.xml.rels",rels);
  const retainedMedia=new Set(elements(rels.documentElement).filter(r=>r.getAttribute("Type").endsWith("/image")).map(r=>"word/"+r.getAttribute("Target")));
  for(const p of Object.keys(zip.files).filter(n=>/^word\/_rels\/(header|footer)\d+\.xml\.rels$/.test(n))){
    for(const r of elements((await parse(p)).documentElement))if(r.getAttribute("Type").endsWith("/image"))retainedMedia.add("word/"+r.getAttribute("Target"));
  }
  for(const n of Object.keys(zip.files))if(n.startsWith("word/media/")&&!zip.files[n].dir&&!retainedMedia.has(n)||n.startsWith("customXml/"))zip.remove(n);
  const ct=await parse("[Content_Types].xml");
  for(const n of elements(ct.documentElement))if(n.nodeName==="Override"&&!zip.file(n.getAttribute("PartName").slice(1)))remove(n);
  save("[Content_Types].xml",ct);
  const core=await parse("docProps/core.xml");for(const n of elements(core.documentElement)){if(n.localName==="title")n.textContent="Team Profile - "+code;else if(["subject","description","keywords","lastModifiedBy","creator"].includes(n.localName))n.textContent="SC Control Center";}save("docProps/core.xml",core);
  // Do not retain thumbnail preview of the old customer cover.
  const rootRels=await parse("_rels/.rels");for(const r of elements(rootRels.documentElement))if(r.getAttribute("Type").endsWith("/thumbnail")){zip.remove(r.getAttribute("Target"));remove(r);}save("_rels/.rels",rootRels);
  save("word/document.xml",doc);await detachProposalTemplate(zip);
  const pack=()=>zip.generateAsync({type:"nodebuffer",compression:"DEFLATE"});
  const first=await pack(),pages=await proposalPages(first,["SECURITY COMPLIANCE",...entries.map(e=>e.title)]);
  // proposalPages matches exact normalized lines; leave an unverified page blank.
  pages.forEach((p,i)=>{if(p&&pageNodes[i])pageNodes[i].textContent=String(p);});
  save("word/document.xml",doc);return pack();
}
