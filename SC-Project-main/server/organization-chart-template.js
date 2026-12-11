import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE_PATH = path.join(ROOT, "templates", "organization-chart-reference.pptx");
const P_NS = "http://schemas.openxmlformats.org/presentationml/2006/main";
const A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main";
const EMU_PER_INCH = 914400;
const SLIDE_WIDTH = 12192000;
const SLIDE_HEIGHT = 6858000;
const CARD_WIDTH = 2272829;
const CARD_HEIGHT = 936167;
const CARD_GAP = 0.44;
const CARD_ROW_GAP = 0.48;

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function displayName(value) {
  // Keep the spelling and capitalization of the saved project team identity.
  return clean(value);
}

function ownShapeId(node, propertyTag, cNvPrTag) {
  const properties = Array.from(node.childNodes).find(child => child.nodeType === 1 && child.localName === propertyTag);
  const identity = properties && Array.from(properties.childNodes).find(child => child.nodeType === 1 && child.localName === cNvPrTag);
  return identity?.getAttribute("id");
}

function elementById(root, elementTag, propertyTag, cNvPrTag, id) {
  return Array.from(root.getElementsByTagNameNS(P_NS, elementTag)).find(
    node => ownShapeId(node, propertyTag, cNvPrTag) === String(id)
  );
}

function directChildren(node, namespace, localName) {
  return Array.from(node.childNodes).filter(child => child.nodeType === 1 && child.namespaceURI === namespace && child.localName === localName);
}

function setParagraphLines(shape, lines) {
  const body = Array.from(shape.childNodes).find(node => node.nodeType === 1 && node.namespaceURI === P_NS && node.localName === "txBody");
  if (!body) throw new Error("Organization Chart template text box is missing.");
  let paragraphs = directChildren(body, A_NS, "p");
  if (!paragraphs.length) throw new Error("Organization Chart template paragraph is missing.");
  const visibleParagraphs = () => paragraphs.filter(paragraph =>
    Array.from(paragraph.getElementsByTagNameNS(A_NS, "t")).some(node => (node.textContent || "").trim())
  );
  let contentParagraphs = visibleParagraphs();
  while (contentParagraphs.length < lines.length) {
    const next = contentParagraphs[contentParagraphs.length - 1].cloneNode(true);
    body.appendChild(next);
    paragraphs.push(next);
    contentParagraphs.push(next);
  }
  while (contentParagraphs.length > lines.length) {
    const extra = contentParagraphs.pop();
    body.removeChild(extra);
    paragraphs = paragraphs.filter(item => item !== extra);
  }

  lines.forEach((line, index) => {
    const paragraph = contentParagraphs[index];
    const runs = directChildren(paragraph, A_NS, "r");
    let textNodes = Array.from(paragraph.getElementsByTagNameNS(A_NS, "t"));
    if (!textNodes.length) {
      const run = runs[0] || paragraph.ownerDocument.createElementNS(A_NS, "a:r");
      if (!runs.length) {
        const runStyle = paragraph.ownerDocument.createElementNS(A_NS, "a:rPr");
        run.appendChild(runStyle);
        paragraph.appendChild(run);
      }
      const text = paragraph.ownerDocument.createElementNS(A_NS, "a:t");
      run.appendChild(text);
      textNodes = [text];
    }
    textNodes[0].textContent = line;
    for (const extra of textNodes.slice(1)) extra.textContent = "";
  });
}

function positionGroup(root, id, xInches, yInches) {
  const group = elementById(root, "grpSp", "nvGrpSpPr", "cNvPr", id);
  const groupProperties = Array.from(group?.childNodes || []).find(node => node.nodeType === 1 && node.namespaceURI === P_NS && node.localName === "grpSpPr");
  const transform = groupProperties && Array.from(groupProperties.childNodes).find(node => node.nodeType === 1 && node.namespaceURI === A_NS && node.localName === "xfrm");
  const offset = transform && Array.from(transform.childNodes).find(node => node.nodeType === 1 && node.namespaceURI === A_NS && node.localName === "off");
  if (!offset) throw new Error(`Organization Chart template group ${id} cannot be positioned.`);
  offset.setAttribute("x", String(Math.round(xInches * EMU_PER_INCH)));
  offset.setAttribute("y", String(Math.round(yInches * EMU_PER_INCH)));
}

function removeElement(root, tag, propertyTag, cNvPrTag, id) {
  const node = elementById(root, tag, propertyTag, cNvPrTag, id);
  if (!node?.parentNode) throw new Error(`Organization Chart template element ${id} is missing.`);
  node.parentNode.removeChild(node);
}

