export function normalizeCountryName(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z]/gi, "")
    .toUpperCase();
}

export function createAnswerDatabase(countryNames, targetName) {
  const targetLength = normalizeCountryName(targetName).length;
  return [...new Set(countryNames)]
    .map((name) => ({ name, normalized: normalizeCountryName(name) }))
    .filter((country) => country.normalized.length === targetLength)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getMatchingCountries(database, prefix) {
  const normalizedPrefix = normalizeCountryName(prefix);
  return database.filter((country) => country.normalized.startsWith(normalizedPrefix));
}

export function getAvailableNextLetters(database, prefix) {
  const normalizedPrefix = normalizeCountryName(prefix);
  const letters = new Set();

  for (const country of getMatchingCountries(database, normalizedPrefix)) {
    const nextLetter = country.normalized[normalizedPrefix.length];
    if (nextLetter) letters.add(nextLetter);
  }

  return [...letters].sort();
}

export function resolveCompletedCountry(database, prefix) {
  const normalizedPrefix = normalizeCountryName(prefix);
  return database.find((country) => country.normalized === normalizedPrefix) || null;
}

export function expandForcedPrefix(database, prefix) {
  let expandedPrefix = normalizeCountryName(prefix);

  while (expandedPrefix) {
    const matches = getMatchingCountries(database, expandedPrefix);
    if (matches.length === 1) return matches[0].normalized;

    const nextLetters = getAvailableNextLetters(database, expandedPrefix);
    if (nextLetters.length !== 1) return expandedPrefix;
    expandedPrefix += nextLetters[0];
  }

  return expandedPrefix;
}

export function applyLetter(database, prefix, letter) {
  const normalizedPrefix = normalizeCountryName(prefix);
  const normalizedLetter = normalizeCountryName(letter).slice(0, 1);
  if (!normalizedLetter) return normalizedPrefix;

  const allowed = getAvailableNextLetters(database, normalizedPrefix);
  return allowed.includes(normalizedLetter)
    ? `${normalizedPrefix}${normalizedLetter}`
    : normalizedPrefix;
}

export function removeLastLetter(prefix) {
  return normalizeCountryName(prefix).slice(0, -1);
}
