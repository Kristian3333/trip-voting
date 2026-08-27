const PEOPLE = ["Kristian", "Jose", "Ekin", "Carlos", "Liam", "Allard"];
const DESTINATIONS = ["Tenerife", "Sicily", "Yugoslavia"];
const SCORE_WORDS = ["No chance", "Strongly prefer not", "Reluctant", "Happy enough", "Very happy", "Would love it"];
const COLORS = ["var(--coral)", "var(--blue)", "var(--gold)"];

let state = { voter: null, scores: [3, 3, 3], voted: [], result: null };
let pollTimer = null;

const views = ["loading", "identity", "ballot", "thanks", "results", "error"];
const byId = (id) => document.getElementById(id);

function showView(name) {
  views.forEach((view) => byId(`${view}-view`).classList.toggle("hidden", view !== name));
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function renderPeople() {
  byId("people-grid").innerHTML = PEOPLE.map((person) => {
    const hasVoted = state.voted.includes(person);
    return `
      <button class="person-button" type="button" data-person="${escapeHtml(person)}" ${hasVoted ? "disabled" : ""}>
        <span>${escapeHtml(person)}</span>
        ${hasVoted ? '<span class="done">Submitted ✓</span>' : "<span>→</span>"}
      </button>
    `;
  }).join("");

  byId("waiting-count").textContent = state.voted.length
    ? `${state.voted.length} of ${PEOPLE.length} ballots submitted`
    : "No ballots submitted yet";

  document.querySelectorAll("[data-person]").forEach((button) => {
    button.addEventListener("click", () => openBallot(button.dataset.person));
  });
}

function openBallot(person) {
  state.voter = person;
  state.scores = [3, 3, 3];
  byId("voter-name").textContent = person;
  renderScoreCards();
  showView("ballot");
}

function renderScoreCards() {
  byId("score-cards").innerHTML = DESTINATIONS.map((destination, index) => `
    <article class="score-card">
      <div class="score-top">
        <div><span>Option ${String.fromCharCode(65 + index)}</span><h3>${escapeHtml(destination)}</h3></div>
        <output class="score-value" id="score-value-${index}">${state.scores[index]}</output>
      </div>
      <div class="range-wrap">
        <input type="range" min="0" max="5" step="1" value="${state.scores[index]}" data-score="${index}" aria-label="Score for ${escapeHtml(destination)}">
        <div class="range-labels"><span>0</span><span>5</span></div>
      </div>
      <p class="score-word" id="score-word-${index}">${SCORE_WORDS[state.scores[index]]}</p>
    </article>
  `).join("");

  document.querySelectorAll("[data-score]").forEach((range) => {
    range.addEventListener("input", () => {
      const index = Number(range.dataset.score);
      state.scores[index] = Number(range.value);
      byId(`score-value-${index}`).textContent = range.value;
      byId(`score-word-${index}`).textContent = SCORE_WORDS[Number(range.value)];
    });
  });
}

async function api(path = "", options = {}) {
  const response = await fetch(`/api/votes${path}`, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "The voting service is unavailable.");
  return payload;
}

async function loadStatus({ quiet = false } = {}) {
  try {
    const data = await api();
    state.voted = data.voted || [];
    state.result = data.result || null;

    if (data.complete && state.result) {
      renderResults();
      showView("results");
      clearInterval(pollTimer);
      pollTimer = null;
      return;
    }

    if (!quiet || !["ballot", "thanks"].some((name) => !byId(`${name}-view`).classList.contains("hidden"))) {
      renderPeople();
      showView("identity");
    }
  } catch (error) {
    if (!quiet) {
      byId("connection-error").textContent = error.message;
      showView("error");
    }
  }
}

async function submitBallot() {
  const button = byId("submit-ballot");
  const error = byId("ballot-error");
  button.disabled = true;
  error.classList.add("hidden");

  try {
    const data = await api("", {
      method: "POST",
      body: JSON.stringify({ voter: state.voter, scores: state.scores }),
    });
    state.voted = data.voted;
    state.result = data.result || null;
    byId("thanks-name").textContent = state.voter;

    if (data.complete && data.result) {
      renderResults();
      showView("results");
    } else {
      const remaining = PEOPLE.length - state.voted.length;
      byId("thanks-status").textContent = `${remaining} ${remaining === 1 ? "person still needs" : "people still need"} to vote. Results will appear when all ballots are in.`;
      showView("thanks");
      startPolling();
    }
  } catch (submitError) {
    error.textContent = submitError.message;
    error.classList.remove("hidden");
  } finally {
    button.disabled = false;
  }
}

function renderResults() {
  const result = state.result;
  if (!result) return;

  byId("winner-name").textContent = DESTINATIONS[result.winner];
  byId("winner-reason").textContent = result.finalReason;
  const opponent = result.finalists.find((option) => option !== result.winner);
  byId("runoff-score").textContent = `${result.runoff[result.winner]}–${result.runoff[opponent]}`;

  byId("result-rows").innerHTML = result.scoreRanking.map((option) => {
    const finalist = result.finalists.includes(option);
    const runoffVotes = result.runoff[option];
    return `
      <div class="result-row">
        <div class="result-name">
          <span class="letter" style="background:${COLORS[option]}">${String.fromCharCode(65 + option)}</span>
          <div><strong>${escapeHtml(DESTINATIONS[option])}</strong><small>${finalist ? `Finalist · ${runoffVotes} runoff vote${runoffVotes === 1 ? "" : "s"}` : "Eliminated after scoring"}</small></div>
        </div>
        <div class="points">
          <span class="bar"><i style="width:${(result.totals[option] / 30) * 100}%;background:${COLORS[option]}"></i></span>
          <strong>${result.totals[option]}</strong>
        </div>
      </div>
    `;
  }).join("");

  byId("method-note").innerHTML = `<strong>How this was decided:</strong> ${escapeHtml(result.finalistReason)} Equal runoff preferences abstained. Remaining ties used total score, fewest 0–1 scores, broadest 3–5 support, then score counts and finally a stored random draw.`;
}

function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(() => loadStatus({ quiet: true }), 5000);
}

byId("change-person").addEventListener("click", () => {
  renderPeople();
  showView("identity");
});
byId("back-to-people").addEventListener("click", () => {
  renderPeople();
  showView("identity");
});
byId("submit-ballot").addEventListener("click", submitBallot);

// Purely decorative: nothing is stored, so the banner returns on every reload.
function dismissCookieBanner() {
  byId("cookie-banner").classList.add("hidden");
  document.body.classList.remove("cookie-open");
}
byId("accept-cookies").addEventListener("click", dismissCookieBanner);
byId("accept-biscuits").addEventListener("click", dismissCookieBanner);

loadStatus();
startPolling();