function positionGroupNode(group, xInches, yInches) {
  const groupProperties = Array.from(group.childNodes).find(node => node.nodeType === 1 && node.namespaceURI === P_NS && node.localName === "grpSpPr");
  const transform = groupProperties && Array.from(groupProperties.childNodes).find(node => node.nodeType === 1 && node.namespaceURI === A_NS && node.localName === "xfrm");
  const offset = transform && Array.from(transform.childNodes).find(node => node.nodeType === 1 && node.namespaceURI === A_NS && node.localName === "off");
  if (!offset) throw new Error("Organization Chart member card cannot be positioned.");
  offset.setAttribute("x", String(Math.round(xInches * EMU_PER_INCH)));
  offset.setAttribute("y", String(Math.round(yInches * EMU_PER_INCH)));
}

function elementInGroup(group, elementTag, id) {
  return Array.from(group.getElementsByTagNameNS(P_NS, elementTag)).find(node => {
    const properties = Array.from(node.childNodes).find(child => child.nodeType === 1 && child.localName === "nvSpPr");
    const identity = properties && Array.from(properties.childNodes).find(child => child.nodeType === 1 && child.localName === "cNvPr");
    return identity?.getAttribute("id") === String(id);
  });
}

function setShapeFontSize(shape, size) {
  for (const node of Array.from(shape.getElementsByTagNameNS(A_NS, "rPr"))) node.setAttribute("sz", String(Math.round(size * 100)));
  for (const node of Array.from(shape.getElementsByTagNameNS(A_NS, "endParaRPr"))) node.setAttribute("sz", String(Math.round(size * 100)));
}

