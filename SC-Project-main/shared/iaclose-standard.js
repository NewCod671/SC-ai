export function standardName(value) {
  return value.replace(/\s*·\s*(?:SC|Codex|V\d).*$/i, "")
    .replace(/\s*\((?:SC\b|Codex\b|Audit Checklist)[^)]*\)/gi, "")
    .replace(/\s+[-–—]\s+(?:SC\b|Codex\b|SC\d).*$/i, "")
    .trim();
}

export function cleanIAClose(markdown) {
  // Older presentations repeat the framework label throughout the slide text.
  const labels = [...markdown.matchAll(/^(?:Standard|Framework)\s*[:—-]\s*(.+)$/gmi)]
    .map(match => match[1].trim()).sort((a,b) => b.length - a.length);
  for (const label of labels) {
    const name = standardName(label);
    if (name && name !== label) markdown = markdown.replaceAll(label, name);
  }
  return markdown;
}
