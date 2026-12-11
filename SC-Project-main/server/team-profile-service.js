export function deleteTeamProfileRecord(db, profileId) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const profile = db.prepare("SELECT id FROM people WHERE id=?").get(profileId);
    if (!profile) {
      db.exec("ROLLBACK");
      return null;
    }
    const certificates = db.prepare("SELECT filename FROM team_profile_certificates WHERE person_id=?").all(profileId);
    db.prepare("DELETE FROM people WHERE id=?").run(profileId);
    db.exec("COMMIT");
    return certificates.map(item => item.filename);
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch {}
    throw error;
  }
}
