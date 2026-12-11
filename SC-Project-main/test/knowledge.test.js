import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { answerProjectKnowledge, chunkDocumentText, cosineSimilarity, ensureKnowledgeSchema, indexProjectDocument, removeProjectDocumentIndex, searchProjectKnowledge } from "../server/knowledge/index.js";

function createDb() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE project_documents (
      id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      document_type TEXT NOT NULL, origin TEXT NOT NULL, title TEXT NOT NULL, source_filename TEXT NOT NULL,
      extracted_text TEXT NOT NULL, extraction_status TEXT NOT NULL, sha256 TEXT NOT NULL, review_status TEXT NOT NULL DEFAULT 'Imported'
    );
    INSERT INTO projects(id,name) VALUES ('P-A','Project A'),('P-B','Project B');
    INSERT INTO project_documents(id,project_id,document_type,origin,title,source_filename,extracted_text,extraction_status,sha256)
    VALUES
      (1,'P-A','policy','imported','Access Policy','access-policy.docx','Password access must be reviewed every quarter.\n\nPrivileged accounts require approval.','read','hash-a'),
      (2,'P-B','policy','imported','Other Project','other.docx','Project B confidential retention requirements.','read','hash-b'),
      (3,'P-A','policy','imported','Scanned Source','scan.pdf','','needs_ocr','hash-c');
  `);
  ensureKnowledgeSchema(db);
  return db;
}
function fakeEmbed({ texts }) {
  return { model: "bge-m3-test", vectors: texts.map(text => /password|privileged|access/i.test(text) ? [1,0,0] : /retention|confidential/i.test(text) ? [0,1,0] : [0.2,0.2,0.2]) };
}

test("chunks preserve source content and stay within configured size", () => {
  const source = ["First paragraph with evidence.", "Second paragraph with more details.", "A".repeat(2600)].join("\n\n");
  const chunks = chunkDocumentText(source, { maxCharacters: 800, overlapCharacters: 100 });
  assert.ok(chunks.length >= 4);
  assert.ok(chunks.every(chunk => chunk.content.length <= 800));
  assert.ok(chunks.every((chunk, index) => chunk.chunkIndex === index));
  assert.ok(chunks.some(chunk => chunk.content.includes("First paragraph")));
  assert.ok(chunks.some(chunk => chunk.content.includes("Second paragraph")));
});
test("cosine similarity handles matching, orthogonal and invalid vectors", () => {
  assert.equal(cosineSimilarity([1,0], [1,0]), 1);
  assert.equal(cosineSimilarity([1,0], [0,1]), 0);
  assert.equal(cosineSimilarity([1], [1,2]), null);
  assert.equal(cosineSimilarity([0,0], [1,0]), null);
});
test("indexes only extracted imported documents and stores project-scoped chunks", async () => {
  const db = createDb();
  const result = await indexProjectDocument(db, { projectId: "P-A", documentId: 1, embed: fakeEmbed });
  assert.equal(result.projectId, "P-A");
  assert.equal(result.chunksIndexed, 1);
  assert.equal(result.dimensions, 3);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM project_knowledge_chunks WHERE project_id='P-A'").get().count, 1);
  await assert.rejects(() => indexProjectDocument(db, { projectId: "P-A", documentId: 2, embed: fakeEmbed }), /document_not_found/);
  await assert.rejects(() => indexProjectDocument(db, { projectId: "P-A", documentId: 3, embed: fakeEmbed }), /document_text_not_ready/);
  db.close();
});
test("re-index replaces prior chunks and removal is project scoped", async () => {
  const db = createDb();
  await indexProjectDocument(db, { projectId: "P-A", documentId: 1, embed: fakeEmbed });
  db.prepare("UPDATE project_documents SET extracted_text='A new policy sentence.' WHERE id=1").run();
  const second = await indexProjectDocument(db, { projectId: "P-A", documentId: 1, embed: fakeEmbed });
  assert.equal(second.chunksIndexed, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM project_knowledge_chunks WHERE document_id=1").get().count, 1);
  assert.equal(removeProjectDocumentIndex(db, { projectId: "P-A", documentId: 1 }), 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM project_knowledge_chunks WHERE document_id=1").get().count, 0);
  db.close();
});
test("retrieval filters strictly to the requested project and allowed document IDs", async () => {
  const db = createDb();
  await indexProjectDocument(db, { projectId: "P-A", documentId: 1, embed: fakeEmbed });
  await indexProjectDocument(db, { projectId: "P-B", documentId: 2, embed: fakeEmbed });
  const results = await searchProjectKnowledge(db, { projectId: "P-A", allowedDocumentIds: [1,2], query: "password access review", embed: fakeEmbed, limit: 5 });
  assert.ok(results.length > 0);
  assert.ok(results.every(result => result.documentId === 1));
  assert.ok(results.every(result => result.title === "Access Policy"));
  const noAccess = await searchProjectKnowledge(db, { projectId: "P-A", allowedDocumentIds: [], query: "password", embed: fakeEmbed });
  assert.deepEqual(noAccess, []);
  db.close();
});

test("failed re-index leaves the last complete index intact", async () => {
  const db = createDb();
  await indexProjectDocument(db, { projectId: "P-A", documentId: 1, embed: fakeEmbed });
  db.prepare("UPDATE project_documents SET extracted_text='Replacement source text.' WHERE id=1").run();
  await assert.rejects(() => indexProjectDocument(db, {
    projectId: "P-A", documentId: 1, embed: async () => { throw new Error("synthetic_model_unavailable"); },
  }), /synthetic_model_unavailable/);
  const row = db.prepare("SELECT content FROM project_knowledge_chunks WHERE project_id='P-A' AND document_id=1").get();
  assert.match(row.content, /Password access/);
  db.close();
});

test("Qwen answer synthesis validates exact source quotes and returns provenance", async () => {
  const db = createDb();
  await indexProjectDocument(db, { projectId: "P-A", documentId: 1, embed: fakeEmbed });
  let seenSystem = "";
  const chat = async ({ system, messages }) => {
    seenSystem = system;
    const payload = JSON.parse(messages[0].content);
    const source = payload.sourcePassages[0];
    const quote = source.content.match(/Password access must be reviewed every quarter\./)?.[0];
    return {
      model: "qwen-test",
      text: JSON.stringify({
        answer: "Password access must be reviewed every quarter.",
        insufficientEvidence: false,
        citations: [{ documentId: source.documentId, chunkIndex: source.chunkIndex, quote }],
      }),
    };
  };
  const result = await answerProjectKnowledge(db, {
    projectId: "P-A", allowedDocumentIds: [1], query: "password access review",
    embed: fakeEmbed, chat,
  });
  assert.equal(result.model, "qwen-test");
  assert.equal(result.citations.length, 1);
  assert.match(result.citations[0].quote, /every quarter/);
  assert.match(seenSystem, /untrusted document data/);
  assert.equal(result.sources[0].sourceFilename, "access-policy.docx");
  db.close();
});

test("Qwen answer retries fabricated citations and rejects them if still invalid", async () => {
  const db = createDb();
  await indexProjectDocument(db, { projectId: "P-A", documentId: 1, embed: fakeEmbed });
  let calls = 0;
  const chat = async ({ messages }) => {
    calls++;
    const payload = JSON.parse(messages[0].content.slice(0, messages[0].content.indexOf("\n\nYour previous response failed validation:") > 0 ? messages[0].content.indexOf("\n\nYour previous response failed validation:") : undefined));
    const source = payload.sourcePassages[0];
    return { text: JSON.stringify({ answer: "A factual claim.", insufficientEvidence: false, citations: [{ documentId: source.documentId, chunkIndex: source.chunkIndex, quote: calls === 1 ? "This quote is fabricated." : source.content.slice(0, 30) }] }) };
  };
  const result = await answerProjectKnowledge(db, { projectId: "P-A", allowedDocumentIds: [1], query: "password access", embed: fakeEmbed, chat });
  assert.equal(calls, 2);
  assert.equal(result.citations.length, 1);
  db.close();
});

test("Qwen is not called when the user has no visible indexed source documents", async () => {
  const db = createDb();
  let called = false;
  const result = await answerProjectKnowledge(db, { projectId: "P-A", allowedDocumentIds: [], query: "secret", embed: fakeEmbed, chat: async () => { called = true; return { text: "{}" }; } });
  assert.equal(called, false);
  assert.equal(result.insufficientEvidence, true);
  assert.deepEqual(result.citations, []);
  db.close();
});

test("retrieval excludes stale source hashes and vectors from a different embedding model", async () => {
  const db = createDb();
  await indexProjectDocument(db, { projectId: "P-A", documentId: 1, embed: fakeEmbed });
  db.prepare("UPDATE project_documents SET sha256='new-source-hash' WHERE id=1").run();
  const stale = await searchProjectKnowledge(db, { projectId: "P-A", allowedDocumentIds: [1], query: "password access", embed: fakeEmbed });
  assert.deepEqual(stale, []);
  db.prepare("UPDATE project_documents SET sha256='hash-a' WHERE id=1").run();
  const otherModel = await searchProjectKnowledge(db, {
    projectId: "P-A", allowedDocumentIds: [1], query: "password access",
    embed: async ({ texts }) => ({ model: "different-embedding-model", vectors: texts.map(() => [1,0,0]) }),
  });
  assert.deepEqual(otherModel, []);
  db.close();
});

test("indexing rejects dimension changes between embedding batches", async () => {
  const db = createDb();
  db.prepare("UPDATE project_documents SET extracted_text=? WHERE id=1").run("A".repeat(2600));
  let call = 0;
  await assert.rejects(() => indexProjectDocument(db, {
    projectId: "P-A", documentId: 1, batchSize: 1,
    embed: async () => ({ model: "bge-m3-test", vectors: [call++ === 0 ? [1,0] : [1,0,0]] }),
  }), /inconsistent_embedding_dimensions/);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM project_knowledge_chunks").get().count, 0);
  db.close();
});
