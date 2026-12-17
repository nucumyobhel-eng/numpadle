// Leaderboard API for Nokia speedrun (Vercel serverless function).
// Storage: Upstash Redis (add it in Vercel > Storage / Marketplace; it sets the env vars below).
//
//   GET  /api/scores?board=today|all   -> { board, entries:[{rank,name,wpm,acc,date}] }
//   GET  /api/scores?start=1           -> { token }   (call when a test starts)
//   POST /api/scores {name,wpm,acc,right,wrong,token} -> { ok, rank, board:"all" }
import crypto from "node:crypto";

const RURL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const RTOK = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const SECRET = process.env.SCORE_SECRET || RTOK || "local-dev-secret";
const TOP = 25;
const TEST_MS = 60000;

async function redis(cmds) {
  if (!RURL || !RTOK) throw new Error("the leaderboard database isn't connected yet");
  const r = await fetch(RURL.replace(/\/$/, "") + "/pipeline", {
    method: "POST",
    headers: { Authorization: `Bearer ${RTOK}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) throw new Error("Database error " + r.status);
  return (await r.json()).map((x) => {
    if (x.error) throw new Error(x.error);
    return x.result;
  });
}

// Boards: all time, and today in Philippine time (UTC+8)
const dayKey = () => "lb:day:" + new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const boardKey = (b) => (b === "today" ? dayKey() : "lb:all");

const sign = (s) => crypto.createHmac("sha256", SECRET).update(s).digest("hex").slice(0, 32);
function makeToken() {
  const p = Date.now() + "." + crypto.randomBytes(6).toString("hex");
  return p + "." + sign(p);
}
function checkToken(t) {
  const [ts, n, sig] = String(t || "").split(".");
  if (!ts || !n || !sig || sign(ts + "." + n) !== sig) return "this score could not be checked. play a new test to save";
  const age = Date.now() - Number(ts);
  if (age < TEST_MS - 2000) return "a score can only be saved after the full minute";
  if (age > 15 * 60e3) return "this result is over 15 minutes old. play a new test to save";
  return null;
}

function cleanName(s) {
  const n = String(s || "").replace(/[^\p{L}\p{N} _.\-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 16);
  return n.length >= 2 ? n : null;
}

async function list(board) {
  const key = boardKey(board);
  const [ids] = await redis([["ZREVRANGE", key, 0, TOP - 1]]);
  if (!ids.length) return [];
  const [infos] = await redis([["HMGET", key + ":info", ...ids]]);
  return ids
    .map((id, i) => {
      try { return { rank: i + 1, ...JSON.parse(infos[i]) }; } catch { return null; }
    })
    .filter(Boolean);
}

async function submit(body, ip) {
  const name = cleanName(body.name);
  const wpm = Math.round(Number(body.wpm));
  const acc = Math.round(Number(body.acc));
  const right = Math.round(Number(body.right)) || 0;
  if (!name) return [400, { error: "use 2 to 16 letters or numbers for your name" }];
  if (!(wpm >= 1 && wpm <= 250)) return [400, { error: "Score out of range" }];
  if (!(acc >= 0 && acc <= 100)) return [400, { error: "Accuracy out of range" }];
  if (right < 1 || right > 300) return [400, { error: "Word count out of range" }];
  const bad = checkToken(body.token);
  if (bad) return [400, { error: bad }];

  const rl = "rl:" + (ip || "x");
  const [hits] = await redis([["INCR", rl], ["EXPIRE", rl, 60]]);
  if (hits > 6) return [429, { error: "too many saves from this connection. wait a minute and try again" }];

  const id = name.toLowerCase();
  const score = wpm + acc / 1000; // ties broken by accuracy
  const date = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const info = JSON.stringify({ name, wpm, acc, date });
  const keys = ["lb:all", dayKey()];
  const olds = await redis(keys.map((k) => ["ZSCORE", k, id]));
  const cmds = [];
  keys.forEach((k, i) => {
    if (olds[i] === null || score > Number(olds[i])) {
      cmds.push(["ZADD", k, score, id], ["HSET", k + ":info", id, info]);
    }
  });
  cmds.push(["EXPIRE", keys[1], 3 * 86400], ["EXPIRE", keys[1] + ":info", 3 * 86400]);
  await redis(cmds);
  const [rankAll, rankDay] = await redis(keys.map((k) => ["ZREVRANK", k, id]));
  const improved = olds[0] === null || score > Number(olds[0]);
  return [200, { ok: true, improved, rank: rankAll + 1, rankToday: rankDay + 1 }];
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method === "GET") {
      if (req.query.start) return res.status(200).json({ token: makeToken() });
      const board = req.query.board === "today" ? "today" : "all";
      return res.status(200).json({ board, entries: await list(board) });
    }
    if (req.method === "POST") {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
      const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
      const [code, out] = await submit(body, ip);
      return res.status(code).json(out);
    }
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed" });
  } catch (e) {
    return res.status(503).json({ error: e.message || "Server error" });
  }
}
