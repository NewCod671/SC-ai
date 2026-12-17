export function reportSections(markdown = "") {
  const sections = [];
  let section = { title: "Overview", rawLines: [], explicitHeading: false };
  for (const raw of String(markdown || "").split(/\r?\n/)) {
    const trimmed = raw.trim();
    const heading = trimmed.match(/^#{1,2}\s+(.+)$/);
    if (heading) {
      if (section.rawLines.some(Boolean) || section.explicitHeading) sections.push(section);
      section = { title: heading[1], rawLines: [], explicitHeading: true };
    } else {
      section.rawLines.push(raw);
    }
  }
  if (section.rawLines.some(Boolean) || section.explicitHeading || !sections.length) sections.push(section);
  return sections.map(item => ({
    ...item,
    body: item.rawLines.join("\n").trim(),
    lines: item.rawLines.map(line => line.trim()).filter(Boolean)
  }));
}

export function rebuildMarkdown(sections) {
  return sections
    .map(sec => {
      const title = String(sec.title || "").trim();
      const body = String(sec.body || "").trim();
      if (sec.explicitHeading !== false) {
        if (!title && !body) return "";
        const heading = title || "Untitled Section";
        return body ? `## ${heading}\n\n${body}` : `## ${heading}`;
      }
      return body;
    })
    .filter(Boolean)
    .join("\n\n");
}

function splitTableCells(line) {
  return line
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map(cell => cell.trim());
}

export function parseSectionItems(body = "") {
  const items = [];
  const lines = String(body || "").split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) {
      i++;
      continue;
    }
    if (trimmed.startsWith("|")) {
      const tableLines = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        tableLines.push(lines[i].trim());
        i++;
      }
      const dataRows = tableLines
        .filter(line => !/^\|?\s*:?-{2,}(?:\s*\|\s*:?-{2,})*\s*\|?$/.test(line))
        .map(splitTableCells);
      if (dataRows.length) {
        items.push({
          kind: "table",
          headers: dataRows[0],
          rows: dataRows.slice(1)
        });
      }
      continue;
    }
    const bulletMatch = trimmed.match(/^([-*]\s+)(.*)$/);
    const bullet = Boolean(bulletMatch);
    const content = bulletMatch ? bulletMatch[2] : trimmed;
    const emIdx = content.indexOf(" — ");
    let kvMatch = null;
    if (emIdx > 0) {
      kvMatch = [content, content.slice(0, emIdx), " — ", content.slice(emIdx + 3)];
    } else {
      const m = content.match(/^(.+?)(\s*:\s+|\s+-\s+)(.+)$/);
      if (m) kvMatch = m;
    }
    if (kvMatch) {
      items.push({
        kind: "kv",
        bullet,
        label: kvMatch[1],
        separator: kvMatch[2],
        value: kvMatch[3]
      });
    } else {
      items.push({
        kind: "line",
        bullet,
        text: content
      });
    }
    i++;
  }
  return items;
}

function escapeTableCell(value) {
  return String(value ?? "").replace(/\r?\n+/g, " ").replace(/\|/g, "/").trim();
}

export function serializeSectionItems(items = []) {
  const blocks = [];
  for (const item of items) {
    if (!item) continue;
    if (item.kind === "table") {
      const headers = (item.headers || []).map(h => escapeTableCell(h) || "Column");
      if (!headers.length) continue;
      const divider = headers.map(() => "---");
      const rows = (item.rows || []).map(row =>
        headers.map((_, idx) => escapeTableCell(row?.[idx] ?? ""))
      );
      blocks.push([
        `| ${headers.join(" | ")} |`,
        `| ${divider.join(" | ")} |`,
        ...rows.map(cells => `| ${cells.join(" | ")} |`)
      ].join("\n"));
      continue;
    }
    if (item.kind === "kv") {
      const label = String(item.label ?? "").trim();
      const value = String(item.value ?? "").replace(/\r?\n+/g, " ").trim();
      if (!label && !value) continue;
      blocks.push(`${item.bullet ? "- " : ""}${label}${item.separator || " — "}${value}`);
      continue;
    }
    if (item.kind === "line") {
      const text = String(item.text ?? "").replace(/\r?\n+/g, " ").trim();
      if (!text) continue;
      blocks.push(`${item.bullet ? "- " : ""}${text}`);
    }
  }
  return blocks.join("\n\n");
}

