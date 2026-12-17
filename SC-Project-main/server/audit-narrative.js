import { readFileSync } from "node:fs";
import { chat, resolveLLMConfig } from "./llm/index.js";

const instructions = readFileSync(new URL("./skills/audit-report-writer/SKILL.md",import.meta.url),"utf8");

function sentence(value,limit) {
  if(typeof value!=="string" || !value.trim() || value.length>limit) throw Error("Invalid report text");
  return value.replace(/\s+/g," ").trim();
}

export async function writeAuditNarrative(report, { env = process.env, fetchImpl = fetch } = {}) {
  const {cases,counts,unresolved}=report;
  if(!cases) return {content:report.content,warning:"Assess the checklist to generate the AI summary."};
  const config = resolveLLMConfig(env);
  if (config.provider !== "colab" || !config.baseUrl || !config.apiKey) {
    return {content:report.content, warning:"Configure the Colab provider, URL and API key to write the audit report."};
  }
  const impacts = new Map();
  let summary="";
  let warning="";
  // Keep project headers, interviewees and original notes out of the writing request.
  for(let i=0; i<Math.max(1,cases.length); i+=12) {
    const batch=cases.slice(i,i+12);
    const input=JSON.stringify({counts,pending:unresolved.length,findings:batch,
      writeSummary:i===0,topics:i===0?cases.map(c=>[c.id,c.grade,c.topic]):[]});
    try {
      const { text: raw } = await chat({
        env, fetchImpl, system: instructions,
        messages: [{role:"user", content:input}],
        maxTokens:3500, temperature:0.1
      });
      const result=JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi,""));
      if(i===0) summary=sentence(result.summary,1800);
      for(const item of batch) {
        const matches=result.impacts.filter(x=>x.id===item.id);
        if(matches.length!==1) continue;
        const {risk,impact}=matches[0];
        impacts.set(item.id, { risk: sentence(risk,450), impact: sentence(impact,450) });
      }
    } catch {
      warning="Colab could not complete the report. Check the connection and review the highlighted fields.";
      if (i===0 && !summary) break;
    }
  }
  if(!warning && impacts.size!==cases.length) warning="Some impacts need review. Check the highlighted fields.";
  const escapePipe = v => String(v ?? "").replace(/\r?\n+/g, " ").replace(/\|/g, "/").trim();
  const extractControlId = clauseCell => {
    const annex = clauseCell.match(/^Annex\s+A\s+(\d+(?:\.\d+)*)/i);
    if (annex) return `A.${annex[1]}`;
    const clause = clauseCell.match(/^Clause\s+(\S+)/i);
    if (clause) return clause[1];
    return clauseCell.split(/\s+/)[0];
  };
  let content = report.content.replace(
    /^\|\s*(\d+)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*([^|]*?)\s*\|$/gm,
    (row, no, clause, result, evidence) => {
      const id = extractControlId(clause.trim());
      const entry = impacts.get(id);
      const impactText = entry
        ? `Risk: ${escapePipe(entry.risk)} · Impact: ${escapePipe(entry.impact)}`
        : "Risk: [TO BE CONFIRMED] · Impact: [TO BE CONFIRMED]";
      return `| ${no.trim()} | ${clause.trim()} | ${result.trim()} | ${evidence.trim()} | ${impactText} |`;
    }
  );
  content = content.replace(/^### (\S+) — .+$/gm, (heading, id) => {
    const entry = impacts.get(id);
    return heading + "\n\n" + (entry ? `Risk — ${entry.risk}\n\nImpact — ${entry.impact}` : "Risk — [TO BE CONFIRMED]\n\nImpact — [TO BE CONFIRMED]");
  }).replace("## 5 Summary", () => "## 5 Summary\n\nInternal audit summary — " + (summary || "[TO BE CONFIRMED]"));
  return {content,warning};
}
