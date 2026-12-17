import test from "node:test";
import assert from "node:assert/strict";
import {activeReport, startReport, reportJob} from "../server/report-jobs.js";

test("report can be resumed while Colab is pending and saves only once", async () => {
  let finish;
  let calls = 0;
  const pending = new Promise(resolve => {finish = resolve});
  const generate = () => { calls++; return pending; };
  const id = startReport("A", 1, generate);
  assert.equal(startReport("A", 1, generate), id);
  assert.equal(activeReport("A", 1), id);
  assert.equal(reportJob("A", 1, id).status,"running");
  assert.equal(reportJob("A", 2, id), undefined);
  assert.equal(reportJob("B", 1, id), undefined);
  finish({document:{id:12},warning:"Check impacts"});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls,1);
  assert.equal(activeReport("A", 1), undefined);
  const job = reportJob("A", 1, id);
  assert.equal(job.status,"done");
  assert.equal(job.documentId,12);
  assert.equal(job.warning,"Check impacts");
});