export function isReadOnlySummaryItem(sectionTitle = "", item = null) {
  if (!/summary/i.test(String(sectionTitle || "")) || item?.kind !== "kv") return false;
  return /^(?:clauses results|annex a results|section a?\d+|comply|ofi|minor nc|major nc|needs review|unassessed|controls awaiting review|not applicable)\b/i.test(
    String(item.label || "").trim()
  );
}

const SUMMARY_SECTION_LABELS = {
  "4": "Context",
  "5": "Leadership",
  "6": "Planning",
  "7": "Support",
  "8": "Operation",
  "9": "Performance",
  "10": "Improvement",
  A5: "Organizational",
  A6: "People",
  A7: "Physical",
  A8: "Technological"
};

export function parseSummaryDashboard(lines = []) {
  const groups = new Map();
  for (const raw of lines || []) {
    const clean = String(raw || "").trim().replace(/^[-*]\s+/, "").replaceAll("**", "");
    const match = clean.match(/^Section\s+(A?\d+)\s*[—:]\s*(.+)$/i);
    if (!match) continue;
    const values = match[2].split("/").map(part => Number(part.trim()));
    if (values.length === 5 && values.every(Number.isSafeInteger)) {
      groups.set(match[1].toUpperCase(), values);
    }
  }
  if (!groups.size) return null;

  const keys = Object.keys(SUMMARY_SECTION_LABELS).filter(key => groups.has(key));
  if (!keys.length) return null;

  const sumKeys = list => list.reduce((acc, key) => acc.map((v, i) => v + groups.get(key)[i]), [0, 0, 0, 0, 0]);
  const pctNum = (part, whole) => (whole ? Math.round((part * 100) / whole) : 0);
  const pct = values => (values[0] ? `${pctNum(values[1], values[0])}%` : "—");
  const clauseKeys = keys.filter(key => !key.startsWith("A"));
  const annexKeys = keys.filter(key => key.startsWith("A"));

  const combinedRows = [
    ["Clause 4–10", clauseKeys],
    ["Annex A", annexKeys],
    ["GRAND TOTAL", keys]
  ].map(([label, list]) => {
    const values = sumKeys(list);
    return {
      label,
      values,
      compliancePct: pct(values),
      isGrandTotal: label === "GRAND TOTAL"
    };
  });

  const clauseTotals = sumKeys(clauseKeys);
  const annexTotals = sumKeys(annexKeys);
  const grand = sumKeys(keys);
  const totalSummary = {
    total: grand[0],
    clauseTotal: clauseTotals[0],
    annexTotal: annexTotals[0],
    comply: grand[1],
    ofi: grand[2],
    minor: grand[3],
    major: grand[4],
    complyPct: `${pctNum(grand[1], grand[0])}%`,
    ofiPct: `${pctNum(grand[2], grand[0])}%`,
    minorPct: `${pctNum(grand[3], grand[0])}%`,
    majorPct: `${pctNum(grand[4], grand[0])}%`,
    compliancePct: pct(grand)
  };

  const toDetailRow = key => {
    const values = groups.get(key);
    let status = "Review / N/A";
    let tone = "review";
    if (values[4]) {
      status = "✗ NC-Major";
      tone = "major";
    } else if (values[3]) {
      status = values[2] ? "⚠ OFI + NC" : "⚠ NC-Minor";
      tone = "minor";
    } else if (values[2]) {
      status = "◉ OFI";
      tone = "ofi";
    } else if (values[0] > 0 && values[0] === values[1]) {
      status = "✓ Fully Comply";
      tone = "comply";
    }
    return {
      key,
      label: key.startsWith("A") ? `${key} ${SUMMARY_SECTION_LABELS[key]}` : `${key}. ${SUMMARY_SECTION_LABELS[key]}`,
      values,
      status,
      tone
    };
  };

  return {
    combinedRows,
    totalSummary,
    clauseRows: clauseKeys.map(toDetailRow),
    annexRows: annexKeys.map(toDetailRow)
  };
}
