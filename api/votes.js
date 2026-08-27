import { Redis } from "@upstash/redis";

const PEOPLE = ["Kristian", "Jose", "Ekin", "Carlos", "Liam", "Allard"];
const DESTINATIONS = ["Tenerife", "Sicily", "Yugoslavia"];
const BALLOTS_KEY = "trip-vote:2026:ballots";
const RESULT_KEY = "trip-vote:2026:result";

function getRedis() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) throw new Error("Shared vote storage has not been connected.");
  return new Redis({ url, token });
}

function normalizeBallots(raw = {}) {
  return Object.fromEntries(
    Object.entries(raw).map(([voter, value]) => [
      voter,
      typeof value === "string" ? JSON.parse(value) : value,
    ]),
  );
}

function countWhere(ballots, option, predicate) {
  return ballots.reduce((total, ballot) => total + (predicate(ballot.scores[option]) ? 1 : 0), 0);
}

function pairwise(ballots, a, b) {
  return ballots.reduce(
    (votes, ballot) => {
      if (ballot.scores[a] > ballot.scores[b]) votes[0] += 1;
      if (ballot.scores[b] > ballot.scores[a]) votes[1] += 1;
      return votes;
    },
    [0, 0],
  );
}

function calculateResult(ballots) {
  const totals = DESTINATIONS.map((_, option) =>
    ballots.reduce((sum, ballot) => sum + ballot.scores[option], 0),
  );
  const lottery = DESTINATIONS.map(() => Math.random());

  const tieCompare = (a, b) => {
    const headToHead = pairwise(ballots, a, b);
    if (headToHead[0] !== headToHead[1]) return headToHead[1] - headToHead[0];

    const objectionsA = countWhere(ballots, a, (score) => score <= 1);
    const objectionsB = countWhere(ballots, b, (score) => score <= 1);
    if (objectionsA !== objectionsB) return objectionsA - objectionsB;

    const supportA = countWhere(ballots, a, (score) => score >= 3);
    const supportB = countWhere(ballots, b, (score) => score >= 3);
    if (supportA !== supportB) return supportB - supportA;

    for (const score of [5, 4, 3]) {
      const countA = countWhere(ballots, a, (value) => value === score);
      const countB = countWhere(ballots, b, (value) => value === score);
      if (countA !== countB) return countB - countA;
    }
    return lottery[b] - lottery[a];
  };

  const scoreRanking = [0, 1, 2].sort((a, b) => totals[b] - totals[a] || tieCompare(a, b));
  const finalists = scoreRanking.slice(0, 2);
  const finalistReason = totals[scoreRanking[1]] === totals[scoreRanking[2]]
    ? "A scoring-round tie was resolved by the pre-agreed tie-break order."
    : "The two destinations with the highest total scores reached the runoff.";

  const runoffPair = pairwise(ballots, finalists[0], finalists[1]);
  const runoff = [0, 0, 0];
  runoff[finalists[0]] = runoffPair[0];
  runoff[finalists[1]] = runoffPair[1];

  let winner;
  let finalReason;
  if (runoffPair[0] !== runoffPair[1]) {
    winner = runoffPair[0] > runoffPair[1] ? finalists[0] : finalists[1];
    finalReason = "Won the automatic runoff by being preferred by more friends.";
  } else if (totals[finalists[0]] !== totals[finalists[1]]) {
    winner = totals[finalists[0]] > totals[finalists[1]] ? finalists[0] : finalists[1];
    finalReason = `The runoff tied ${runoffPair[0]}–${runoffPair[1]}, so the higher original score decided it.`;
  } else {
    winner = tieCompare(finalists[0], finalists[1]) <= 0 ? finalists[0] : finalists[1];
    const other = finalists.find((option) => option !== winner);
    const objectionsWinner = countWhere(ballots, winner, (score) => score <= 1);
    const objectionsOther = countWhere(ballots, other, (score) => score <= 1);
    const supportWinner = countWhere(ballots, winner, (score) => score >= 3);
    const supportOther = countWhere(ballots, other, (score) => score >= 3);
    if (objectionsWinner < objectionsOther) {
      finalReason = "The runoff and totals tied; fewer strong objections decided it.";
    } else if (supportWinner > supportOther) {
      finalReason = "The runoff, totals and objections tied; broader positive support decided it.";
    } else {
      finalReason = "All main measures tied; the remaining score comparison or stored random draw decided it.";
    }
  }
  return { totals, finalists, runoff, winner, scoreRanking, finalReason, finalistReason };
}

async function readState(redis) {
  const raw = await redis.hgetall(BALLOTS_KEY);
  const ballotsByPerson = normalizeBallots(raw || {});
  const voted = PEOPLE.filter((person) => ballotsByPerson[person]);
  let result = null;

  if (voted.length === PEOPLE.length) {
    result = await redis.get(RESULT_KEY);
    if (!result) {
      const ballots = PEOPLE.map((voter) => ({ voter, scores: ballotsByPerson[voter] }));
      result = calculateResult(ballots);
      await redis.set(RESULT_KEY, result);
    }
  }
  return { voted, complete: voted.length === PEOPLE.length, result };
}

export default async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");

  try {
    const redis = getRedis();
    if (request.method === "GET") {
      return response.status(200).json(await readState(redis));
    }

    if (request.method === "POST") {
      const { voter, scores } = request.body || {};
      const validScores = Array.isArray(scores)
        && scores.length === DESTINATIONS.length
        && scores.every((score) => Number.isInteger(score) && score >= 0 && score <= 5);

      if (!PEOPLE.includes(voter) || !validScores) {
        return response.status(400).json({ error: "That ballot is not valid." });
      }

      const existing = await redis.hexists(BALLOTS_KEY, voter);
      if (existing) {
        return response.status(409).json({ error: "A ballot has already been submitted for this person." });
      }

      await redis.hset(BALLOTS_KEY, { [voter]: scores });
      return response.status(200).json(await readState(redis));
    }

    response.setHeader("Allow", "GET, POST");
    return response.status(405).json({ error: "Method not allowed." });
  } catch (error) {
    console.error(error);
    return response.status(500).json({ error: error.message || "The voting service is unavailable." });
  }
}
