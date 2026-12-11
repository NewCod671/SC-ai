import test from "node:test";
import assert from "node:assert/strict";
import {proposeTimeline} from "../shared/timeline-plan.js";
import {workingDaysBetween} from "../server/planning-data.js";
test("timeline derives ordered dates and phase buffers from Manload, skipping weekends",()=>{
  const sections=[{id:1,section_name:"Phase 1",duration_days:5},{id:2,section_name:"Phase 2",duration_days:3}];
  const tasks=[{id:1,section_id:1,mandays:4,teamAllocations:[{onsiteDays:2},{offsiteDays:2}]},{id:2,section_id:1,mandays:1},{id:3,section_id:2,mandays:1.5}];
  const p=proposeTimeline("2026-11-28",sections,tasks);
  assert.equal(p.startDate,"2026-11-30");
  assert.equal(p.endDate,"2026-12-09");
  assert.deepEqual(p.dates.map(d=>[d.id,d.startDate,d.endDate,d.workingDays]),[[1,"2026-11-30","2026-12-01",2],[2,"2026-12-04","2026-12-04",1],[3,"2026-12-07","2026-12-08",2]]);
  for(const d of p.dates)assert.equal(workingDaysBetween(d.startDate,d.endDate),d.workingDays);
  assert.equal(tasks[0].start_date,undefined);
});
test("timeline rejects invalid dates, unknown task groups and overbooked phases",()=>{
  const s=[{id:1,section_name:"Phase 1",duration_days:2}];
  assert.throws(()=>proposeTimeline("2026-02-30",s,[{id:1,section_id:1,mandays:1}]),/valid/);
  assert.throws(()=>proposeTimeline("2026-11-27",s,[{id:1,section_id:2,mandays:1}]),/Assign every/);
  assert.throws(()=>proposeTimeline("2026-11-27",s,[{id:1,section_id:1,mandays:3}]),/exceed/);
});
