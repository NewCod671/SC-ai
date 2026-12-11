export const reportFields = [
  ["displayName", "Full name for documents", 120],
  ["title", "Professional role", 120],
  ["level", "Seniority / grade", 80],
  ["email", "Work email", 254],
  ["phone", "Work phone", 80],
  ["biography", "Professional summary", 4000],
  ["education", "Educational qualifications", 2000],
  ["experience", "Project experience", 6000],
  ["skills", "Skills (one per line)", 4000],
  ["certifications", "Certifications (one per line)", 4000]
];

export function normalizeReportProfile(input) {
  const result = {};
  for (const [key, label, limit] of reportFields) {
    const value = input?.[key];
    if (typeof value !== "string" || value.length > limit) throw new Error("Check the field “" + label + "” (maximum " + limit + " characters).");
    result[key] = value.trim();
  }
  if (result.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.email)) throw new Error("Enter a valid work email.");
  return result;
}
