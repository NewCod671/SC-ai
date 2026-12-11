import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { deleteTeamProfileRecord } from "../server/team-profile-service.js";

test("deleting a Team Profile cascades its certificate records in one transaction", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON");
  db.exec("CREATE TABLE people(id INTEGER PRIMARY KEY)");
  db.exec("CREATE TABLE team_profile_certificates(id INTEGER PRIMARY KEY, person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE, filename TEXT NOT NULL)");
  db.prepare("INSERT INTO people(id) VALUES(?)").run(7);
  db.prepare("INSERT INTO team_profile_certificates(person_id,filename) VALUES(?,?)").run(7, "certificate-7.jpg");

  assert.deepEqual(deleteTeamProfileRecord(db, 7), ["certificate-7.jpg"]);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM people").get().count, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM team_profile_certificates").get().count, 0);
  assert.equal(deleteTeamProfileRecord(db, 7), null);
  db.close();
});