function wrapWords(value, maxLength = 18) {
  const words = clean(value).split(" ").filter(Boolean);
  const lines = [];
  let line = "";
  for (const word of words) {
    if (line && `${line} ${word}`.length > maxLength) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

function roleLines(role) {
  const normalized = clean(role);
  const level = normalized.match(/^(.*?)\s+level\s+(\d+)$/i);
  if (level) {
    const baseWords = level[1].split(" ").filter(Boolean);
    if (level[1].length <= 17) return [level[1], `Level ${level[2]}`];
    const finalWord = baseWords.pop();
    const levelLine = `${finalWord} Level ${level[2]}`;
    if (levelLine.length <= 19) return [...wrapWords(baseWords.join(" "), 17), levelLine];
  }
  return wrapWords(normalized, 17);
}

function splitName(name) {
  if (name.length <= 22) return [name];
  const lines = wrapWords(name, 22);
  if (lines.length <= 2) return lines;
  const midpoint = Math.ceil(name.length / 2);
  const breakAt = name.lastIndexOf(" ", midpoint);
  return breakAt > 0 ? [name.slice(0, breakAt), name.slice(breakAt + 1)] : [name.slice(0, midpoint), name.slice(midpoint)];
}

function getLevel(role) {
  return role.match(/\blevel\s+(\d+)\b/i)?.[1] || "";
}

function setManagerCard(document, manager) {
  const roleShape = elementById(document, "sp", "nvSpPr", "cNvPr", 3);
  const nameShape = elementById(document, "sp", "nvSpPr", "cNvPr", 2);
  setParagraphLines(roleShape, roleLines(manager.role));
  setParagraphLines(nameShape, splitName(manager.name));
  setShapeFontSize(nameShape, manager.name.length > 17 ? 18 : 20);
}

function nextShapeId(document) {
  const values = Array.from(document.getElementsByTagNameNS(P_NS, "cNvPr"))
    .map(node => Number(node.getAttribute("id")) || 0);
  return Math.max(...values, 0) + 1;
}

function remapShapeIds(node, startId) {
  let nextId = startId;
  for (const identity of Array.from(node.getElementsByTagNameNS(P_NS, "cNvPr"))) {
    identity.setAttribute("id", String(nextId));
    nextId += 1;
  }
  return nextId;
}

function setConnectorGeometry(connector, id, name, x, y, width, height) {
  const identity = connector.getElementsByTagNameNS(P_NS, "cNvPr")[0];
  identity.setAttribute("id", String(id));
  identity.setAttribute("name", name);
  const nonVisual = connector.getElementsByTagNameNS(P_NS, "nvCxnSpPr")[0];
  const connections = Array.from(nonVisual?.childNodes || []).find(node => node.nodeType === 1 && node.namespaceURI === P_NS && node.localName === "cNvCxnSpPr");
  if (connections) while (connections.firstChild) connections.removeChild(connections.firstChild);
  const transform = connector.getElementsByTagNameNS(A_NS, "xfrm")[0];
  const offset = transform?.getElementsByTagNameNS(A_NS, "off")[0];
  const extent = transform?.getElementsByTagNameNS(A_NS, "ext")[0];
  if (!offset || !extent) throw new Error("Organization Chart connector template is incomplete.");
  offset.setAttribute("x", String(Math.round(x * EMU_PER_INCH)));
  offset.setAttribute("y", String(Math.round(y * EMU_PER_INCH)));
  extent.setAttribute("cx", String(Math.max(0, Math.round(width * EMU_PER_INCH))));
  extent.setAttribute("cy", String(Math.max(0, Math.round(height * EMU_PER_INCH))));
  return connector;
}

function setStandalonePosition(shape, xInches, yInches) {
  const xfrm = shape.getElementsByTagNameNS(A_NS, "xfrm")[0];
  const offset = xfrm?.getElementsByTagNameNS(A_NS, "off")[0];
  if (!offset) throw new Error("Organization Chart heading cannot be positioned.");
  offset.setAttribute("x", String(Math.round(xInches * EMU_PER_INCH)));
  offset.setAttribute("y", String(Math.round(yInches * EMU_PER_INCH)));
}

function setSlideHeight(zip, heightInches) {
  return zip.file("ppt/presentation.xml").async("string").then(xml => {
    const document = new DOMParser().parseFromString(xml, "application/xml");
    const size = document.getElementsByTagNameNS(P_NS, "sldSz")[0];
    if (size) {
      const height = String(Math.round(heightInches * EMU_PER_INCH));
      if (size.getAttribute("cy") === height) return;
      size.setAttribute("cy", height);
      if (heightInches !== 7.5) size.removeAttribute("type");
    }
    zip.file("ppt/presentation.xml", new XMLSerializer().serializeToString(document));
  });
}

function removeAllExcept(root, tag, keepIds) {
  const idInfo = tag === "grpSp"
    ? ["nvGrpSpPr", "cNvPr"]
    : tag === "cxnSp"
      ? ["nvCxnSpPr", "cNvPr"]
      : ["nvSpPr", "cNvPr"];
  for (const node of Array.from(root.getElementsByTagNameNS(P_NS, tag))) {
    const id = ownShapeId(node, ...idInfo);
    if (!keepIds.has(String(id))) node.parentNode?.removeChild(node);
  }
}

function addGenericChart(document, members, manager) {
  const tree = document.getElementsByTagNameNS(P_NS, "spTree")[0];
  const cardTemplate = elementById(document, "grpSp", "nvGrpSpPr", "cNvPr", 25).cloneNode(true);
  const verticalTemplate = elementById(document, "cxnSp", "nvCxnSpPr", "cNvPr", 38).cloneNode(true);
  const horizontalTemplate = elementById(document, "cxnSp", "nvCxnSpPr", "cNvPr", 23).cloneNode(true);

  removeAllExcept(document, "grpSp", new Set(manager ? ["4"] : []));
  removeAllExcept(document, "cxnSp", new Set());
  removeAllExcept(document, "sp", new Set(manager ? ["21", "2", "3"] : ["21"]));

  if (manager) setManagerCard(document, manager);
  const title = elementById(document, "sp", "nvSpPr", "cNvPr", 21);
  const titleY = manager ? 2.2 : 0.62;
  setStandalonePosition(title, (SLIDE_WIDTH / 2 - 2650671 / 2) / EMU_PER_INCH, titleY);

  const leader = manager ? members.filter(member => member !== manager) : members;
  if (!leader.length) {
    title.parentNode?.removeChild(title);
    return { slideHeight: 7.5 };
  }

  const cardCountPerRow = 4;
  const rows = Math.ceil(leader.length / cardCountPerRow);
  const rowY = manager ? 3.8 : 2.2;
  const rowPitch = CARD_HEIGHT / EMU_PER_INCH + CARD_ROW_GAP;
  const slideHeight = Math.max(7.5, rowY + (rows - 1) * rowPitch + CARD_HEIGHT / EMU_PER_INCH + 0.6);
  if (slideHeight > 56) throw new Error("This team is larger than a single PowerPoint page can display. Split the team into smaller groups and export again.");

  // Preserve the template's black, square-cornered connector style while
  // rebuilding links for each row of assigned team members.
  let shapeId = nextShapeId(document);
  const connectorId = () => shapeId++;
  const insertConnector = (template, name, x, y, width, height) => {
    const connector = setConnectorGeometry(template.cloneNode(true), connectorId(), name, x, y, width, height);
    const firstVisual = Array.from(tree.childNodes).find(node => node.nodeType === 1 && node.namespaceURI === P_NS && ["grpSp", "sp", "cxnSp"].includes(node.localName));
    tree.insertBefore(connector, firstVisual || null);
  };

  const center = SLIDE_WIDTH / EMU_PER_INCH / 2;
  const titleBottom = titleY + 533400 / EMU_PER_INCH;
  if (manager) insertConnector(verticalTemplate, "Project Manager to Team", center, 1.28, 0, Math.max(0.1, titleY - 1.28));

  const rowLayouts = [];
  for (let row = 0; row < rows; row += 1) {
    const group = leader.slice(row * cardCountPerRow, (row + 1) * cardCountPerRow);
    const gap = CARD_GAP;
    const cardWidthInches = CARD_WIDTH / EMU_PER_INCH;
    const totalWidth = group.length * cardWidthInches + Math.max(0, group.length - 1) * gap;
    const startX = (SLIDE_WIDTH / EMU_PER_INCH - totalWidth) / 2;
    const y = rowY + row * rowPitch;
    const centers = [];

    for (let column = 0; column < group.length; column += 1) {
      const member = group[column];
      const card = cardTemplate.cloneNode(true);
      positionGroupNode(card, startX + column * (cardWidthInches + gap), y);
      const roleShape = elementInGroup(card, "sp", 27);
      const nameShape = elementInGroup(card, "sp", 26);
      // Match the role-specific fills in the original reference; do not keep a sample role card for an absent person.
      const roleColor = /^key account executive\b/i.test(member.role) ? "C3E5E5"
        : /^project manager assistant\b/i.test(member.role) ? "FAECB4"
        : /^(?:project manager|lead consultant|senior security consultant)\b/i.test(member.role) ? "FBBCB6"
        : "FDE1BB";
      const roleProperties = directChildren(roleShape,P_NS,"spPr")[0];
      const roleFill = roleProperties && directChildren(roleProperties,A_NS,"solidFill")[0];
      const roleRgb = roleFill && directChildren(roleFill,A_NS,"srgbClr")[0];
      if(roleRgb)roleRgb.setAttribute("val",roleColor);
      const wrappedRole = roleLines(member.role);
      const wrappedName = splitName(member.name);
      setParagraphLines(roleShape, wrappedRole);
      const longestRoleLine = Math.max(...wrappedRole.map(line => line.length));
      const roleFontSize = wrappedRole.length > 2 ? 12 : longestRoleLine > 19 ? 14 : longestRoleLine > 16 ? 16 : 20;
      setShapeFontSize(roleShape, roleFontSize);
      setParagraphLines(nameShape, wrappedName);
      setShapeFontSize(nameShape, member.name.length > 23 ? 14 : member.name.length > 17 ? 16 : member.name.length > 14 ? 18 : 20);
      shapeId = remapShapeIds(card, shapeId);
      tree.appendChild(card);
      centers.push(startX + column * (cardWidthInches + gap) + cardWidthInches / 2);
    }
    rowLayouts.push({ y, centers });
  }

  const joinY = titleBottom + 0.18;
  const lowestBranchY = rowLayouts[rowLayouts.length - 1].y - 0.22;
  if (rows === 1 && rowLayouts[0].centers.length === 1) {
    const cardCenter = rowLayouts[0].centers[0];
    insertConnector(verticalTemplate, "Team to member", cardCenter, titleBottom, 0, rowLayouts[0].y - titleBottom);
  } else {
    const trunkX = 0.36;
    if (!manager) {
      insertConnector(horizontalTemplate, "Team header branch", trunkX, joinY, center - trunkX, 0);
    } else {
      insertConnector(verticalTemplate, "Team header trunk", center, titleBottom, 0, joinY - titleBottom);
      insertConnector(horizontalTemplate, "Team to member trunk", trunkX, joinY, center - trunkX, 0);
    }
    insertConnector(verticalTemplate, "Member row spine", trunkX, joinY, 0, Math.max(0, lowestBranchY - joinY));
    for (let row = 0; row < rowLayouts.length; row += 1) {
      const layout = rowLayouts[row];
      const branchY = layout.y - 0.22;
      const xMin = Math.min(trunkX, ...layout.centers);
      const xMax = Math.max(...layout.centers);
      insertConnector(horizontalTemplate, `Team row ${row + 1}`, xMin, branchY, xMax - xMin, 0);
      for (const cardCenter of layout.centers) {
        insertConnector(verticalTemplate, `Team member row ${row + 1}`, cardCenter, branchY, 0, 0.22);
      }
    }
  }

  return { slideHeight };
}

function readMembers(data) {
  return (data.team || []).map(member => ({
    name: displayName(member.display_name),
    role: clean(member.role_title)
  })).filter(member => member.name && member.role);
}

function findStandardLayout(members) {
  const managers = members.filter(member => /^project manager\s+level\s+\d+$/i.test(member.role));
  const assistants = members.filter(member => /^project manager assistant\s+level\s+\d+$/i.test(member.role));
  const senior = members.filter(member => /^senior consultant\s+level\s+\d+$/i.test(member.role));
  const consultants = members.filter(member => /^consultant\s+level\s+\d+$/i.test(member.role));
  const auditors = members.filter(member => /^internal auditor\s+level\s+\d+$/i.test(member.role));
  return members.length === 6 && managers.length === 1 && assistants.length === 2 && senior.length === 1 && consultants.length === 1 && auditors.length === 1
    ? { manager: managers[0], assistants, senior: senior[0], consultant: consultants[0], auditor: auditors[0] }
    : null;
}

async function readTemplateDocument() {
  const zip = await JSZip.loadAsync(await fs.readFile(TEMPLATE_PATH));
  const slideFile = zip.file("ppt/slides/slide1.xml");
  if (!slideFile) throw new Error("The supplied Organization Chart template slide is missing.");
  const parserErrors = [];
  const document = new DOMParser({ errorHandler: { warning: () => {}, error: message => parserErrors.push(message), fatalError: message => parserErrors.push(message) } })
    .parseFromString(await slideFile.async("string"), "application/xml");
  if (parserErrors.length) throw new Error("Could not read the supplied Organization Chart template.");
  return { zip, document };
}

function fillStandardLayout(document, roster) {
  const shape = id => elementById(document, "sp", "nvSpPr", "cNvPr", id);
  setParagraphLines(shape(3), roleLines(roster.manager.role));
  setParagraphLines(shape(2), splitName(roster.manager.name));
  setShapeFontSize(shape(2), roster.manager.name.length > 17 ? 18 : 20);
  setParagraphLines(shape(50), roster.assistants
    .sort((left, right) => Number(getLevel(left.role)) - Number(getLevel(right.role)))
    .map(member => `Level ${getLevel(member.role)} · ${member.name}`));
  setParagraphLines(shape(14), roleLines(roster.senior.role));
  setParagraphLines(shape(13), splitName(roster.senior.name));
  setParagraphLines(shape(39), roleLines(roster.consultant.role));
  setParagraphLines(shape(19), splitName(roster.consultant.name));
  setParagraphLines(shape(33), roleLines(roster.auditor.role));
  setParagraphLines(shape(32), splitName(roster.auditor.name));

  removeElement(document, "grpSp", "nvGrpSpPr", "cNvPr", 46);
  for (const id of [25, 28, 34]) removeElement(document, "grpSp", "nvGrpSpPr", "cNvPr", id);
  removeElement(document, "cxnSp", "nvCxnSpPr", "cNvPr", 6);
  positionGroup(document, 31, (SLIDE_WIDTH / 2 - CARD_WIDTH) / EMU_PER_INCH, 5635640 / EMU_PER_INCH);
  const connector = elementById(document, "cxnSp", "nvCxnSpPr", "cNvPr", 38);
  const offset = connector?.getElementsByTagNameNS(A_NS, "off")[0];
  if (!offset) throw new Error("Organization Chart lower connector is missing.");
  offset.setAttribute("x", String(Math.round(SLIDE_WIDTH / 2)));
  for (const id of [9, 22, 23, 24, 37]) removeElement(document, "cxnSp", "nvCxnSpPr", "cNvPr", id);
}

export async function exportOrganizationChartTemplate(data) {
  const members = readMembers(data);
  if (!members.length) throw new Error("Add assigned team members in Manload before exporting the Organization Chart.");
  const { zip, document } = await readTemplateDocument();
  const standardLayout = findStandardLayout(members);
  if (standardLayout) fillStandardLayout(document, standardLayout);
  else {
    const managers = members.filter(member => /^project manager(?:\s+level\s+\d+)?$/i.test(member.role));
    const leader = managers[0] || null;
    const { slideHeight } = addGenericChart(document, members, leader);
    await setSlideHeight(zip, slideHeight);
  }

  zip.file("ppt/slides/slide1.xml", new XMLSerializer().serializeToString(document));
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 } });
}
