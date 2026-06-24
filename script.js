import {
  applyLetter,
  createAnswerDatabase,
  expandForcedPrefix,
  getAvailableNextLetters,
  normalizeCountryName,
  removeLastLetter,
  resolveCompletedCountry
} from "./quiz-engine.js";

const QUIZ_ID = "border-detective";
const ROUND_SIZE = 15;
const MAP_WIDTH = 960;
const MAP_HEIGHT = 520;
const ADAPTIVE_READY_TIMEOUT_MS = 3000;
const SESSION_STORAGE_KEY = `${QUIZ_ID}:active-session:v1`;
const isChallengeMode = Boolean(new URLSearchParams(window.location.search).get("challenge_session"));

const excludedNames = new Set([
  "Antarctica",
  "Fr. S. Antarctic Lands",
  "N. Cyprus",
  "Somaliland",
  "W. Sahara"
]);

const normalizedNames = new Map([
  ["Bosnia and Herz.", "Bosnia and Herzegovina"],
  ["Central African Rep.", "Central African Republic"],
  ["Congo", "Republic of the Congo"],
  ["Czechia", "Czech Republic"],
  ["Dem. Rep. Congo", "Democratic Republic of the Congo"],
  ["Dominican Rep.", "Dominican Republic"],
  ["Eq. Guinea", "Equatorial Guinea"],
  ["eSwatini", "Eswatini"],
  ["Lao PDR", "Laos"],
  ["S. Sudan", "South Sudan"],
  ["Solomon Is.", "Solomon Islands"],
  ["Timor-Leste", "East Timor"],
  ["United States of America", "United States"]
]);

const largeIslandCountries = new Set([
  "Australia",
  "Cuba",
  "Iceland",
  "Ireland",
  "Japan",
  "Madagascar",
  "New Zealand",
  "Philippines",
  "Sri Lanka",
  "Taiwan",
  "United Kingdom"
]);

const blockedQuizCountryNames = new Set(["Israel"]);

const elements = {
  quizPanel: document.querySelector("#quiz-panel"),
  resultsPanel: document.querySelector("#results-panel"),
  questionLabel: document.querySelector("#question-label"),
  scoreValue: document.querySelector("#score-value"),
  progressBar: document.querySelector("#progress-bar"),
  mapStage: document.querySelector("#map-stage"),
  instruction: document.querySelector("#instruction"),
  answerSlots: document.querySelector("#answer-slots"),
  letterGrid: document.querySelector("#letter-grid"),
  undoButton: document.querySelector("#undo-button"),
  resetButton: document.querySelector("#reset-button"),
  confirmationActions: document.querySelector("#confirmation-actions"),
  submitButton: document.querySelector("#submit-button"),
  confirmationResetButton: document.querySelector("#confirmation-reset-button"),
  dontKnowButton: document.querySelector("#dont-know-button"),
  feedback: document.querySelector("#feedback"),
  nextButton: document.querySelector("#next-button"),
  playAgainButton: document.querySelector("#play-again-button"),
  resultTitle: document.querySelector("#result-title"),
  resultMessage: document.querySelector("#result-message"),
  finalScore: document.querySelector("#final-score"),
  reviewList: document.querySelector("#review-list")
};

let topology;
let geometries = [];
let countries = [];
let quizCountries = [];
let quiz = [];
let currentIndex = 0;
let score = 0;
let answers = [];
let prefix = "";
let locked = false;
let answerDatabase = [];
let assignmentDifficulty = "medium";
let challengeState = null;
let challengeCountry = null;
let challengeAnswer = null;
let challengeLastTurnId = null;
let challengeRevealTimer = null;

const accessReady = window.QuizzesHubAccessReady || Promise.reject(new Error("Missing Quizzes Hub access guard."));
accessReady
  .then((access) => {
    assignmentDifficulty = normalizeDifficulty(access?.difficulty);
    return init();
  })
  .catch(showAccessMessage);

