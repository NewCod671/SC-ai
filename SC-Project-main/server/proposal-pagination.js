import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run=promisify(execFile);
const isWin = process.platform === "win32";
async function executable(candidates) {
  const mode = isWin ? fs.constants.F_OK : fs.constants.X_OK;
  for(const file of candidates) {
    if(!file)continue;
    try { await fs.access(file,mode); return file; } catch {}
  }
}
function findOnPath(names) {
  const dirs = String(process.env.PATH || "").split(path.delimiter).filter(Boolean);
  return dirs.flatMap(dir => names.map(name => path.join(dir, name)));
}
export async function proposalPages(bytes, headings) {
  const office=await executable([
    process.env.SC_SOFFICE,
    "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
    "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
    "/Applications/LibreOffice.app/Contents/MacOS/soffice",
    path.join(os.homedir(),"Library/Caches/SC-Control-Center/LibreOffice.app/Contents/MacOS/soffice"),
    "/usr/bin/soffice",
    ...findOnPath(isWin ? ["soffice.exe", "soffice.com"] : ["soffice"])
  ]);
  const pdfText=await executable([
    process.env.SC_PDFTOTEXT,
    "C:\\Program Files\\poppler\\Library\\bin\\pdftotext.exe",
    "C:\\Program Files\\poppler\\bin\\pdftotext.exe",
    "C:\\tools\\poppler\\bin\\pdftotext.exe",
    "/opt/homebrew/bin/pdftotext",
    "/usr/local/bin/pdftotext",
    "/usr/bin/pdftotext",
    ...findOnPath(isWin ? ["pdftotext.exe"] : ["pdftotext"])
  ]);
  if(!office || !pdfText)return [];
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"sc-pagination-"));
  try {
    const source=path.join(dir,"Proposal.docx");
    await fs.writeFile(source,bytes,{mode:0o600});
    await run(office,["-env:UserInstallation="+pathToFileURL(path.join(dir,"profile")).href,"--headless","--convert-to","pdf","--outdir",dir,source],{timeout:45000});
    const {stdout}=await run(pdfText,["-layout",path.join(dir,"Proposal.pdf"),"-"],{timeout:8000,maxBuffer:4000000});
    const norm=s=>s.replace(/[^a-z0-9]/gi,"").toUpperCase();
    const pages=stdout.split("\f").map(p=>p.split("\n").map(norm));
    let page=pages.findIndex(lines=>lines.includes("TABLEOFCONTENTS"))+1;
    if(!page)return [];
    return headings.map(heading=>{
      const index=pages.findIndex((lines,i)=>i>=page&&lines.includes(norm(heading)));
      if(index<0)return null;
      page=index;return index+1;
    });
  } catch {return [];} finally {await fs.rm(dir,{recursive:true,force:true});}
}
