import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fieldRegistry from "../shared/fieldRegistry.json" with { type: "json" };
import { masterTemplateFields } from "../shared/masterTemplateFields.js";
import dossierFieldRegistry from "../shared/dossierFields.json" with { type: "json" };

const legacy = JSON.parse(fs.readFileSync(new URL("../shared/masterTemplateFields.json", import.meta.url), "utf8"));

test("field registry is the runtime source for existing document templates", () => {
  assert.equal(fieldRegistry.version, 1);
  assert.equal(fieldRegistry.templateCount, 4);
  assert.equal(fieldRegistry.templateTokenCount, 238);
  assert.deepEqual(masterTemplateFields, fieldRegistry.templates);
  assert.deepEqual(Object.keys(masterTemplateFields).sort(), Object.keys(legacy).sort());
  for (const [templateKey, template] of Object.entries(legacy)) {
    const current = masterTemplateFields[templateKey];
    assert.equal(current.file, template.file);
    assert.equal(current.label, template.label);
    assert.equal(current.tokens.length, template.tokens.length);
    for (const token of template.tokens) {
      const registered = current.tokens.find(item => item.token === token.token);
      assert.ok(registered, `unregistered token ${templateKey}:${token.token}`);
      assert.equal(registered.label, token.label);
      assert.equal(registered.group, token.group);
      assert.equal(registered.multiline, token.multiline);
    }
  }
});

test("every exporter placeholder resolves to a registry field and document location", () => {
  let count = 0;
  for (const [templateKey, template] of Object.entries(masterTemplateFields)) {
    for (const token of template.tokens) {
      count++;
      assert.ok(token.fieldId, `missing fieldId for ${templateKey}:${token.token}`);
      const field = fieldRegistry.fields[token.fieldId];
      assert.ok(field, `missing registry field ${token.fieldId}`);
      assert.ok(field.documentLocations.some(location => location.templateKey === templateKey && location.token === token.token));
      if (field.mappingStatus === "mapped") assert.ok(field.dossierPath && field.storage);
      else assert.equal(field.dossierPath, null);
    }
  }
  assert.equal(count, fieldRegistry.templateTokenCount);
});

test("canonical mapped fields target only dossier schema columns", () => {
  const mapped = Object.values(fieldRegistry.fields).filter(field => field.mappingStatus === "mapped");
  assert.equal(mapped.length, fieldRegistry.canonicalFieldCount);
  for (const field of mapped) {
    assert.match(field.storage, /^(clients|engagements)\.[a-z_]+$/);
    assert.ok(field.dossierPath.startsWith("client.") || field.dossierPath.startsWith("engagement."));
  }
  assert.equal(fieldRegistry.fields["engagement.standards"].storage, "engagements.standards_json");
  assert.equal(fieldRegistry.fields["engagement.departments"].storage, "engagements.departments_json");
  assert.equal(fieldRegistry.fields["engagement.sites"].storage, "engagements.sites_json");
  for (const field of mapped) assert.ok(field.label, `missing display label for ${field.fieldId}`);
  assert.deepEqual(fieldRegistry.fields["engagement.certification_type"].options.map(option=>option.value), ["first","surveillance","recert"]);
  assert.deepEqual(fieldRegistry.fields["engagement.delivery_mode"].options.map(option=>option.value), ["onsite","offsite","hybrid"]);
});

test("frontend Dossier field projection stays in sync with canonical registry", () => {
  const expected = Object.values(fieldRegistry.fields)
    .filter(field => field.mappingStatus === "mapped" && field.dossierPath && field.label)
    .map(({fieldId,dossierPath,label,type,options})=>({fieldId,dossierPath,label,type,...(options?{options}:{})}));
  assert.equal(dossierFieldRegistry.version,1);
  assert.deepEqual(dossierFieldRegistry.fields,expected);
});