async function init() {
  try {
    const response = await fetch("assets/maps/countries-50m.json?v=1");
    if (!response.ok) throw new Error(`Map request failed with ${response.status}`);
    topology = await response.json();
    geometries = topology.objects.countries.geometries;
    countries = buildCountryDataset();
    quizCountries = countries.filter(isQuizEligibleCountry);

    if (quizCountries.length < ROUND_SIZE) {
      throw new Error("The country dataset does not contain enough quiz countries.");
    }

    if (isChallengeMode) {
      await initChallengeMode();
      return;
    }

    await waitForAdaptiveReady();
    startQuiz();
  } catch (error) {
    console.error(error);
    elements.quizPanel.replaceChildren(createMessage("Could not load the country border dataset. Please refresh the page."));
  }
}

function buildCountryDataset() {
  const featureCollection = topojson.feature(topology, topology.objects.countries);
  const adjacency = topojson.neighbors(geometries);

  return geometries
    .map((geometry, index) => {
      const rawName = geometry.properties.name;
      return {
        id: geometry.id,
        index,
        rawName,
        name: normalizedNames.get(rawName) || rawName,
        feature: featureCollection.features[index],
        neighborCount: adjacency[index].filter((neighborIndex) => (
          !excludedNames.has(geometries[neighborIndex].properties.name)
        )).length
      };
    })
    .filter((country) => !excludedNames.has(country.rawName))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function isQuizEligibleCountry(country) {
  if (blockedQuizCountryNames.has(country.name)) return false;
  return country.neighborCount > 0 || largeIslandCountries.has(country.name);
}

function startQuiz() {
  if (restoreSession()) return;

  const questions = quizCountries.map((country) => ({ key: country.name, country }));
  const selected = window.QuizzesHubAdaptive?.selectQuestions?.(questions, ROUND_SIZE);
  quiz = Array.isArray(selected) && selected.length === ROUND_SIZE
    ? selected.map((item) => item.country).filter(Boolean)
    : shuffle(quizCountries).slice(0, ROUND_SIZE);

  if (quiz.length !== ROUND_SIZE) {
    quiz = shuffle(quizCountries).slice(0, ROUND_SIZE);
  }

  currentIndex = 0;
  score = 0;
  answers = [];
  prefix = "";
  locked = false;
  elements.resultsPanel.hidden = true;
  elements.quizPanel.hidden = false;
  saveSession();
  renderQuestion();
}

function renderQuestion() {
  const country = isChallengeMode ? challengeCountry : quiz[currentIndex];
  if (!country) return;

  const savedAnswer = isChallengeMode ? challengeAnswer : answers[currentIndex];
  locked = Boolean(savedAnswer);
  if (!locked && !prefix) {
    answerDatabase = createAnswerDatabase(countries.map((item) => item.name));
  }
  const completed = resolveCompletedCountry(answerDatabase, prefix);

  const canAnswer = !isChallengeMode || window.QuizzesHubChallenge?.canAnswer?.();
  elements.questionLabel.textContent = isChallengeMode
    ? `${getChallengeTurnLabel()} · Border ${challengeState.current_turn_index + 1}`
    : `Country ${currentIndex + 1} of ${ROUND_SIZE}`;
  elements.scoreValue.textContent = isChallengeMode ? getMyWrongCount() : score;
  elements.progressBar.style.width = isChallengeMode
    ? `${Math.min(getMyWrongCount(), 3) / 3 * 100}%`
    : `${((currentIndex + (savedAnswer ? 1 : 0)) / ROUND_SIZE) * 100}%`;
  elements.instruction.textContent = isChallengeMode && !canAnswer
    ? `Waiting for ${getCurrentPlayerName()} to answer.`
    : "Tap the letters to name this country.";

  renderMap(country);
  renderAnswerSlots(savedAnswer?.skipped ? country.name : savedAnswer?.selectedText || completed?.name || prefix);
  elements.feedback.hidden = true;
  elements.feedback.className = "feedback";
  elements.nextButton.hidden = true;
  elements.confirmationActions.hidden = true;
  elements.dontKnowButton.hidden = locked || !canAnswer;
  elements.letterGrid.replaceChildren();
  elements.undoButton.disabled = locked || !prefix || !canAnswer;
  elements.resetButton.disabled = locked || !prefix || !canAnswer;

  if (savedAnswer) {
    renderFeedback(savedAnswer.correct, country, savedAnswer.selectedText);
    if (!isChallengeMode) {
      elements.nextButton.hidden = false;
      elements.nextButton.textContent = currentIndex === ROUND_SIZE - 1 ? "See results" : "Next country";
    }
    return;
  }

  if (isChallengeMode && !canAnswer) return;

  if (completed) {
    const hasLongerCountry = getAvailableNextLetters(answerDatabase, prefix).length > 0;
    elements.instruction.textContent = hasLongerCountry
      ? `Submit ${completed.name}, continue spelling, or reset.`
      : `Submit ${completed.name}, or reset the letters.`;
    elements.undoButton.disabled = true;
    elements.confirmationActions.hidden = false;
  }

  const letters = getAvailableNextLetters(answerDatabase, prefix);
  for (const letter of letters) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "letter-button";
    button.textContent = letter;
    button.setAttribute("aria-label", `Choose letter ${letter}`);
    button.addEventListener("click", () => chooseLetter(letter));
    elements.letterGrid.append(button);
  }
}

