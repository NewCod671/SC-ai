export function normalizeProfileLevel(value) {
  const level = String(value || "").trim();
  if (!/^[1-9]\d{0,2}$/.test(level)) return null;
  return level;
}

export function formatProfessionalRole(title, level) {
  const role = String(title || "").trim();
  const normalizedLevel = normalizeProfileLevel(level);
  if (!role || !normalizedLevel) return role;
  if (new RegExp(`\\bLevel\\s+${normalizedLevel}\\s*$`, "i").test(role)) return role;
  return `${role} Level ${normalizedLevel}`;
}

function profileList(value) {
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function createTeamProfileDraft(profile = {}) {
  return {
    displayName: profile.display_name || "",
    title: profile.title || "",
    responsibilities: profile.responsibilities || "",
    level: profile.level || "",
    workPhone: profile.work_phone || "",
    workEmail: profile.work_email || "",
    biography: profile.biography || "",
    education: profile.education || "",
    experience: profile.experience || "",
    skills: profileList(profile.skills_json).join("\n"),
    certifications: profileList(profile.certifications_json).join("\n")
  };
}

export function isTeamProfileDraftDirty(profile, draft) {
  const original = createTeamProfileDraft(profile);
  return Object.keys(original).some(key => String(draft?.[key] || "") !== original[key]);
}
