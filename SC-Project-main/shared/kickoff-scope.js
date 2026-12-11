export function kickoffScope(...sources) {
  return sources.map(value => String(value ?? "").trim()).find(value =>
    value && !/\bcomplete manload generated and saved\b/i.test(value)
  ) || "";
}