function renderMap(country) {
  elements.mapStage.replaceChildren();
  const projection = d3.geoMercator().fitExtent(
    [[60, 35], [MAP_WIDTH - 60, MAP_HEIGHT - 35]],
    country.feature
  );
  const path = d3.geoPath(projection);
  const svg = d3.select(elements.mapStage)
    .append("svg")
    .attr("viewBox", `0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`)
    .attr("preserveAspectRatio", "xMidYMid meet")
    .attr("aria-hidden", "true");

  svg.append("path")
    .datum(country.feature)
    .attr("class", "map-target")
    .attr("d", path);
}

function renderAnswerSlots(enteredValue) {
  elements.answerSlots.replaceChildren();
  const displayName = String(enteredValue || "").toUpperCase();

  if (!displayName) {
    const slot = document.createElement("span");
    slot.className = "answer-slot";
    elements.answerSlots.append(slot);
    return;
  }

  for (const character of displayName) {
    if (!/[A-Z]/.test(character)) {
      const gap = document.createElement("span");
      gap.className = "word-gap";
      gap.setAttribute("aria-hidden", "true");
      elements.answerSlots.append(gap);
      continue;
    }

    const slot = document.createElement("span");
    slot.className = "answer-slot filled";
    slot.textContent = character;
    elements.answerSlots.append(slot);
  }
}

function chooseLetter(letter) {
  if (locked || (isChallengeMode && !window.QuizzesHubChallenge?.canAnswer?.())) return;
  prefix = applyLetter(answerDatabase, prefix, letter);
  prefix = expandForcedPrefix(answerDatabase, prefix);
  saveSession();
  renderQuestion();
}

function confirmAnswer() {
  if (locked) return;
  const completed = resolveCompletedCountry(answerDatabase, prefix);
  if (!completed) return;
  void submitAnswer(completed.name);
}

function dontKnowAnswer() {
  if (locked) return;
  void submitAnswer("I don’t know", { skipped: true });
}

async function submitAnswer(selectedText, { skipped = false } = {}) {
  if (locked) return;
  const country = isChallengeMode ? challengeCountry : quiz[currentIndex];
  if (!country) return;

  locked = true;
  const correct = normalizeCountryName(selectedText) === normalizeCountryName(country.name);
  const answer = {
    questionKey: country.name,
    country,
    selectedText,
    correct,
    skipped
  };

  if (isChallengeMode) {
    challengeAnswer = answer;
    renderQuestion();
    const result = await window.QuizzesHubChallenge.submitAnswer({
      answerText: selectedText,
      isCorrect: correct
    });
    if (!result.ok) {
      locked = false;
      challengeAnswer = null;
      elements.feedback.hidden = false;
      elements.feedback.className = "feedback wrong";
      elements.feedback.textContent = result.reason || "Could not submit the answer.";
    }
    return;
  }

  answers[currentIndex] = answer;
  if (correct) score += 1;
  elements.scoreValue.textContent = score;
  elements.progressBar.style.width = `${((currentIndex + 1) / ROUND_SIZE) * 100}%`;
  saveSession();
  renderQuestion();
}

