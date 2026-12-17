/**
 * Zero-dependency, XSS-safe Markdown renderer and editor formatting helper
 * for Audit Checklist notes (supports Thai & Unicode text).
 */

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isSafeUrl(url) {
  const trimmed = String(url || "").trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/") || trimmed.startsWith("#")) return true;
  return /^(?:https?:|mailto:)/i.test(trimmed);
}

function renderInline(rawText) {
  const escaped = escapeHtml(rawText.replaceAll("\u0000", ""));
  const codeSpans = [];
  let text = escaped.replace(/`([^`\n]+)`/g, (_, code) => {
    const token = `\u0000CODE${codeSpans.length}\u0000`;
    codeSpans.push(`<code>${code}</code>`);
    return token;
  });

  // Links: [label](url)
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, href) => {
    const unescapedHref = href.replace(/&amp;/g, "&");
    if (!isSafeUrl(unescapedHref)) return match;
    const token = `\u0000CODE${codeSpans.length}\u0000`;
    codeSpans.push(`<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`);
    return token;
  });

  // Bold + Italic, Bold, Italic, Strikethrough
  text = text.replace(/\*\*\*([^\n*]+?)\*\*\*/g, "<strong><em>$1</em></strong>");
  text = text.replace(/\*\*([^\n*]+?)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/__([^\n_]+?)__/g, "<strong>$1</strong>");
  text = text.replace(/(^|[^\w*])\*([^\n*]+?)\*(?!\*)/g, "$1<em>$2</em>");
  text = text.replace(/(^|[^\w_])_([^\n_]+?)_(?!_)/g, "$1<em>$2</em>");
  text = text.replace(/~~([^\n~]+?)~~/g, "<del>$1</del>");

  // Restore inline code spans
  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeSpans[Number(idx)] || "");
  return text;
}

function splitTableRow(line) {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map(cell => cell.trim());
}

function isTableSeparator(line) {
  const trimmed = line.trim();
  if (!trimmed.includes("|") && !/^:?-{3,}:?$/.test(trimmed)) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every(cell => /^:?-{3,}:?$/.test(cell));
}

export function renderMarkdownToSafeHtml(markdown) {
  const source = String(markdown ?? "").replace(/\r\n?/g, "\n");
  if (!source.trim()) return "";

  const lines = source.split("\n");
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.match(/^\s*```([A-Za-z0-9_-]*)\s*$/);
    if (fenceMatch) {
      const codeLines = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      blocks.push("<hr />");
      i += 1;
      continue;
    }

    // Headings (# to ####)
    const headingMatch = line.match(/^\s*(#{1,4})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      blocks.push(`<h${level}>${renderInline(headingMatch[2])}</h${level}>`);
      i += 1;
      continue;
    }

    // Table (header + separator row)
    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      const thead = `<thead><tr>${headers.map(h => `<th>${renderInline(h)}</th>`).join("")}</tr></thead>`;
      const tbody = rows.length
        ? `<tbody>${rows.map(r => `<tr>${headers.map((_, col) => `<td>${renderInline(r[col] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody>`
        : "";
      blocks.push(`<div class="md-table-wrap"><table>${thead}${tbody}</table></div>`);
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      blocks.push(`<blockquote>${quoteLines.map(renderInline).join("<br />")}</blockquote>`);
      continue;
    }

    // Unordered list (including task checkboxes)
    if (/^\s*[-*+]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const content = lines[i].replace(/^\s*[-*+]\s+/, "");
        const taskMatch = content.match(/^\[( |x|X)\]\s+(.*)$/);
        if (taskMatch) {
          const checked = taskMatch[1].toLowerCase() === "x" ? " checked" : "";
          items.push(`<li class="md-task-item"><input type="checkbox" disabled${checked} /> <span>${renderInline(taskMatch[2])}</span></li>`);
        } else {
          items.push(`<li>${renderInline(content)}</li>`);
        }
        i += 1;
      }
      blocks.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const content = lines[i].replace(/^\s*\d+\.\s+/, "");
        items.push(`<li>${renderInline(content)}</li>`);
        i += 1;
      }
      blocks.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // Paragraph (collect consecutive plain lines)
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*```/.test(lines[i]) &&
      !/^\s*#{1,4}\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(lines[i]) &&
      !(lines[i].includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push(`<p>${paraLines.map(renderInline).join("<br />")}</p>`);
  }

  return blocks.join("\n");
}

export function applyMarkdownFormat(text, start, end, action) {
  const source = String(text ?? "");
  const from = Math.max(0, Math.min(start ?? source.length, source.length));
  const to = Math.max(from, Math.min(end ?? from, source.length));
  const selected = source.slice(from, to);
  const before = source.slice(0, from);
  const after = source.slice(to);
  const needsNewline = before.length > 0 && !before.endsWith("\n") ? "\n" : "";

  const wrap = (prefix, suffix, placeholder) => {
    const inner = selected || placeholder;
    const next = `${before}${prefix}${inner}${suffix}${after}`;
    return {
      text: next,
      selectionStart: from + prefix.length,
      selectionEnd: from + prefix.length + inner.length
    };
  };

  const prefixLines = (prefix, placeholder) => {
    if (selected) {
      const transformed = selected.split("\n").map(line => `${prefix}${line}`).join("\n");
      return {
        text: `${before}${transformed}${after}`,
        selectionStart: from,
        selectionEnd: from + transformed.length
      };
    }
    const insertion = `${needsNewline}${prefix}${placeholder}`;
    return {
      text: `${before}${insertion}${after}`,
      selectionStart: from + needsNewline.length + prefix.length,
      selectionEnd: from + insertion.length
    };
  };

  switch (action) {
    case "heading":
      return prefixLines("## ", "Section heading");
    case "bold":
      return wrap("**", "**", "bold text");
    case "italic":
      return wrap("*", "*", "italic text");
    case "code":
      return wrap("`", "`", "code");
    case "bullet":
      return prefixLines("- ", "List item");
    case "ordered":
      return prefixLines("1. ", "List item");
    case "task":
      return prefixLines("- [ ] ", "Action item");
    case "quote":
      return prefixLines("> ", "Quoted observation");
    case "table": {
      const snippet = `${needsNewline}| Item | Evidence / Status |\n| --- | --- |\n|  |  |\n`;
      return {
        text: `${before}${snippet}${after}`,
        selectionStart: from + snippet.length,
        selectionEnd: from + snippet.length
      };
    }
    default:
      return { text: source, selectionStart: from, selectionEnd: to };
  }
}

export function applyMarkdownKeyEdit(text, start, end, eventLike) {
  const source = String(text ?? "");
  const from = Math.max(0, Math.min(start ?? source.length, source.length));
  const to = Math.max(from, Math.min(end ?? from, source.length));
  const key = eventLike?.key || "";
  const shiftKey = Boolean(eventLike?.shiftKey);
  const ctrlKey = Boolean(eventLike?.ctrlKey);
  const metaKey = Boolean(eventLike?.metaKey);

  if ((ctrlKey || metaKey) && !shiftKey) {
    const lower = key.toLowerCase();
    if (lower === "b") return applyMarkdownFormat(source, from, to, "bold");
    if (lower === "i") return applyMarkdownFormat(source, from, to, "italic");
    if (lower === "e") return applyMarkdownFormat(source, from, to, "code");
    return null;
  }

  if (from !== to) return null;

  const lineStart = source.lastIndexOf("\n", from - 1) + 1;
  const lineEndIdx = source.indexOf("\n", from);
  const lineEnd = lineEndIdx === -1 ? source.length : lineEndIdx;

  if (key === "Enter" && !shiftKey && !ctrlKey && !metaKey) {
    const linePrefix = source.slice(lineStart, from);
    const lineSuffix = source.slice(from, lineEnd);

    const taskMatch = linePrefix.match(/^([ \t]*)([-*+])\s+\[(?: |x|X)\]\s+(.*)$/);
    if (taskMatch) {
      if (!taskMatch[3] && !lineSuffix.trim()) {
        return {
          text: source.slice(0, lineStart) + source.slice(from + lineSuffix.length),
          selectionStart: lineStart,
          selectionEnd: lineStart
        };
      }
      const insertion = `\n${taskMatch[1]}${taskMatch[2]} [ ] `;
      return {
        text: source.slice(0, from) + insertion + source.slice(from),
        selectionStart: from + insertion.length,
        selectionEnd: from + insertion.length
      };
    }

    const bulletMatch = linePrefix.match(/^([ \t]*)([-*+])\s+(.*)$/);
    if (bulletMatch) {
      if (!bulletMatch[3] && !lineSuffix.trim()) {
        return {
          text: source.slice(0, lineStart) + source.slice(from + lineSuffix.length),
          selectionStart: lineStart,
          selectionEnd: lineStart
        };
      }
      const insertion = `\n${bulletMatch[1]}${bulletMatch[2]} `;
      return {
        text: source.slice(0, from) + insertion + source.slice(from),
        selectionStart: from + insertion.length,
        selectionEnd: from + insertion.length
      };
    }

    const orderedMatch = linePrefix.match(/^([ \t]*)(\d+)\.\s+(.*)$/);
    if (orderedMatch) {
      if (!orderedMatch[3] && !lineSuffix.trim()) {
        return {
          text: source.slice(0, lineStart) + source.slice(from + lineSuffix.length),
          selectionStart: lineStart,
          selectionEnd: lineStart
        };
      }
      const insertion = `\n${orderedMatch[1]}${Number(orderedMatch[2]) + 1}. `;
      return {
        text: source.slice(0, from) + insertion + source.slice(from),
        selectionStart: from + insertion.length,
        selectionEnd: from + insertion.length
      };
    }

    const quoteMatch = linePrefix.match(/^([ \t]*>\s?)(.*)$/);
    if (quoteMatch) {
      if (!quoteMatch[2] && !lineSuffix.trim()) {
        return {
          text: source.slice(0, lineStart) + source.slice(from + lineSuffix.length),
          selectionStart: lineStart,
          selectionEnd: lineStart
        };
      }
      const insertion = `\n${quoteMatch[1]}`;
      return {
        text: source.slice(0, from) + insertion + source.slice(from),
        selectionStart: from + insertion.length,
        selectionEnd: from + insertion.length
      };
    }

    return null;
  }

  if (key === "Tab" && !ctrlKey && !metaKey) {
    const fullLine = source.slice(lineStart, lineEnd);
    if (!/^[ \t]*(?:[-*+]|\d+\.)\s+/.test(fullLine)) return null;
    if (!shiftKey) {
      return {
        text: `${source.slice(0, lineStart)}  ${source.slice(lineStart)}`,
        selectionStart: from + 2,
        selectionEnd: from + 2
      };
    }
    const removeMatch = fullLine.match(/^(?: {1,2}|\t)/);
    const removed = removeMatch ? removeMatch[0].length : 0;
    const nextPos = Math.max(lineStart, from - removed);
    return {
      text: source.slice(0, lineStart) + source.slice(lineStart + removed),
      selectionStart: nextPos,
      selectionEnd: nextPos
    };
  }

  return null;
}
