// Visual identity only: tolerate known presentation prefixes; do not strip suffixes,
// match a family, guess a manufacturer, or rewrite the imported inventory.
export const normalizeEquipmentName = (value?: string | null) =>
  (value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

export function visualModelKeys(vendor?: string | null, model?: string | null, role?: string) {
  const maker = normalizeEquipmentName(vendor);
  const name = normalizeEquipmentName(model);
  if (!maker || !name) return [];
  const names = new Set([name]);
  const prefixes = [maker, ...(role ? [role] : [])];
  // At most one pass for each prefix, including "OLT Huawei ..." and "Huawei OLT ...".
  for (const prefix of prefixes) {
    for (const candidate of [...names]) {
      if (candidate.startsWith(prefix + ' ')) names.add(candidate.slice(prefix.length + 1));
    }
  }
  if (role && name.startsWith(role + ' ')) {
    const rest = name.slice(role.length + 1);
    if (rest.startsWith(maker + ' ')) names.add(rest.slice(maker.length + 1));
  }
  return [...names].map(candidate => maker + '\0' + candidate);
}
