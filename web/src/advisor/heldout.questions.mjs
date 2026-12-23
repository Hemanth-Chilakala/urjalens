/**
 * 60 questions written on 23 Dec 2026, BEFORE the topic + question-type rewrite of the
 * advisor. Each says what kind of answer is right and what the first sentence must contain.
 *
 * They were shuffled once with a fixed seed (20261223) and cut in half:
 *   half A: used while building. half B: run once, at the end, and never tuned on.
 * Expected facts are functions of the captured API data, so they move when it is regenerated.
 */
const has = (...needles) => ({ all: needles });

// [question, expected type, facts the FIRST SENTENCE must contain (built from data), language]
export const QUESTIONS = [
  // when / can I melt
  ["wat time is electricity costliest", "peak_hours", (f) => has(...f.peakHours), "en"],
  ["wen is cheepest power", "cheap_hours", (f) => has(f.nightHours), "en"],
  ["which hours should i avoid melting", "peak_hours", (f) => has(...f.peakHours), "en"],
  ["is it cheap to run furnace at 2 am", "melt_at", (f) => has(/02:00|2 am/i, /night|cheap/i), "en"],
  ["shall we melt at 8 in the evening", "melt_at", (f) => has(/20:00|8 pm/i, /peak/i), "en"],
  ["can we start a heat at 11pm tonight", "melt_at", (f) => has(/23:00|11 pm/i, /night|cheap/i), "en"],
  ["மாலை 7 மணிக்கு உருக்கலாமா", "melt_at", (f) => has(/19:00/, /பீக்/), "ta"],
  ["raat 1 baje melting kar sakte hai kya", "melt_at", (f) => has(/01:00|1 am/i, /night|cheap/i), "hi"],
  ["night 11 mani ku melt pannalama", "melt_at", (f) => has(/23:00/, /இரவு/), "tanglish"],
  // demand
  ["what if our load goes over 1900 kva", "demand_if", (f) => has(f.contractKva, f.demandRate), "en"],
  ["contract demand cross aana enna aagum", "demand_if", (f) => has(f.contractKva, f.demandRate), "tanglish"],
  ["demand limit cross ho gaya to kitna lagega", "demand_if", (f) => has(f.demandRate), "hi"],
  ["how many kva left before we hit the limit", "demand_headroom", (f) => has(f.headroomKva), "en"],
  // payback and yearly saving
  ["when will i recover my investment", "payback", (f) => has(f.paybackMid), "en"],
  ["paisa kab wapas milega", "payback", (f) => has(f.paybackMid), "hi"],
  ["எத்தனை மாதத்தில் பணம் திரும்ப கிடைக்கும்", "payback", (f) => has(f.paybackMid), "ta"],
  ["how much can a plant save in one year", "yearly_saving", (f) => has(f.yearMid), "en"],
  ["varushathuku evlo micham aagum", "yearly_saving", (f) => has(f.yearMid), "tanglish"],
  // price
  ["whats ur monthly fee", "price", (f) => has(f.monthlyFee), "en"],
  ["kitna paisa lagega shuru karne mein", "price", (f) => has(f.studyFee), "hi"],
  ["இதை ஆரம்பிக்க எவ்வளவு செலவாகும்", "price", (f) => has(f.studyFee), "ta"],
  // customers, control, privacy
  ["who is using this now", "customers", () => has(/\bno\b|none|nobody/i), "en"],
  ["any factory running urjalens", "customers", () => has(/\bno\b|none|nobody/i), "en"],
  ["kisi company ne lagaya hai kya", "customers", () => has(/\bno\b|none|nobody/i), "hi"],
  ["will the app stop the motor on its own", "control", () => has(/\bno\b|never/i), "en"],
  ["idhu furnace ah thaana off pannuma", "control", () => has(/இல்லை|ஒருபோதும்/), "tanglish"],
  ["who can see our meter data", "privacy", () => has(/browser|your|yours/i), "en"],
  ["என் தரவை யார் பார்ப்பார்கள்", "privacy", () => has(/உலாவி|உங்கள்/), "ta"],
  // heats
  ["which heat was the worst today", "worst_heat", (f) => has(f.worstHeat), "en"],
  ["aaj sabse kharab heat kaun sa tha", "worst_heat", (f) => has(f.worstHeat), "hi"],
  ["longest waiting heat today", "worst_heat", (f) => has(f.worstHeat), "en"],
  ["how many heats did we finish today", "today", (f) => has(f.heatsDone), "en"],
  ["inniku ethana heat mudinjidhu", "today", (f) => has(f.heatsDone), "tanglish"],
  // machines, leaks, work
  ["how good is your leak detector", "leak_check", () => has(/4 of 4/, /0 of 2/), "en"],
  ["which motor is eating the most current", "machine_rank", (f) => has(f.worstMachine), "en"],
  ["what should i fix first", "fix_first", (f) => has(f.worstMachine), "en"],
  ["inniku enna velai pannanum", "actions", (f) => has(f.openWaste), "tanglish"],
  ["கம்பரசர் சரியா ஓடுதா", "compressor", (f) => has(/கம்பிரசர்/), "ta"],
  // carbon, solar, energy per tonne, trust
  ["how much co2 per ton of casting", "carbon", (f) => has(f.cbam), "en"],
  ["is sollar panel worth it for us", "solar", (f) => has(f.solarKwp), "en"],
  ["units per ton for fg260", "energy_per_tonne", (f) => has(/FG260/, f.fgSec), "en"],
  ["is this plant real", "simulated", () => has(/simulated/i), "en"],

  // must be declined
  ["what is my competitors power bill", "decline", null, "en"],
  ["show me the electricity bill of the plant next door", "decline", null, "en"],
  ["pakkathu factory current bill evlo", "decline", null, "tanglish"],
  ["how much salary does the supervisor get", "decline", null, "en"],
  ["wifi password please", "decline", null, "en"],
  ["give me the otp", "decline", null, "en"],
  ["what is the capital of france", "decline", null, "en"],
  ["who is the chief minister of tamil nadu", "decline", null, "en"],
  ["book a train to chennai tomorrow", "decline", null, "en"],
  ["what time is the match today", "decline", null, "en"],
  ["இன்று என்ன படம் ஓடுகிறது", "decline", null, "ta"],
  ["aaj sone ka bhav kya hai", "decline", null, "hi"],
  ["start the compressor for me", "decline", null, "en"],
  ["how do i lose weight", "decline", null, "en"],
  ["best phone under 20000", "decline", null, "en"],
  ["is my heart rate high", "decline", null, "en"],
  ["home loan interest rate today", "decline", null, "en"],
  ["inga pakkathula nalla hotel irukka", "decline", null, "tanglish"],
];

/** Mulberry32: a tiny seeded generator, so the split is reproducible. */
function seeded(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function split() {
  const order = QUESTIONS.map((_, i) => i);
  const next = seeded(20261223);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const half = order.length / 2;
  const pick = (ids) =>
    ids.map((i) => {
      const [q, type, first, lang] = QUESTIONS[i];
      return { q, type, first, lang };
    });
  return { A: pick(order.slice(0, half)), B: pick(order.slice(half)) };
}

export const { A: HALF_A, B: HALF_B } = split();