function undoLetter() {
  if (locked) return;
  prefix = removeLastLetter(prefix);
  while (prefix && getAvailableNextLetters(answerDatabase, prefix).length === 1) {
    prefix = removeLastLetter(prefix);
  }
  saveSession();
  renderQuestion();
}

function resetLetters() {
  if (locked) return;
  prefix = "";
  saveSession();
  renderQuestion();
}

function nextQuestion() {
  if (!locked || isChallengeMode) return;
  if (currentIndex === ROUND_SIZE - 1) {
    showResults();
    return;
  }
  currentIndex += 1;
  prefix = "";
  locked = false;
  answerDatabase = [];
  saveSession();
  renderQuestion();
}

function showResults() {
  const percent = Math.round((score / ROUND_SIZE) * 100);
  clearSession();
  elements.quizPanel.hidden = true;
  elements.resultsPanel.hidden = false;
  elements.resultTitle.textContent = score === ROUND_SIZE ? "Perfect detective work" : "Your score";
  elements.finalScore.textContent = score;
  elements.resultMessage.textContent = getPerformanceMessage(percent);
  elements.reviewList.replaceChildren();
  answers.forEach((answer, index) => elements.reviewList.append(createReviewItem(answer, index)));
  void recordCompletedQuiz(percent);
}

function renderFeedback(correct, country, selectedText) {
  elements.feedback.hidden = false;
  elements.feedback.className = `feedback ${correct ? "correct" : "wrong"}`;
  const answer = isChallengeMode ? challengeAnswer : answers[currentIndex];
  if (answer?.skipped) {
    elements.feedback.textContent = `The answer is ${country.name}.`;
    return;
  }
  elements.feedback.textContent = correct
    ? `Correct — it is ${country.name}.`
    : `You formed ${selectedText}. The border belongs to ${country.name}.`;
}

function createReviewItem(answer, index) {
  const row = document.createElement("article");
  row.className = "review-item";
  const mark = document.createElement("strong");
  mark.className = `review-mark ${answer.correct ? "good" : "bad"}`;
  mark.textContent = answer.correct ? "✓" : "×";
  const expected = document.createElement("strong");
  expected.textContent = `${index + 1}. ${answer.country.name}`;
  const selected = document.createElement("span");
  selected.textContent = answer.skipped ? "You chose: I don’t know" : `You formed: ${answer.selectedText}`;
  row.append(mark, expected, selected);
  return row;
}

async function recordCompletedQuiz(percent) {
  if (isChallengeMode) return;
  await waitForAdaptiveReady();

  let adaptiveRecorded = false;
  if (window.QuizzesHubAdaptive?.recordAttempt) {
    try {
      const result = await window.QuizzesHubAdaptive.recordAttempt(
        answers.map((answer) => ({
          question: { key: answer.questionKey },
          correct: answer.correct
        }))
      );
      adaptiveRecorded = Boolean(result?.ok);
    } catch (error) {
      console.warn("Adaptive recording failed", error);
    }
  }

  if (adaptiveRecorded) return;
  await window.QuizzesHubProgress?.record({
    quizId: QUIZ_ID,
    score,
    total: ROUND_SIZE,
    level: getScoreGrade(percent),
    details: {
      difficulty: assignmentDifficulty,
      percent,
      answers: answers.map((answer) => ({
        key: answer.questionKey,
        expected: answer.country.name,
        selected: answer.selectedText,
        correct: answer.correct,
        skipped: Boolean(answer.skipped)
      }))
    }
  });
}

async function initChallengeMode() {
  try {
    challengeState = await window.QuizzesHubChallengeReady;
    challengeLastTurnId = getChallengeTurnId(challengeState?.last_turn);
    window.QuizzesHubChallenge.onChange(handleChallengeStateChange);
    renderChallengeQuestion();
  } catch (error) {
    console.error(error);
    elements.quizPanel.replaceChildren(createMessage("Could not open this challenge. Please return to Quizzes Hub."));
  }
}

