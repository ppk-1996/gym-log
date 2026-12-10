/* Family Lift: points, levels, badges and the progress-based competition.
 *
 * Everything here is worked out from the shared log, so both phones always
 * agree and nothing extra is stored in the Sheet. Scores only compare each
 * person with their own earlier numbers, never kilos against kilos.
 *
 * Uses globals from index.html: P, logs, exFor, entriesFor, esc, pcVar, person, BODY.
 */

const GAME = (() => {
  const XP = { exercise: 10, workout: 100, pr: 50, perfectWeek: 150, weighIn: 10 };
  const TITLES = ["Rookie", "Regular", "Grinder", "Iron", "Steel", "Titan", "Beast", "Legend"];

  // ---- small parsers shared with live mode ----
  const nums = r => (String(r).match(/\d+(?:\.\d+)?/g) || []).map(Number);
  const topReps = r => { const n = nums(r); return n.length ? Math.max(...n.slice(0, 2)) : 0; };
  const lowReps = r => { const n = nums(r); return n.length ? n[0] : 0; };
  function restSecs(rest) { // "2–3 min" -> 150, "90 s" -> 90
    const n = nums(rest); if (!n.length) return 90;
    const v = n.length > 1 ? (n[0] + n[1]) / 2 : n[0];
    return Math.round(/min/.test(rest) ? v * 60 : v);
  }
  // "8, 8, 7" or "8×30, 8×32.5" -> [{r, w}]
  function parseSets(l) {
    const out = [];
    String(l.reps || "").split(/[,;]/).forEach(part => {
      const m = part.match(/(\d+)\s*(?:[×x@*]\s*(\d+(?:\.\d+)?))?/);
      if (m) out.push({ r: Number(m[1]), w: m[2] !== undefined ? Number(m[2]) : l.w });
    });
    return out;
  }
  // One number per log to compare against your own past: estimated 1-rep max
  // (Epley) for weighted lifts, so more reps at the same weight also counts.
  function metric(l, e) {
    if (!e || e.bw || e.t || e.body) return l.w;
    let sets = parseSets(l);
    if (!sets.length) sets = [{ r: lowReps(e.r) || 1, w: l.w }];
    let best = 0;
    sets.forEach(s => { const v = s.w > 0 ? s.w * (1 + Math.min(s.r, 15) / 30) : s.r; if (v > best) best = v; });
    return best;
  }

  // ---- dates ----
  const dayKey = ts => { const d = new Date(ts); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
  // Week key: the local Monday as a day number, so DST shifts can't break "previous week" (key - 7).
  function weekKey(ts) { const d = new Date(ts); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5); }
  const WEEK = 7;

  // ---- levels ----
  const xpFor = L => 200 * (L - 1) * L; // total XP needed to reach level L
  function level(xp) {
    let L = 1; while (xp >= xpFor(L + 1)) L++;
    return { level: L, title: TITLES[Math.min(L - 1, TITLES.length - 1)], from: xpFor(L), to: xpFor(L + 1) };
  }

  // ---- badges ----
  const BADGES = [
    { id: "first", icon: "🏁", name: "First workout", desc: "Finish your first workout", got: s => s.workouts >= 1 },
    { id: "hat", icon: "🎩", name: "Hat trick", desc: "3 workouts in one week", got: s => s.perfectWeeks >= 1 },
    { id: "full", icon: "🃏", name: "Full house", desc: "Day 1, 2 and 3 in the same week", got: s => s.fullHouse >= 1 },
    { id: "pr1", icon: "⚡", name: "First PR", desc: "Beat one of your own records", got: s => s.prs >= 1 },
    { id: "w10", icon: "💪", name: "Ten down", desc: "10 workouts", got: s => s.workouts >= 10 },
    { id: "streak4", icon: "🔥", name: "On a roll", desc: "4 weeks in a row with 2+ workouts", got: s => s.bestStreak >= 4 },
    { id: "pr10", icon: "🎯", name: "PR hunter", desc: "10 personal records", got: s => s.prs >= 10 },
    { id: "gain10", icon: "📈", name: "10% stronger", desc: "Average strength up 10% on your start", got: s => s.gain >= 0.10 },
    { id: "weigh4", icon: "⚖️", name: "Check-in", desc: "Weigh in on 4 different weeks", got: s => s.weighWeeks >= 4 },
    { id: "gain25", icon: "🏅", name: "25% stronger", desc: "Average strength up 25% on your start", got: s => s.gain >= 0.25 },
    { id: "streak12", icon: "☄️", name: "Unstoppable", desc: "12 weeks in a row with 2+ workouts", got: s => s.bestStreak >= 12 },
    { id: "w50", icon: "🏆", name: "Fifty", desc: "50 workouts", got: s => s.workouts >= 50 },
    { id: "pr50", icon: "🚀", name: "PR machine", desc: "50 personal records", got: s => s.prs >= 50 },
    { id: "gain50", icon: "👑", name: "50% stronger", desc: "Average strength up 50% on your start", got: s => s.gain >= 0.50 }
  ];

  // ---- the stats for one person ----
  function stats(p, now = Date.now()) {
    const mine = logs.filter(l => l.p === p).slice().sort((a, b) => a.ts - b.ts);
    const thisWeek = weekKey(now);
    let xp = 0, weekXp = 0, prs = 0, prs30 = 0;
    const add = (n, wk) => { xp += n; if (wk === thisWeek) weekXp += n; };
    const best = {}, first = {}, count = {}, prList = [];
    const days = {};       // dayKey -> {ts, n, d:Set}
    const weighWeeks = new Set();

    mine.forEach(l => {
      const e = exFor(p, l.ex); if (!e) return;
      if (e.body) {
        const wk = weekKey(l.ts);
        if (!weighWeeks.has(wk)) { weighWeeks.add(wk); add(XP.weighIn, wk); }
        return;
      }
      add(XP.exercise, weekKey(l.ts));
      const k = dayKey(l.ts);
      (days[k] = days[k] || { ts: l.ts, n: 0, d: new Set() }).n++;
      if (l.d) days[k].d.add(String(l.d));
      const m = metric(l, e);
      count[l.ex] = (count[l.ex] || 0) + 1;
      if (first[l.ex] === undefined) first[l.ex] = m;
      else if (m > best[l.ex] + 1e-9) {
        prs++; add(XP.pr, weekKey(l.ts)); prList.push({ ts: l.ts, ex: l.ex, id: l.id });
        if (now - l.ts < 30 * 864e5) prs30++;
      }
      best[l.ex] = Math.max(best[l.ex] || 0, m);
    });

    // A workout is a day with 3+ exercises logged.
    const workouts = Object.values(days).filter(d => d.n >= 3);
    const perWeek = {};
    workouts.forEach(w => {
      const wk = weekKey(w.ts);
      add(XP.workout, wk);
      const o = perWeek[wk] = perWeek[wk] || { n: 0, d: new Set() };
      o.n++; w.d.forEach(x => o.d.add(x));
    });
    let perfectWeeks = 0, fullHouse = 0;
    Object.entries(perWeek).forEach(([wk, o]) => {
      if (o.n >= 3) { perfectWeeks++; add(XP.perfectWeek, Number(wk)); }
      if (["1", "2", "3"].every(d => o.d.has(d))) fullHouse++;
    });

    // Streak: weeks in a row with 2+ workouts. This week counts once it has 2,
    // and doesn't break the streak while it's still in progress.
    const good = wk => (perWeek[wk] || { n: 0 }).n >= 2;
    let streak = 0, wk = thisWeek;
    if (!good(wk)) wk -= WEEK;
    while (good(wk)) { streak++; wk -= WEEK; }
    let bestStreak = 0, run = 0;
    Object.keys(perWeek).map(Number).sort((a, b) => a - b).forEach((w, i, arr) => {
      run = good(w) ? (i && arr[i - 1] === w - WEEK && good(arr[i - 1]) ? run + 1 : 1) : 0;
      bestStreak = Math.max(bestStreak, run);
    });
    bestStreak = Math.max(bestStreak, streak);

    // Strength gain: average over lifts logged 2+ times, best vs first.
    const gains = Object.keys(first).filter(id => count[id] >= 2 && first[id] > 0).map(id => best[id] / first[id] - 1);
    const gain = gains.length ? gains.reduce((a, b) => a + b, 0) / gains.length : 0;

    const s = { xp, weekXp, prs, prs30, workouts: workouts.length, perfectWeeks, fullHouse, streak, bestStreak,
      gain, gainLifts: gains.length, weighWeeks: weighWeeks.size, prList, ...level(xp) };
    s.badges = BADGES.map(b => ({ ...b, has: !!b.got(s) }));
    return s;
  }

  // Was this log a new personal record (compared with the same person's earlier logs)?
  function isPR(l) {
    const e = exFor(l.p, l.ex); if (!e || e.body) return false;
    const prev = logs.filter(x => x.p === l.p && x.ex === l.ex && x.id !== l.id && x.ts <= l.ts);
    if (!prev.length) return false;
    return metric(l, e) > Math.max(...prev.map(x => metric(x, e))) + 1e-9;
  }

  // ---- scoreboard ----
  const pct = g => `${g >= 0 ? "+" : "−"}${Math.abs(g * 100).toFixed(1)}%`;
  function render() {
    const el = document.getElementById("scores"); if (!el) return;
    const people = Object.keys(P), S = {};
    people.forEach(p => S[p] = stats(p));
    const lead = key => { // the person ahead on a stat, or "" on a tie
      const v = people.map(p => S[p][key]); const mx = Math.max(...v);
      return v.filter(x => x === mx).length === 1 && mx > 0 ? people[v.indexOf(mx)] : "";
    };
    const rows = [
      ["This week", "weekXp", v => `${v} XP`],
      ["Strength gain", "gain", v => pct(v)],
      ["Streak", "streak", v => `${v} wk`],
      ["PRs (30 days)", "prs30", v => String(v)],
      ["Workouts", "workouts", v => String(v)]
    ];
    const cards = people.map(p => {
      const s = S[p], span = s.to - s.from, into = s.xp - s.from;
      return `<div class="pcard${p === person ? " me" : ""}" style="--pc:${pcVar[p]}">
        <div class="pcard-top"><span class="pname">${esc(P[p])}</span><span class="lvl">Lv ${s.level} · ${s.title}</span></div>
        <div class="xpbar" role="progressbar" aria-label="${esc(P[p])} level progress" aria-valuemin="0" aria-valuemax="${span}" aria-valuenow="${into}"><span style="width:${Math.min(100, into / span * 100)}%"></span></div>
        <div class="xpline"><b>${s.xp} XP</b><span>${s.to - s.xp} to level ${s.level + 1}</span></div>
        <div class="minis"><span><b>${s.weekXp}</b>this week</span><span><b>${s.streak}</b>wk streak</span><span><b>${s.prs}</b>PRs</span></div>
      </div>`;
    }).join("");
    const h2h = rows.map(([label, key, f]) => {
      const L = lead(key);
      return `<tr><th scope="row">${label}</th>${people.map(p => `<td class="${L === p ? "lead" : ""}" style="--pc:${pcVar[p]}">${f(S[p][key])}${L === p ? ` <span aria-label="leads">👑</span>` : ""}</td>`).join("")}</tr>`;
    }).join("");
    const mine = S[person].badges;
    el.innerHTML = `<h2>Scoreboard</h2>
      <p class="fine">Points come from showing up and beating your <b>own</b> records, so it's a fair race whatever you lift. Strength gain compares your best with your first log on each lift.</p>
      <div class="score-grid">${cards}</div>
      <div class="block"><div class="ptable-wrap"><table class="ptable h2h"><thead><tr><th></th>${people.map(p => `<th scope="col" style="color:${pcVar[p]}">${esc(P[p])}</th>`).join("")}</tr></thead><tbody>${h2h}</tbody></table></div></div>
      <div class="block"><div class="lbl"><span class="eyebrow">Badges · ${esc(P[person])} · ${mine.filter(b => b.has).length} of ${mine.length}</span></div>
        <ul class="badges">${mine.map(b => `<li class="${b.has ? "got" : ""}"><span class="bi" aria-hidden="true">${b.icon}</span><span><b>${b.name}</b><small>${b.desc}</small></span>${b.has ? "" : `<span class="sr">Locked</span>`}</li>`).join("")}</ul></div>
      <details class="fine how"><summary>How points work</summary>
        <ul><li>Each exercise logged: ${XP.exercise} XP</li><li>Workout (3+ exercises in a day): ${XP.workout} XP</li>
        <li>Personal record (beat your best estimated 1-rep max, or reps/time): ${XP.pr} XP</li>
        <li>3 workouts in a week: ${XP.perfectWeek} XP bonus</li><li>Weekly weigh-in: ${XP.weighIn} XP</li></ul></details>`;
  }

  return { stats, isPR, metric, parseSets, topReps, lowReps, restSecs, render, pct };
})();
