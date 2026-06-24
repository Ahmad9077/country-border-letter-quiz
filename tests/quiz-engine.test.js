import test from "node:test";
import assert from "node:assert/strict";
import {
  applyLetter,
  createAnswerDatabase,
  expandForcedPrefix,
  getAvailableNextLetters,
  getMatchingCountries,
  normalizeCountryName,
  removeLastLetter,
  resolveCompletedCountry
} from "../quiz-engine.js";

const countries = [
  "France",
  "Greece",
  "Brazil",
  "Brunei",
  "United States",
  "United Kingdom",
  "Niger",
  "Nigeria"
];

test("normalizes spaces and punctuation for letter play", () => {
  assert.equal(normalizeCountryName("United States"), "UNITEDSTATES");
  assert.equal(normalizeCountryName("Timor-Leste"), "TIMORLESTE");
});

test("answer database only includes countries with the target answer length", () => {
  const database = createAnswerDatabase(countries, "France");
  assert.deepEqual(database.map((country) => country.name), ["Brazil", "Brunei", "France", "Greece"]);
});

test("available letters always continue at least one country", () => {
  const database = createAnswerDatabase(countries, "France");
  assert.deepEqual(getAvailableNextLetters(database, ""), ["B", "F", "G"]);
  assert.deepEqual(getAvailableNextLetters(database, "B"), ["R"]);
  assert.deepEqual(getAvailableNextLetters(database, "BR"), ["A", "U"]);
  assert.deepEqual(getMatchingCountries(database, "BR").map((country) => country.name), ["Brazil", "Brunei"]);
});

test("invalid letters are ignored and valid letters extend the prefix", () => {
  const database = createAnswerDatabase(countries, "France");
  assert.equal(applyLetter(database, "", "Z"), "");
  assert.equal(applyLetter(database, "", "F"), "F");
  assert.equal(applyLetter(database, "F", "R"), "FR");
  assert.equal(removeLastLetter("FR"), "F");
});

test("a complete country is resolved exactly", () => {
  const database = createAnswerDatabase(countries, "France");
  assert.equal(resolveCompletedCountry(database, "FRANCE")?.name, "France");
  assert.equal(resolveCompletedCountry(database, "FRAN"), null);
});

test("forced paths expand until a branch or the only remaining country", () => {
  const database = createAnswerDatabase(countries, "France");
  assert.equal(expandForcedPrefix(database, "F"), "FRANCE");
  assert.equal(expandForcedPrefix(database, "B"), "BR");
  assert.equal(expandForcedPrefix(database, "BRA"), "BRAZIL");
});