function handleChallengeStateChange(state) {
  const turnId = getChallengeTurnId(state?.last_turn);
  challengeState = state;

  if (turnId && turnId !== challengeLastTurnId) {
    challengeLastTurnId = turnId;
    renderChallengeAnswerReveal(state);
    return;
  }
  if (challengeRevealTimer) return;
  challengeAnswer = null;
  prefix = "";
  renderChallengeQuestion();
}

function renderChallengeQuestion() {
  if (challengeState?.status === "finished") {
    renderChallengeFinished();
    return;
  }
  if (challengeState?.status !== "active") {
    elements.instruction.textContent = "Waiting for the challenge to start.";
    elements.letterGrid.replaceChildren();
    return;
  }

  challengeCountry = findQuizCountry(challengeState.current_question_key);
  if (!challengeCountry) {
    elements.quizPanel.replaceChildren(createMessage("This challenge question is not available in this quiz version."));
    return;
  }
  answerDatabase = createAnswerDatabase(countries.map((item) => item.name));
  renderQuestion();
}

function renderChallengeAnswerReveal(state) {
  window.clearTimeout(challengeRevealTimer);
  const lastTurn = state?.last_turn;
  challengeCountry = findQuizCountry(lastTurn?.question_key);
  if (!lastTurn || !challengeCountry) {
    renderChallengeQuestion();
    return;
  }

  challengeAnswer = {
    questionKey: challengeCountry.name,
    country: challengeCountry,
    selectedText: String(lastTurn.answer_text || "No answer"),
    correct: Boolean(lastTurn.is_correct),
    skipped: String(lastTurn.answer_text || "") === "I don’t know"
  };
  renderQuestion();
  challengeRevealTimer = window.setTimeout(() => {
    challengeRevealTimer = null;
    challengeAnswer = null;
    prefix = "";
    renderChallengeQuestion();
  }, 3000);
}

function renderChallengeFinished() {
  const winner = (challengeState.players || []).find((player) => player.user_id === challengeState.winner_id);
  elements.questionLabel.textContent = "Challenge complete";
  elements.progressBar.style.width = "100%";
  elements.mapStage.replaceChildren();
  elements.answerSlots.replaceChildren();
  elements.letterGrid.replaceChildren();
  elements.undoButton.disabled = true;
  elements.resetButton.disabled = true;
  elements.confirmationActions.hidden = true;
  elements.dontKnowButton.hidden = true;
  elements.feedback.hidden = false;
  elements.feedback.className = "feedback correct";
  elements.feedback.textContent = winner ? `${winner.display_name} wins the challenge.` : "Challenge complete.";
}

function getMyWrongCount() {
  const me = (challengeState?.players || []).find((player) => (
    player.user_id === window.QuizzesHubChallenge?.currentUserId
  ));
  return me?.wrong_count || 0;
}

function getCurrentPlayerName() {
  return (challengeState?.players || []).find((player) => (
    player.user_id === challengeState.current_answering_user_id
  ))?.display_name || "the other player";
}

function getChallengeTurnLabel() {
  return challengeState?.current_answering_user_id === window.QuizzesHubChallenge?.currentUserId
    ? "Your turn"
    : `${getCurrentPlayerName()}'s turn`;
}

function getChallengeTurnId(turn) {
  return turn ? `${turn.turn_index}:${turn.answering_player_id}:${turn.answered_at || ""}` : null;
}

function findQuizCountry(name) {
  return quizCountries.find((country) => country.name === name);
}

function waitForAdaptiveReady() {
  if (isChallengeMode || !window.QuizzesHubAdaptiveReady) return Promise.resolve(null);
  return Promise.race([
    window.QuizzesHubAdaptiveReady.catch(() => null),
    new Promise((resolve) => setTimeout(() => resolve(null), ADAPTIVE_READY_TIMEOUT_MS))
  ]);
}

