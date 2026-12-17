import {isWorkday} from "../shared/work-calendar.js";
import fs from "node:fs/promises";
import {fileURLToPath} from "node:url";
import JSZip from "jszip";
import {DOMParser,XMLSerializer} from "@xmldom/xmldom";
import {workingDaysBetween} from "./planning-data.js";
import {resolveWorkspaceTemplate} from "./template-paths.js";
const template=resolveWorkspaceTemplate("2.3 SC202512-03-ECQSG-Timeline-V1.0.xlsx");
const ns="http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const DAY=86400000,EPOCH=Date.UTC(1899,11,30);
const serial=d=>d&&/^\d{4}-\d{2}-\d{2}$/.test(d)?(Date.parse(d+"T00:00:00Z")-EPOCH)/DAY:null;
const weekday=n=>isWorkday(EPOCH+n*DAY);
const next=n=>{do{n++;}while(!weekday(n));return n;};
const advance=(n,count)=>{for(let i=0;i<count;i++)n=next(n);return n;};
const col=n=>{let s="";while(n){n--;s=String.fromCharCode(65+n%26)+s;n=Math.floor(n/26);}return s;};
const all=(n,t)=>Array.from(n.getElementsByTagName(t));
const children=n=>Array.from(n.childNodes).filter(x=>x.nodeType===1);
const remove=n=>n.parentNode.removeChild(n);
const parser=new DOMParser(), serializer=new XMLSerializer();
export async function exportTimelineTemplate(data){
  const zip=await JSZip.loadAsync(await fs.readFile(template));
  const xml=async p=>parser.parseFromString(await zip.file(p).async("string"),"application/xml");
  const save=(p,d)=>zip.file(p,serializer.serializeToString(d));
  const p="xl/worksheets/sheet4.xml",sheet=await xml(p),wb=await xml("xl/workbook.xml");
  const root=sheet.documentElement,make=t=>sheet.createElementNS(ns,t);
  const ss=await xml("xl/sharedStrings.xml");
  const strings=all(ss,"si").map(si=>all(si,"t").map(t=>t.textContent).join(""));
  const rowData=all(sheet,"sheetData")[0];
  const old=new Map(all(rowData,"row").map(r=>[Number(r.getAttribute("r")),r.cloneNode(true)]));
  function put(c,value,formula=null){
    for(const child of children(c))remove(child);
    c.removeAttribute("t");
    if(formula){const f=make("f");f.textContent=formula;c.appendChild(f);}
    if(typeof value==="number"&&Number.isFinite(value)){const v=make("v");v.textContent=String(value);c.appendChild(v);}
    else if(formula){c.setAttribute("t","str");const v=make("v");v.textContent=value??"";c.appendChild(v);}
    else if(value!==null&&value!==undefined&&value!==""){c.setAttribute("t","inlineStr");const is=make("is"),t=make("t");t.setAttribute("xml:space","preserve");t.textContent=String(value);is.appendChild(t);c.appendChild(is);}
  }
  function cell(row,letter){const addr=letter+row.getAttribute("r");let c=children(row).find(c=>c.getAttribute("r")===addr);if(!c){c=make("c");c.setAttribute("r",addr);const rank=s=>[...s].reduce((n,x)=>n*26+x.charCodeAt(0)-64,0);const after=children(row).find(x=>rank(x.getAttribute("r").replace(/\d/g,""))>rank(letter));row.insertBefore(c,after||null);}return c;}
  function cloneRow(source,n){const r=old.get(source).cloneNode(true);r.setAttribute("r",String(n));for(const c of children(r)){const a=c.getAttribute("r");c.setAttribute("r",a.replace(/\d+$/,String(n)));if(c.getAttribute("t")==="s"){const v=all(c,"v")[0];put(c,strings[Number(v?.textContent)]||"");}}return r;}
  for(const r of children(rowData))remove(r);
  const header=new Map();for(let n=1;n<=7;n++){if(!old.has(n))continue;const r=cloneRow(n,n);header.set(n,r);rowData.appendChild(r);}
  const tasks=data.phases||[],groups=[...(data.sections||[])];
  if(tasks.some(t=>!groups.some(s=>s.id===t.section_id)))groups.push({id:null,section_name:"Other activities"});
  const customer=data.plan.manload_customer_name||data.project.client||"",code=data.plan.manload_project_code||data.project.project_code||data.project.id||"";
  const service=data.plan.manload_service_name||data.brief?.service_name||data.project.name||"";
  const validDates=tasks.map(t=>serial(t.start_date)).filter(Number.isFinite);
  const start=validDates.length?Math.min(...validDates):null;
  const latest=tasks.map(t=>serial(t.end_date)).filter(Number.isFinite);
  const end=latest.length?Math.max(...latest):null;
  put(cell(header.get(2),"B"),"                  PROJECT TIMELINE: "+service);
  put(cell(header.get(3),"D"),start);
  put(cell(header.get(3),"E"),customer+" | "+code);
  put(cell(header.get(4),"D"),0);
  put(cell(header.get(6),"A"),"");
  // The source sheet hides its old calendar columns (H:JH). Rebase the
  // visible calendar to H, showing whole months covering every saved activity
  // and the planned phase end, with the original visible day-column width.
  const firstMonth=start===null?null:new Date(EPOCH+start*DAY);
  const calendarStart=firstMonth===null?null:(Date.UTC(firstMonth.getUTCFullYear(),firstMonth.getUTCMonth(),1)-EPOCH)/DAY;
  const phaseEnds=groups.map(g=>{
    const starts=tasks.filter(t=>t.section_id===g.id).map(t=>serial(t.start_date)).filter(Number.isFinite);
    return starts.length&&Number(g.duration_days)>0?advance(Math.min(...starts),Math.ceil(Number(g.duration_days))-1):null;
  }).filter(Number.isFinite);
  const lastDate=end===null?null:Math.max(end,...phaseEnds);
  const lastMonth=lastDate===null?null:new Date(EPOCH+lastDate*DAY);
  const calendarEnd=lastMonth===null?null:(Date.UTC(lastMonth.getUTCFullYear(),lastMonth.getUTCMonth()+1,0)-EPOCH)/DAY;
  // Keep Excel recalculation on the same calendar as the saved preview.
  const holidays=[];
  let visible=7;
  if(calendarStart!==null&&calendarEnd!==null){
    for(let d=calendarStart;d<=calendarEnd;d++){
      if(weekday(d))visible++;
      else if(![0,6].includes(new Date(EPOCH+d*DAY).getUTCDay()))holidays.push(d);
    }
  }else visible=7+131;
  const exceptions=holidays.length?",{"+holidays.join(",")+"}":"";
  const width=Math.max(399,visible);
  if(width>2000)throw Error("Timeline is too long for a single reference worksheet.");
  const lastCol=col(width),visibleCol=col(visible);
  const cols=all(sheet,"cols")[0];
  for(const c of children(cols)){
    const index=Number(c.getAttribute("min"));
    if(index>=8)remove(c);
    // The original start-date width clips two-digit dates in native Excel.
    else if(index===5||index===6)c.setAttribute("width","22");
  }
  function columnRange(min,max,hidden=false){
    if(max<min)return;
    const c=make("col");for(const [k,v] of Object.entries({min,max,width:"1.77734375",style:"2",customWidth:"1"}))c.setAttribute(k,String(v));
    if(hidden)c.setAttribute("hidden","1");
    cols.appendChild(c);
  }
  columnRange(8,visible);columnRange(visible+1,width,true);
  const rest=make("col");rest.setAttribute("min",String(width+1));rest.setAttribute("max","16384");rest.setAttribute("width","8.88671875");rest.setAttribute("style","2");cols.appendChild(rest);
  const dates=[];let d=calendarStart;
  if(d!==null&&!weekday(d))while(!weekday(d))d++;
  const monthGroups=[];
  for(let i=8;i<=width;i++){
    const c=col(i),prev=col(i-1),v=d;
    dates.push(v);
    const dateCell=cell(header.get(6),c),dayCell=cell(header.get(7),c),monthCell=cell(header.get(5),c);
    dateCell.setAttribute("s",i===8?"73":"82");dayCell.setAttribute("s",i===8?"59":"30");
    put(dateCell,v,i===8?`IF(Project_Start="","",WORKDAY(DATE(YEAR(Project_Start),MONTH(Project_Start),1)-1,Scrolling_Increment+1${exceptions}))`:`IF(${prev}6="","",WORKDAY(${prev}6,1${exceptions}))`);
    put(dayCell,v===null?"":new Date(EPOCH+v*DAY).toLocaleDateString("en-US",{weekday:"short",timeZone:"UTC"}).slice(0,1),`IF(${c}6="","",LEFT(TEXT(${c}6,"ddd"),1))`);
    put(monthCell,null);
    const month=v===null?"":new Date(EPOCH+v*DAY).toISOString().slice(0,7);
    if(!monthGroups.length||monthGroups.at(-1).month!==month||i===visible+1)monthGroups.push({month,first:i,last:i});
    else monthGroups.at(-1).last=i;
    if(d!==null)d=next(d);
  }
  const merges=all(sheet,"mergeCells")[0];for(const m of children(merges))remove(m);
  const merge=ref=>{const m=make("mergeCell");m.setAttribute("ref",ref);merges.appendChild(m);};
  merge("A6:G6");
  for(const [i,m] of monthGroups.entries()){
    const letter=col(m.first),c=cell(header.get(5),letter);
    for(let j=m.first;j<=m.last;j++)cell(header.get(5),col(j)).setAttribute("s",m.first===m.last?"143":j===m.first?"140":j===m.last?"142":"141");
    if(m.month){const monthText=new Date(m.month+"-01T00:00:00Z").toLocaleDateString("en-US",{month:"long",timeZone:"UTC"});put(c,monthText,`IF(${letter}6="","",TEXT(${letter}6,"mmmm"))`);}
    if(m.last>m.first)merge(letter+"5:"+col(m.last)+"5");
  }
  merges.setAttribute("count",String(children(merges).length));
  // Match the original visible calendar grid: solid outside frame,
  // dashed month separators, white cells, identical grey month headers.
  const monthEnds=new Set(monthGroups.map(m=>m.last));
  const barStyle=(i,last=false)=>i===8?(last?"62":"61"):i===visible||i===width?(last?"105":"109"):monthEnds.has(i)?(last?"64":"35"):(last?"63":"86");
  for(let i=8;i<=width;i++)cell(header.get(2),col(i)).setAttribute("s","29");
  let n=8;
  function scheduleRow(kind,values,from,to,duration){
    const source=kind==="phase"?([8,12,16,23].includes(n)?n:8):([9,10,11,13,14,15,17,18,19,20,21,22,24,25,26].includes(n)?n:9);
    const r=cloneRow(source,n),num=n++;
    const f=Number.isFinite(from)?from:null,e=Number.isFinite(to)?to:null;
    for(const [i,v] of values.entries())put(cell(r,col(i+1)),v);
    put(cell(r,"E"),f);put(cell(r,"G"),duration);
    const useFormula=f!==null&&e!==null&&duration>0&&weekday(f)&&weekday(e)&&advance(f,duration-1)===e;
    put(cell(r,"F"),e,(useFormula||f===null||e===null)?`IF(OR(E${num}="",G${num}=""),"",WORKDAY(E${num},G${num}-1${exceptions}))`:null);
    for(let i=8;i<=width;i++){const c=cell(r,col(i));c.setAttribute("s",barStyle(i));put(c,null);}
    rowData.appendChild(r);
  }
  for(const g of groups){
    const list=tasks.filter(t=>g.id===null?!data.sections?.some(s=>s.id===t.section_id):g.id===t.section_id);
    if(!list.length)continue;
    const starts=list.map(t=>serial(t.start_date)).filter(Number.isFinite),ends=list.map(t=>serial(t.end_date)).filter(Number.isFinite);
    const from=starts.length?Math.min(...starts):null;
    const dur=Number(g.duration_days)||null;
    const to=from!==null&&dur>0?advance(from,Math.ceil(dur)-1):ends.length?Math.max(...ends):null;
    scheduleRow("phase",["",g.section_name,"","Duration"],from,to,dur);
    for(const t of list)scheduleRow("task",[t.phase_code,t.phase_name,t.relevant_departments||"","On Plan"],serial(t.start_date),serial(t.end_date),workingDaysBetween(t.start_date,t.end_date));
  }
  const last=n-1;
  if(last>=8){const r=children(rowData).at(-1);for(let i=8;i<=width;i++)cell(r,col(i)).setAttribute("s",barStyle(i,true));}
  const empty=cloneRow(27,n++);for(const c of children(empty))put(c,null);rowData.appendChild(empty);
  const remark=cloneRow(28,n),remarkCell=cell(remark,"A");
  // Retain the original two rich-text runs; replace only the customer-specific sentence.
  const remarkText=all(ss,"si")[71];
  const rich=make("is");
  for(const run of children(remarkText))rich.appendChild(sheet.importNode(run,true));
  all(rich,"t")[1].textContent=" This timeline is tentative and subject to change as appropriate.";
  for(const c of children(remarkCell))remove(c);
  remarkCell.setAttribute("t","inlineStr");remarkCell.appendChild(rich);
  rowData.appendChild(remark);
  all(sheet,"dimension")[0].setAttribute("ref","A1:"+lastCol+n);
  for(const c of all(sheet,"conditionalFormatting"))remove(c);
  const cf=make("conditionalFormatting");cf.setAttribute("sqref","H8:"+lastCol+last);
  for(const [i,label,dxf] of [[1,"Duration",32],[2,"On Plan",31]]){
    const rule=make("cfRule");rule.setAttribute("type","expression");rule.setAttribute("priority",String(i));rule.setAttribute("dxfId",String(dxf));
    const f=make("formula");f.textContent=`AND($D8="${label}",ISNUMBER(H$6),ISNUMBER($E8),ISNUMBER($F8),H$6>=$E8,H$6<=$F8)`;rule.appendChild(f);cf.appendChild(rule);
  }
  root.insertBefore(cf,all(sheet,"dataValidations")[0]||all(sheet,"printOptions")[0]);
  // The source green differential style also has an empty border element.
  // Keep the exact original green fill, but do not override month borders.
  const styles=await xml("xl/styles.xml");
  const dxfs=all(styles,"dxfs")[0],green=children(dxfs)[31];
  for(const b of all(green,"border"))remove(b);
  // Preserve font, alignment and borders, but fit long descriptions on one line.
  const xfs=all(styles,"cellXfs")[0],descriptionStyles=new Map();
  for(const r of children(rowData)){
    const number=Number(r.getAttribute("r"));if(number<8||number>last)continue;
    const c=cell(r,"B"),text=all(c,"t").map(t=>t.textContent).join("");
    if(text.length<43)continue;
    const id=Number(c.getAttribute("s"));
    if(!descriptionStyles.has(id)){
      const xf=children(xfs)[id].cloneNode(true);
      let align=all(xf,"alignment")[0];if(!align){align=styles.createElementNS(ns,"alignment");xf.appendChild(align);}
      align.removeAttribute("wrapText");align.setAttribute("shrinkToFit","1");xf.setAttribute("applyAlignment","1");
      descriptionStyles.set(id,children(xfs).length);xfs.appendChild(xf);
    }
    c.setAttribute("s",String(descriptionStyles.get(id)));
  }
  xfs.setAttribute("count",String(children(xfs).length));
  save("xl/styles.xml",styles);
  const dv=all(sheet,"dataValidations")[0];if(dv){for(const v of children(dv))if(v.getAttribute("type")==="list"){v.setAttribute("sqref","D8:D"+last);v.setAttribute("showInputMessage","0");}else if(v.getAttribute("type")==="whole"){v.setAttribute("sqref","D4");v.setAttribute("showInputMessage","0");}else remove(v);dv.setAttribute("count",String(children(dv).length));}
  for(const x of all(sheet,"extLst"))remove(x);
  all(sheet,"sheetView")[0].setAttribute("topLeftCell","A1");
  const selection=all(sheet,"selection")[0];if(selection){selection.setAttribute("activeCell","A1");selection.setAttribute("sqref","A1");}
  const setup=all(sheet,"pageSetup")[0];setup.removeAttribute("scale");setup.setAttribute("fitToWidth","1");setup.setAttribute("fitToHeight","1");
  const prop=all(sheet,"pageSetUpPr")[0];if(prop)prop.setAttribute("fitToPage","1");
  save(p,sheet);
  const table=await xml("xl/tables/table4.xml");
  table.documentElement.setAttribute("ref","B7:G"+last);all(table,"autoFilter")[0].setAttribute("ref","B7:G"+last);
  for(const f of all(table,"calculatedColumnFormula"))remove(f);
  save("xl/tables/table4.xml",table);
  // Retain only the latest reference layout, not earlier versions or sample customer data.
  for(const s of all(wb,"sheet"))if(s.getAttribute("name")!=="ISO27001 V4")remove(s);
  const view=all(wb,"workbookView")[0];view.setAttribute("activeTab","0");view.removeAttribute("firstSheet");
  for(const name of all(wb,"definedName")){
    if(name.getAttribute("localSheetId")==="3"&&["_xlnm.Print_Titles","Project_Start","Scrolling_Increment"].includes(name.getAttribute("name")))name.setAttribute("localSheetId","0");
    else remove(name);
  }
  const printArea=wb.createElementNS(ns,"definedName");
  printArea.setAttribute("name","_xlnm.Print_Area");printArea.setAttribute("localSheetId","0");
  printArea.textContent="'ISO27001 V4'!$A$1:$"+visibleCol+"$"+n;
  all(wb,"definedNames")[0].appendChild(printArea);
  for(const x of all(wb,"extLst"))remove(x);
  const calc=all(wb,"calcPr")[0];if(calc){calc.setAttribute("fullCalcOnLoad","1");calc.setAttribute("forceFullCalc","1");}
  save("xl/workbook.xml",wb);
  const wr=await xml("xl/_rels/workbook.xml.rels");
  for(const r of children(wr.documentElement))if(!["rId4","rId5","rId7"].includes(r.getAttribute("Id")))remove(r);
  save("xl/_rels/workbook.xml.rels",wr);
  const rr=await xml("_rels/.rels");for(const r of children(rr.documentElement))if(r.getAttribute("Id")!=="rId1")remove(r);save("_rels/.rels",rr);
  const keep=new Set(["[Content_Types].xml","_rels/.rels","xl/workbook.xml","xl/_rels/workbook.xml.rels",p,"xl/theme/theme1.xml","xl/styles.xml","xl/media/image1.png","xl/media/image2.png","xl/worksheets/_rels/sheet4.xml.rels","xl/drawings/drawing4.xml","xl/drawings/_rels/drawing4.xml.rels","xl/printerSettings/printerSettings4.bin","xl/tables/table4.xml"]);
  for(const name of Object.keys(zip.files))if(!zip.files[name].dir&&!keep.has(name))zip.remove(name);
  const ct=await xml("[Content_Types].xml");for(const x of children(ct.documentElement))if(x.nodeName==="Override"&&!keep.has(x.getAttribute("PartName").slice(1)))remove(x);save("[Content_Types].xml",ct);
  return zip.generateAsync({type:"nodebuffer",compression:"DEFLATE"});
}
