// api/today.js
// 今日やるタスクを「読むだけ」で返す窓口（Claudeなど外からの定期チェック用）
//
// ・読み取り専用。タスクの追加・変更・削除は一切しない
// ・Vercelの環境変数 TODAY_READ_KEY と同じ値を ?key= に付けたときだけ答える
//   （合言葉とは別の鍵。この鍵が漏れても、できるのは今日のタスクを読むことだけ）
// ・中身は morning-push（LINEの朝の通知）と同じ「今日以前の未完了タスク」で、並び順も同じ
// ・土日祝は「今日は休み」と返す（?all=1 を付けると休みの日もタスクを返す）
const crypto = require("crypto");
const { initializeApp, getApps } = require("firebase/app");
const { getFirestore, collection, getDocs, query, where } = require("firebase/firestore");

const firebaseConfig = {
  apiKey: "AIzaSyB5eSZLCsrCCuUKXdmKwZyUxqlNbPBpZoI",
  authDomain: "eatin-map-ee417.firebaseapp.com",
  projectId: "eatin-map-ee417",
  storageBucket: "eatin-map-ee417.firebasestorage.app",
  messagingSenderId: "850029980093",
  appId: "1:850029980093:web:bd2ea9a6e942b342220ad4",
};
const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
const db  = getFirestore(app);

// データは合言葉の下だけを読む（以前の置き場所には戻らない）
const VAULT    = process.env.SALES_VAULT_KEY;
const READ_KEY = process.env.TODAY_READ_KEY;

// ── 祝日（morning-push と同じ） ─────────────────────────
const JP_HOLIDAYS = new Set([
  "2026-01-01","2026-01-12","2026-02-11","2026-02-23","2026-03-20",
  "2026-04-29","2026-05-03","2026-05-04","2026-05-05","2026-05-06",
  "2026-07-20","2026-08-11","2026-09-21","2026-09-22","2026-09-23",
  "2026-10-12","2026-11-03","2026-11-23",
  "2027-01-01","2027-01-11","2027-02-11","2027-02-23","2027-03-22",
  "2027-04-29","2027-05-03","2027-05-04","2027-05-05","2027-07-19",
  "2027-08-11","2027-09-20","2027-09-23","2027-10-11","2027-11-03",
  "2027-11-23",
]);

// ── 日付（日本時間） ───────────────────────────────────
const WD_JP = ["日","月","火","水","木","金","土"];
function jstNow()   { return new Date(Date.now() + 9 * 3600 * 1000); }
function todayStr() { return jstNow().toISOString().slice(0, 10); }
function fmtMD(s) {
  const d = new Date(s + "T00:00:00Z");
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${WD_JP[d.getUTCDay()]})`;
}
function isBizStr(s) {
  const w = new Date(s + "T00:00:00Z").getUTCDay();
  return w !== 0 && w !== 6 && !JP_HOLIDAYS.has(s);
}

// ── タスク取得（LINEの「一覧」・朝の通知と同じ並び順） ──
const RANK = { high: 0, medium: 1, low: 2 };
const isDone = (t) => t.status === "done" || t.done;
async function getActiveTodos(today) {
  const snap = await getDocs(query(collection(db, "vault", VAULT, "sales_todos"), where("date", "<=", today)));
  return snap.docs
    .map((d) => d.data())
    .filter((t) => !isDone(t))
    .sort((a, b) =>
      (RANK[a.priority] ?? 1) - (RANK[b.priority] ?? 1) ||
      a.date.localeCompare(b.date) ||
      (a.title || "").localeCompare(b.title || "")
    );
}

function buildText(todos, today) {
  const head = `営業ToDo ${fmtMD(today)}`;
  if (todos.length === 0) return `${head}\n今日のタスクはなし`;
  const label = { high: "緊急", medium: "重要", low: "通常" };
  const lines = todos.map((t, i) => {
    const late = t.date < today ? `（${fmtMD(t.date)}期限・繰越）` : "";
    const prog = t.status === "progress" ? "（着手中）" : "";
    return `${i + 1}. [${label[t.priority] || "重要"}] ${t.title || "(無題)"}${prog}${late}`;
  });
  return `${head}\n今日のタスク ${todos.length}件\n${lines.join("\n")}`;
}

// 鍵の比較（長さや中身で応答時間が変わらないように）
function keyOk(given) {
  if (!READ_KEY || typeof given !== "string") return false;
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(READ_KEY).digest();
  return crypto.timingSafeEqual(a, b);
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Content-Type", "text/plain; charset=utf-8");

  if (req.method !== "GET") { res.status(405).send("method not allowed"); return; }
  const url = new URL(req.url, "http://localhost");
  if (!READ_KEY) { res.status(503).send("not configured"); return; }
  if (!keyOk(url.searchParams.get("key"))) { res.status(401).send("unauthorized"); return; }
  if (!VAULT) { res.status(500).send("SALES_VAULT_KEY missing"); return; }

  const today = todayStr();
  if (!isBizStr(today) && url.searchParams.get("all") !== "1") {
    res.status(200).send(`営業ToDo ${fmtMD(today)}\n今日は休み（土日祝）`);
    return;
  }

  try {
    const todos = await getActiveTodos(today);
    res.status(200).send(buildText(todos, today));
  } catch (e) {
    console.error(e);
    res.status(500).send("read failed");
  }
};