function restoreSession() {
  const session = loadSession();
  if (!session || session.assignmentDifficulty !== assignmentDifficulty) return false;
  if (!Array.isArray(session.quizKeys) || session.quizKeys.length !== ROUND_SIZE) return false;

  const restoredQuiz = session.quizKeys.map(findQuizCountry);
  if (restoredQuiz.some((country) => !country)) {
    clearSession();
    return false;
  }

  quiz = restoredQuiz;
  currentIndex = clampNumber(session.currentIndex, 0, ROUND_SIZE - 1);
  score = clampNumber(session.score, 0, ROUND_SIZE);
  answers = restoreAnswers(session.answers);
  prefix = normalizeCountryName(session.prefix);
  locked = Boolean(answers[currentIndex]);
  answerDatabase = createAnswerDatabase(countries.map((item) => item.name));
  if (!locked && prefix) prefix = expandForcedPrefix(answerDatabase, prefix);
  elements.resultsPanel.hidden = true;
  elements.quizPanel.hidden = false;
  renderQuestion();
  return true;
}

function restoreAnswers(savedAnswers) {
  if (!Array.isArray(savedAnswers)) return [];
  const restored = [];
  for (const saved of savedAnswers) {
    const country = findQuizCountry(saved?.questionKey);
    if (!country) continue;
    restored.push({
      questionKey: country.name,
      country,
      selectedText: String(saved.selectedText || ""),
      correct: Boolean(saved.correct),
      skipped: Boolean(saved.skipped)
    });
  }
  return restored;
}

function loadSession() {
  try {
    return JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) || "null");
  } catch {
    return null;
  }
}

function saveSession() {
  if (isChallengeMode) return;
  try {
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({
      version: 1,
      assignmentDifficulty,
      quizKeys: quiz.map((country) => country.name),
      currentIndex,
      score,
      prefix,
      answers: answers.map((answer) => ({
        questionKey: answer.questionKey,
        selectedText: answer.selectedText,
        correct: answer.correct,
        skipped: Boolean(answer.skipped)
      }))
    }));
  } catch {
    // The quiz still works when storage is unavailable.
  }
}

function clearSession() {
  try {
    localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage failures.
  }
}

function normalizeDifficulty(value) {
  return ["easy", "medium", "hard"].includes(value) ? value : "medium";
}

function clampNumber(value, min, max) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : min;
}

function getScoreGrade(percent) {
  if (percent === 100) return "A+";
  if (percent >= 80) return "A";
  if (percent >= 60) return "B";
  if (percent >= 40) return "C";
  return "Practice";
}

function getPerformanceMessage(percent) {
  if (percent === 100) return "You identified every border.";
  if (percent >= 80) return "Excellent work. You know these country shapes well.";
  if (percent >= 60) return "Solid round. Another set will sharpen the difficult outlines.";
  if (percent >= 40) return "Good start. Review the shapes you missed and try again.";
  return "These borders were difficult. Use the review, then play another set.";
}

function createMessage(text) {
  const message = document.createElement("p");
  message.textContent = text;
  return message;
}

function showAccessMessage() {
  document.documentElement.dataset.quizAccess = "denied";
  elements.quizPanel.replaceChildren(createMessage("Please open this quiz from Quizzes Hub."));
}

function shuffle(items) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
  }
  return copy;
}

elements.undoButton.addEventListener("click", undoLetter);
elements.resetButton.addEventListener("click", resetLetters);
elements.confirmationResetButton.addEventListener("click", resetLetters);
elements.submitButton.addEventListener("click", confirmAnswer);
elements.dontKnowButton.addEventListener("click", dontKnowAnswer);
elements.nextButton.addEventListener("click", nextQuestion);
elements.playAgainButton.addEventListener("click", startQuiz);

document.addEventListener("keydown", (event) => {
  if (elements.resultsPanel.hidden === false || locked) return;
  if (event.key === "Backspace") {
    event.preventDefault();
    undoLetter();
    return;
  }
  const letter = normalizeCountryName(event.key);
  if (letter.length === 1 && getAvailableNextLetters(answerDatabase, prefix).includes(letter)) {
    chooseLetter(letter);
  }
});
