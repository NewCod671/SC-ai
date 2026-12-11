import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import ExcelJS from "exceljs";
import { exportPlanningProjectDocument, parseManloadWorkbook } from "../server/documents.js";
import { manloadAllocationHeadings } from "../shared/manload.js";

test("Manload export replaces template names and extends columns with saved team order", async t => {
  const sheetNames = ["(First Cert) M-Onsite", "(First Cert) M-Offsite"];
  const fixture = new ExcelJS.Workbook();
  for (const name of sheetNames) {
    const sheet = fixture.addWorksheet(name);
    sheet.mergeCells("F12:M12");
    for (let slot = 0; slot < 4; slot++) {
      const column = 6 + slot * 2;
      sheet.mergeCells(11, column, 11, column + 1);
      sheet.mergeCells(13, column, 13, column + 1);
      sheet.getCell(11, column).value = "Template member";
      sheet.getCell(13, column).value = "Template role";
    }
  }
  const template = await fixture.xlsx.writeBuffer();
  t.mock.method(fs, "existsSync", () => true);
  t.mock.method(Object.getPrototypeOf(fixture.xlsx), "readFile", function () {
    return this.load(template);
  });

  for (const [count, blankLastSlot] of [[2, false], [3, false], [6, false], [6, true], [6, "no-days"]]) {
    const team = Array.from({ length: count }, (_, position) => ({
      id: position + 10,
      position,
      display_name: `Saved name ${position + 1}`,
      role_title: position === 0 ? "Internship" : "Project Manager Level 1"
    }));
    if (blankLastSlot) Object.assign(team.at(-1), { display_name: "", role_title: "" });
    const memberId = team.at(-1).id;
    const { buffer } = await exportPlanningProjectDocument("manload", {
      plan: {},
      team: [...team].reverse(),
      sections: [{ id: 1, section_name: "Planning", duration_days: 3 }],
      phases: [{
        section_id: 1,
        phase_code: "A1",
        phase_name: "Review",
        member_allocations: JSON.stringify({
          onsiteSheet: blankLastSlot === "no-days" ? {} : { [memberId]: { offsiteDays: 1.5, onsiteDays: "" } },
          offsiteSheet: blankLastSlot === "no-days" ? {} : { [memberId]: { offsiteDays: "", onsiteDays: 2 } }
        })
      }]
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    assert.equal(workbook.worksheets.length,1);
    for (const name of ["Manload Plan & Tracking"]) {
      const sheet = workbook.getWorksheet(name);
      const lastColumn = 5 + count * 2;
      assert.equal(sheet.getCell(12, lastColumn).master.address, "F12");
      assert.equal(sheet.getCell(12, lastColumn + 1).isMerged, false);
      assert.equal(sheet.getCell(14, lastColumn + 1).value, null);
      for (const [slot, member] of team.entries()) {
        const column = 6 + slot * 2;
        assert.equal(sheet.getCell(11, column).value, member.display_name);
        assert.equal(sheet.getCell(13, column).value, member.role_title);
        assert.deepEqual(
          [sheet.getCell(14, column).value, sheet.getCell(14, column + 1).value],
          manloadAllocationHeadings(slot)
        );
      }
    }
    const imported = await parseManloadWorkbook(buffer.toString("base64"));
    assert.equal(imported.team.length, count);
    assert.equal(imported.sheets.onsite.sections[0].tasks[0].mandays, blankLastSlot === "no-days" ? 0 : 3.5);
    assert.equal(imported.sheets.offsite.sections[0].tasks[0].mandays, blankLastSlot === "no-days" ? 0 : 3.5);
  }
});
