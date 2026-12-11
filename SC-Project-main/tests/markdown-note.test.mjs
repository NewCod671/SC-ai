import test from "node:test";
import assert from "node:assert/strict";
import { applyMarkdownFormat, applyMarkdownKeyEdit, renderMarkdownToSafeHtml } from "../src/markdown-note.mjs";

test("renders headings, bold, italic, strikethrough, and line breaks including Thai text", () => {
  const md = [
    "# ผลการตรวจสอบ (Audit Note)",
    "## รายละเอียด",
    "พบว่า **นโยบายความปลอดภัย** ได้รับการอนุมัติแล้ว และ *ทบทวนประจำปี*",
    "บรรทัดถัดไป ~~ยกเลิก~~"
  ].join("\n");
  const html = renderMarkdownToSafeHtml(md);
  assert.match(html, /<h1>ผลการตรวจสอบ \(Audit Note\)<\/h1>/);
  assert.match(html, /<h2>รายละเอียด<\/h2>/);
  assert.match(html, /<strong>นโยบายความปลอดภัย<\/strong>/);
  assert.match(html, /<em>ทบทวนประจำปี<\/em>/);
  assert.match(html, /<br \/>บรรทัดถัดไป <del>ยกเลิก<\/del>/);
});

test("renders bullet lists, ordered lists, task checkboxes, blockquotes, and tables", () => {
  const md = [
    "- รายการที่หนึ่ง",
    "- [x] ตรวจสอบ Access Review แล้ว",
    "- [ ] รอหลักฐานเพิ่มเติม",
    "",
    "1. ขั้นตอนแรก",
    "2. ขั้นตอนสอง",
    "",
    "> สัมภาษณ์ IT Manager วันที่ 12 พ.ค.",
    "",
    "| หัวข้อ | สถานะ |",
    "| --- | --- |",
    "| Backup | **ผ่าน** |"
  ].join("\n");
  const html = renderMarkdownToSafeHtml(md);
  assert.match(html, /<li>รายการที่หนึ่ง<\/li>/);
  assert.match(html, /<input type="checkbox" disabled checked \/> <span>ตรวจสอบ Access Review แล้ว<\/span>/);
  assert.match(html, /<input type="checkbox" disabled \/> <span>รอหลักฐานเพิ่มเติม<\/span>/);
  assert.match(html, /<ol><li>ขั้นตอนแรก<\/li><li>ขั้นตอนสอง<\/li><\/ol>/);
  assert.match(html, /<blockquote>สัมภาษณ์ IT Manager วันที่ 12 พ\.ค\.<\/blockquote>/);
  assert.match(html, /<table><thead><tr><th>หัวข้อ<\/th><th>สถานะ<\/th><\/tr><\/thead><tbody><tr><td>Backup<\/td><td><strong>ผ่าน<\/strong><\/td><\/tr><\/tbody><\/table>/);
});

test("renders inline code and fenced code blocks without interpreting inner markdown", () => {
  const md = [
    "ใช้คำสั่ง `**not bold** <tag>` ในระบบ",
    "```bash",
    "echo **raw** <script>alert(1)</script>",
    "```"
  ].join("\n");
  const html = renderMarkdownToSafeHtml(md);
  assert.match(html, /<code>\*\*not bold\*\* &lt;tag&gt;<\/code>/);
  assert.match(html, /<pre><code>echo \*\*raw\*\* &lt;script&gt;alert\(1\)&lt;\/script&gt;<\/code><\/pre>/);
});

test("escapes raw HTML and blocks unsafe javascript:/data: links (XSS protection)", () => {
  const md = [
    '<script>alert("xss")</script>',
    '<img src=x onerror="alert(1)">',
    "[click](javascript:alert(1))",
    "[data](data:text/html,<script>alert(1)</script>)",
    "[safe](https://example.com/evidence?a=1&b=2)"
  ].join("\n");
  const html = renderMarkdownToSafeHtml(md);
  assert.doesNotMatch(html, /<script>/i);
  assert.doesNotMatch(html, /<img/i);
  assert.doesNotMatch(html, /href="javascript:/i);
  assert.doesNotMatch(html, /href="data:/i);
  assert.match(html, /&lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt;/);
  assert.match(html, /<a href="https:\/\/example\.com\/evidence\?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">safe<\/a>/);
});

test("applyMarkdownFormat wraps selected text and inserts block templates", () => {
  const bold = applyMarkdownFormat("ISO 27001", 0, 9, "bold");
  assert.equal(bold.text, "**ISO 27001**");
  const task = applyMarkdownFormat("Check logs", 0, 10, "task");
  assert.equal(task.text, "- [ ] Check logs");
  const table = applyMarkdownFormat("Note", 4, 4, "table");
  assert.match(table.text, /^Note\n\| Item \| Evidence \/ Status \|/);
});

test("applyMarkdownKeyEdit continues and exits bullet, ordered, and task lists on Enter", () => {
  const bullet = applyMarkdownKeyEdit("- ข้อ 1", 7, 7, { key: "Enter" });
  assert.equal(bullet.text, "- ข้อ 1\n- ");
  assert.equal(bullet.selectionStart, 10);

  const ordered = applyMarkdownKeyEdit("1. First", 8, 8, { key: "Enter" });
  assert.equal(ordered.text, "1. First\n2. ");

  const task = applyMarkdownKeyEdit("- [x] Done", 10, 10, { key: "Enter" });
  assert.equal(task.text, "- [x] Done\n- [ ] ");

  const exitBullet = applyMarkdownKeyEdit("- item\n- ", 9, 9, { key: "Enter" });
  assert.equal(exitBullet.text, "- item\n");
  assert.equal(exitBullet.selectionStart, 7);

  const exitOrdered = applyMarkdownKeyEdit("1. ", 3, 3, { key: "Enter" });
  assert.equal(exitOrdered.text, "");
  assert.equal(exitOrdered.selectionStart, 0);

  const exitTask = applyMarkdownKeyEdit("- [ ] ", 6, 6, { key: "Enter" });
  assert.equal(exitTask.text, "");
  assert.equal(exitTask.selectionStart, 0);
});

test("applyMarkdownKeyEdit indents/outdents lists on Tab and handles Ctrl+B/I/E shortcuts", () => {
  const indented = applyMarkdownKeyEdit("- item", 6, 6, { key: "Tab" });
  assert.equal(indented.text, "  - item");
  assert.equal(indented.selectionStart, 8);

  const outdented = applyMarkdownKeyEdit("  - item", 8, 8, { key: "Tab", shiftKey: true });
  assert.equal(outdented.text, "- item");
  assert.equal(outdented.selectionStart, 6);

  assert.equal(applyMarkdownKeyEdit("plain text", 5, 5, { key: "Tab" }), null);

  const bold = applyMarkdownKeyEdit("evidence", 0, 8, { key: "b", ctrlKey: true });
  assert.equal(bold.text, "**evidence**");
  const italic = applyMarkdownKeyEdit("note", 0, 4, { key: "i", ctrlKey: true });
  assert.equal(italic.text, "*note*");
  const code = applyMarkdownKeyEdit("cmd", 0, 3, { key: "e", metaKey: true });
  assert.equal(code.text, "`cmd`");
});
