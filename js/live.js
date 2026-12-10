/* Family Lift: live workout mode.
 *
 * Start a day's program and the app walks through it: warm-up, then every
 * set with weight and reps, a rest timer, a quote while you rest, and a
 * summary with points, records and badges at the end. With both of you
 * selected it alternates turns on one phone: one lifts while the other rests.
 *
 * Each finished exercise is saved as one log row per person (top weight,
 * reps per set), the same shape as a manual log. The workout in progress is
 * kept on this phone, so a reload or a locked screen doesn't lose it.
 *
 * Uses globals from index.html and GAME from js/game.js.
 */

const LIVE = (() => {
  const QUOTES = [
    "The weight doesn't know it's Tuesday. Lift it anyway.",
    "One more good rep beats five sloppy ones.",
    "You don't have to feel ready. You just have to start the set.",
    "Small plates add up to big changes.",
    "Strong is built on boring days like this one.",
    "Rest is part of the work. Breathe, then go again.",
    "Your only competition is last week's log.",
    "Show up, log it, beat it next time. That's the whole secret.",
    "Hard sets, clean reps, honest logs.",
    "Muscles grow when you rest. Records break when you return.",
    "Last week's max is this week's warm-up. Eventually.",
    "The bar is the same weight for everyone. Make it yours.",
    "Consistency is louder than motivation.",
    "Every set is a vote for the person you're becoming.",
    "If it was easy last time, it's time to add a little.",
    "Form first. Ego later. Results always.",
    "Two more reps of focus. You've got this.",
    "Today counts even if it doesn't feel heroic.",
    "Progress hides in the reps you didn't skip.",
    "Strong today, stronger on Saturday.",
    "Drink some water. Shake out your arms. Back to it.",
    "The set you're dreading is usually over in 40 seconds.",
    "Train like the scoreboard is watching. It is.",
    "You're not tired, you're building.",
    "Earn the rest day.",
    "Slow down on the way down. That's where it grows.",
    "Brace, breathe, own the rep.",
    "A little better than last time is a win.",
    "Nobody regrets the workout they finished.",
    "Chalk up the attitude. Leave the excuses in the locker."
  ];
  const KEY = "fl-live";
  let L = store.get(KEY, null);        // the workout in progress
  let tick = null, wake = null, audio = null, lastQuote = -1, quote = "", busy = false;
  let started = {};                    // stats at the start, for the summary

  const save = () => store.set(KEY, L);
  const overlay = () => document.getElementById("live");
  const program = () => PLANS[L.people[0]].days[L.day]; // both people share the program
  const exList = () => program().ex;
  const now = () => Date.now();

  // ---- helpers ----
  const eachHand = e => /each hand/.test(e.u);
  const wStep = e => eachHand(e) ? 1 : 2.5;
  const firstNum = s => { const m = String(s).match(/\d+(?:\.\d+)?/); return m ? Number(m[0]) : 0; };
  const fmt = n => (Math.round(n * 10) / 10).toString();
  const mmss = s => `${Math.floor(s / 60)}:${String(Math.max(0, s % 60)).padStart(2, "0")}`;
  function pickQuote() { let i; do { i = Math.floor(Math.random() * QUOTES.length); } while (i === lastQuote && QUOTES.length > 1); lastQuote = i; quote = QUOTES[i]; }

  // Whose turn and which set: turn t walks set 1 for everyone, then set 2, ...
  function turnInfo() {
    const e = exList()[L.ex], n = L.people.length;
    return { e, p: L.people[L.turn % n], set: Math.floor(L.turn / n), total: e.s * n };
  }
  function setsOf(p, id) { return ((L.sets[p] = L.sets[p] || {})[id] = L.sets[p][id] || []); }

  // What to aim for: last session's numbers and whether to go up.
  function plan(p, e, set) {
    const done = setsOf(p, e.id);
    if (set > 0 && done[set - 1]) return { w: done[set - 1].w, r: done[set - 1].r, hint: "" };
    const last = entriesFor(p, e.id)[0], top = GAME.topReps(e.r);
    const one = e.bw || e.t;
    if (!last) {
      const w = one ? 0 : firstNum(e.l[p]);
      return { w, r: one ? (GAME.lowReps(e.r) || 10) : top, hint: `First time: start around ${e.l[p]}. Pick a weight you could do about 2 more reps with.` };
    }
    if (one) {
      const best = Math.max(last.w, ...GAME.parseSets(last).map(s => s.r));
      return { w: 0, r: best, hint: `Last time (${fmtDate(last.ts)}): best ${fmtW(best, e)}. Try to match or beat it.` };
    }
    const sets = GAME.parseSets(last);
    const all = sets.length && sets.every(s => s.r >= top) && sets.length >= e.s;
    const repsTxt = sets.length ? sets.map(s => s.r).join(", ") : (last.reps || "");
    if (all) {
      const w = last.w + wStep(e);
      return { w, r: GAME.lowReps(e.r) || top, hint: `Last time: ${fmt(last.w)} kg × ${repsTxt}. You hit ${top} on every set, so go up to ${fmt(w)} kg.` };
    }
    return { w: last.w, r: top, hint: `Last time: ${fmt(last.w)} kg${repsTxt ? ` × ${repsTxt}` : ""}. Same weight; beat those reps.` };
  }

  // ---- sound, buzz, screen ----
  function beep() {
    try {
      if (!audio) return;
      [0, 0.25].forEach(t => {
        const o = audio.createOscillator(), g = audio.createGain();
        o.frequency.value = 880; o.connect(g); g.connect(audio.destination);
        g.gain.setValueAtTime(0.25, audio.currentTime + t); g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + t + 0.2);
        o.start(audio.currentTime + t); o.stop(audio.currentTime + t + 0.2);
      });
    } catch (e) {}
    try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch (e) {}
  }
  async function keepAwake() { try { if ("wakeLock" in navigator && !wake && document.visibilityState === "visible") { wake = await navigator.wakeLock.request("screen"); wake.addEventListener("release", () => { wake = null; }); } } catch (e) {} }
  document.addEventListener("visibilitychange", () => { if (L && document.visibilityState === "visible") { keepAwake(); draw(); } });

  // ---- celebrations ----
  function toast(html, cls) {
    const t = document.createElement("div"); t.className = "toast " + (cls || ""); t.setAttribute("role", "status"); t.innerHTML = html;
    document.body.appendChild(t); setTimeout(() => t.classList.add("out"), 2600); setTimeout(() => t.remove(), 3200);
  }
  function confetti() {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const box = document.createElement("div"); box.className = "confetti"; box.setAttribute("aria-hidden", "true");
    const colors = ["#C8402A", "#2A64CC", "#A87A0C", "#1F7A45", "#EE6A50", "#E2B94A"];
    for (let i = 0; i < 70; i++) {
      const s = document.createElement("i");
      s.style.left = Math.random() * 100 + "%"; s.style.background = colors[i % colors.length];
      s.style.animationDelay = Math.random() * 0.4 + "s"; s.style.setProperty("--x", (Math.random() * 120 - 60) + "px"); s.style.setProperty("--r", (Math.random() * 720 - 360) + "deg");
      box.appendChild(s);
    }
    document.body.appendChild(box); setTimeout(() => box.remove(), 2400);
  }

  // ---- open / start / end ----
  function open(d) { // show the setup screen for day d
    L = { stage: "setup", day: d, people: [person], ex: 0, turn: 0, sets: {}, rest: {}, saved: {}, results: {}, startedAt: now() };
    show();
  }
  function begin() {
    try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {}
    L.people = Object.keys(P).filter(p => L.people.includes(p)); // lighter lifter first, same order as the picker
    L.stage = "warm"; L.startedAt = now();
    started = {}; L.people.forEach(p => { const s = GAME.stats(p); started[p] = { xp: s.xp, level: s.level, badges: s.badges.filter(b => b.has).map(b => b.id) }; });
    L.started = started;
    save(); keepAwake(); draw();
  }
  function show() {
    overlay().hidden = false; document.body.classList.add("live-on");
    if (!tick) tick = setInterval(onTick, 250);
    keepAwake(); draw();
  }
  function close() {
    overlay().hidden = true; document.body.classList.remove("live-on");
    clearInterval(tick); tick = null;
    try { wake && wake.release(); } catch (e) {} wake = null;
    L = null; store.set(KEY, null); render();
  }
  async function finishEarly() {
    if (!confirm("End this workout? Exercises you finished are already saved.")) return;
    await saveExercise(true);
    L.stage = "done"; L.endedAt = now(); save(); draw();
  }

  // ---- sets ----
  function doneSet() {
    const { e, p, set, total } = turnInfo();
    const root = overlay();
    const w = e.bw || e.t ? 0 : parseFloat(root.querySelector("#lv-w").value);
    const r = parseFloat(root.querySelector("#lv-r").value);
    if (!(r >= 0) || (!(e.bw || e.t) && !(w >= 0))) { toast("Enter the weight and reps first.", "warn"); return; }
    setsOf(p, e.id)[set] = { w: e.bw || e.t ? 0 : w, r };
    L.rest[p] = now() + GAME.restSecs(e.rest) * 1000;
    L.turn++; pickQuote();
    if (L.turn >= total) return nextExercise();
    save(); draw();
  }
  function undo() {
    if (L.turn === 0) return;
    L.turn--;
    const { e, p, set } = turnInfo();
    setsOf(p, e.id).splice(set, 1); L.rest[p] = 0;
    save(); draw();
  }
  async function nextExercise() {
    await saveExercise(false);
    L.ex++; L.turn = 0;
    if (L.ex >= exList().length) { L.stage = "done"; L.endedAt = now(); }
    save(); draw();
  }
  // Save the current exercise: one log row per person who did at least one set.
  async function saveExercise(partial) {
    const e = exList()[L.ex]; if (!e || L.stage !== "lift") return;
    busy = true; draw();
    for (const p of L.people) {
      const key = p + ":" + e.id;
      const sets = setsOf(p, e.id).filter(Boolean);
      if (!sets.length || L.saved[key]) continue;
      const one = e.bw || e.t;
      const w = one ? Math.max(...sets.map(s => s.r)) : Math.max(...sets.map(s => s.w));
      const same = sets.every(s => s.w === sets[0].w);
      const reps = one ? sets.map(s => s.r).join(", ") : same ? sets.map(s => s.r).join(", ") : sets.map(s => `${s.r}×${fmt(s.w)}`).join(", ");
      try {
        const saved = await saveEntry({ p, d: L.day, ex: e.id, exName: e.n, unit: e.u, w, reps });
        L.saved[key] = true;
        const pr = GAME.isPR(saved);
        const vol = one ? 0 : sets.reduce((a, s) => a + s.w * s.r * (eachHand(e) ? 2 : 1), 0);
        const R = L.results[p] = L.results[p] || { ex: 0, sets: 0, vol: 0, prs: [] };
        R.ex++; R.sets += sets.length; R.vol += vol;
        if (pr) { R.prs.push(e.n); confetti(); toast(`<b>New PR!</b> ${esc(P[p])} · ${esc(e.n)} <span>+50 XP</span>`, "pr"); }
        else toast(`Saved · ${esc(P[p])} · ${esc(e.n)}${saved.pending ? " (will sync when online)" : ""}`);
      } catch (err) {
        toast(err && err.code === "wrong_pin" ? "Enter the family PIN again, then retry." : "Couldn't save that exercise. Check the numbers.", "warn");
      }
    }
    busy = false;
    if (partial) save();
  }

  // ---- drawing ----
  function header(title) {
    const list = exList(), i = Math.min(L.ex, list.length);
    const pctDone = L.stage === "done" ? 100 : L.stage === "lift" ? (i + (L.turn / turnInfo().total)) / list.length * 100 : 0;
    return `<div class="lv-top">
      <button class="lv-x" data-a="end" aria-label="End workout">✕</button>
      <span class="eyebrow">${esc(title)}</span>
      <span class="lv-clock" id="lv-clock">${mmss(Math.floor(((L.endedAt || now()) - L.startedAt) / 1000))}</span>
    </div>
    <div class="lv-prog" role="progressbar" aria-label="Workout progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pctDone)}"><span style="width:${pctDone}%"></span></div>`;
  }
  function draw() {
    const root = overlay(); if (!root || !L) return;
    const D = program();
    let h = "";
    if (L.stage === "setup") {
      h = `${header(`Day ${L.day}`)}
        <h2>${esc(D.title)}</h2><p class="lede">${esc(D.sub)} · ${D.ex.length} exercises</p>
        <fieldset class="lv-who"><legend class="eyebrow">Who's lifting?</legend>
          ${Object.keys(P).map(p => `<label style="--pc:${pcVar[p]}"><input type="checkbox" value="${p}" ${L.people.includes(p) ? "checked" : ""}> ${esc(P[p])}</label>`).join("")}
        </fieldset>
        <p class="fine">With both of you, the app alternates turns: one lifts while the other rests.</p>
        <button class="bigbtn" data-a="begin">Start workout</button>`;
    } else if (L.stage === "warm") {
      h = `${header(`Day ${L.day} · Warm-up`)}
        <h2>Warm-up</h2><p class="lv-cue">${esc(D.warm)}</p>
        <div class="lv-quote">“${esc(quote || (pickQuote(), quote))}”</div>
        <button class="bigbtn" data-a="lift">Warm-up done · start lifting</button>`;
    } else if (L.stage === "lift" && L.turn >= turnInfo().total) {
      h = `${header(`Exercise ${L.ex + 1} of ${exList().length}`)}<p class="lv-cue">Saving ${esc(exList()[L.ex].n)}…</p>`;
    } else if (L.stage === "lift") {
      const { e, p, set } = turnInfo();
      const restLeft = Math.ceil(((L.rest[p] || 0) - now()) / 1000);
      const nextLine = `${L.people.length > 1 ? `<b style="color:${pcVar[p]}">${esc(P[p])}</b> · ` : ""}set ${set + 1} of ${e.s}`;
      if (restLeft > 0) {
        const full = GAME.restSecs(e.rest), frac = Math.max(0, Math.min(1, restLeft / full));
        h = `${header(`Exercise ${L.ex + 1} of ${exList().length}`)}
          <div class="lv-rest" style="--pc:${pcVar[p]}">
            <span class="eyebrow">Rest${L.people.length > 1 ? ` · ${esc(P[p])}` : ""}</span>
            <svg viewBox="0 0 120 120" class="ring" aria-hidden="true"><circle cx="60" cy="60" r="52" class="ring-bg"/><circle cx="60" cy="60" r="52" class="ring-fg" id="lv-ring" style="stroke-dashoffset:${(1 - frac) * 326.7}"/></svg>
            <div class="lv-time" id="lv-time" aria-live="off">${mmss(restLeft)}</div>
            <div class="lv-restbtns"><button class="btn" data-a="more">+15 s</button><button class="btn primary" data-a="skip">Skip rest</button></div>
            <div class="lv-quote">“${esc(quote)}”</div>
            <p class="fine">Next: ${nextLine} · ${esc(e.n)}</p>
          </div>`;
      } else {
        const pl = plan(p, e, set), one = e.bw || e.t, done = setsOf(p, e.id);
        const dots = Array.from({ length: e.s }, (_, j) => `<span class="${done[j] ? "on" : j === set ? "now" : ""}">${done[j] ? (one ? done[j].r : `${fmt(done[j].w)}×${done[j].r}`) : j + 1}</span>`).join("");
        h = `${header(`Exercise ${L.ex + 1} of ${exList().length}`)}
          <div class="lv-ex" style="--pc:${pcVar[p]}">
            ${L.people.length > 1 ? `<span class="lv-up">${esc(P[p])}'s turn</span>` : ""}
            <h2>${esc(e.n)}</h2>
            <div class="lv-target">${e.s} × ${esc(e.r)}${e.i ? ` · effort ${e.i}/10` : ""} · rest ${esc(e.rest)}</div>
            <div class="lv-dots" aria-label="Sets">${dots}</div>
            ${pl.hint ? `<p class="lv-hint">${esc(pl.hint)}</p>` : ""}
            ${one ? "" : `<div class="stepper"><span class="eyebrow">${esc(e.u)}</span>
              <button class="sbtn" data-a="w-" aria-label="Less weight">−</button><input id="lv-w" type="number" inputmode="decimal" step="0.5" min="0" value="${fmt(pl.w)}" aria-label="Weight, ${esc(e.u)}"><button class="sbtn" data-a="w+" aria-label="More weight">+</button></div>`}
            <div class="stepper"><span class="eyebrow">${e.t ? "Seconds" : "Reps"}</span>
              <button class="sbtn" data-a="r-" aria-label="Fewer">−</button><input id="lv-r" type="number" inputmode="numeric" min="0" value="${pl.r}" aria-label="${e.t ? "Seconds" : "Reps"}"><button class="sbtn" data-a="r+" aria-label="More">+</button></div>
            <button class="bigbtn" data-a="done" ${busy ? "disabled" : ""}>${busy ? "Saving…" : "Done · set " + (set + 1)}</button>
            <details class="lv-how"><summary>How to do it</summary><p>${esc(e.c)}</p></details>
            <div class="lv-links">${L.turn > 0 ? `<button class="linkbtn" data-a="undo">Undo last set</button>` : ""}<button class="linkbtn" data-a="skipex">Skip exercise</button></div>
          </div>`;
      }
    } else if (L.stage === "done") {
      h = `${header(`Day ${L.day} · Done`)}<h2>Workout done 🎉</h2>
        <p class="lv-cue">Cool-down: ${esc(D.cool || STRETCH)}</p>
        ${L.people.map(p => {
          const R = L.results[p] || { ex: 0, sets: 0, vol: 0, prs: [] }, s = GAME.stats(p), st = (L.started || {})[p] || { xp: s.xp, level: s.level, badges: [] };
          const newB = s.badges.filter(b => b.has && !st.badges.includes(b.id));
          return `<div class="lv-sum" style="--pc:${pcVar[p]}"><h3>${esc(P[p])}</h3>
            <div class="minis"><span><b>${R.ex}</b>exercises</span><span><b>${R.sets}</b>sets</span><span><b>${Math.round(R.vol)}</b>kg moved</span><span><b>+${Math.max(0, s.xp - st.xp)}</b>XP</span></div>
            ${s.level > st.level ? `<p class="lv-big">Level up! Level ${s.level} · ${s.title}</p>` : `<p class="fine">Level ${s.level} · ${s.to - s.xp} XP to level ${s.level + 1}</p>`}
            ${R.prs.length ? `<p><b>New records:</b> ${R.prs.map(esc).join(", ")}</p>` : ""}
            ${newB.length ? `<p><b>New badges:</b> ${newB.map(b => `${b.icon} ${esc(b.name)}`).join(", ")}</p>` : ""}
          </div>`;
        }).join("")}
        <div class="lv-quote">“${esc(quote || (pickQuote(), quote))}”</div>
        <button class="bigbtn" data-a="close">Close</button>`;
    }
    root.innerHTML = `<div class="lv-inner">${h}</div>`;
    wireLive(root);
  }
  function onTick() {
    if (!L || overlay().hidden) return;
    const c = document.getElementById("lv-clock"); if (c && !L.endedAt) c.textContent = mmss(Math.floor((now() - L.startedAt) / 1000));
    if (L.stage !== "lift") return;
    const t = document.getElementById("lv-time"); if (!t) return;
    const { e, p } = turnInfo();
    const left = Math.ceil(((L.rest[p] || 0) - now()) / 1000);
    if (left <= 0) { beep(); draw(); return; }
    t.textContent = mmss(left);
    const ring = document.getElementById("lv-ring");
    if (ring) ring.style.strokeDashoffset = (1 - Math.max(0, Math.min(1, left / GAME.restSecs(e.rest)))) * 326.7;
  }
  function bump(id, d) { const i = overlay().querySelector(id); if (!i) return; const v = Math.max(0, (parseFloat(i.value) || 0) + d); i.value = fmt(v); }
  function wireLive(root) {
    root.querySelectorAll("[data-a]").forEach(b => b.onclick = async () => {
      const a = b.dataset.a;
      if (a === "begin") {
        const chosen = [...root.querySelectorAll(".lv-who input:checked")].map(i => i.value);
        if (!chosen.length) { toast("Pick at least one person.", "warn"); return; }
        L.people = chosen; begin();
      } else if (a === "lift") { L.stage = "lift"; save(); draw(); }
      else if (a === "done") doneSet();
      else if (a === "undo") undo();
      else if (a === "skipex") { if (confirm("Skip the rest of this exercise? Sets you've done are saved.")) nextExercise(); }
      else if (a === "skip") { L.people.forEach(p => { if (p === turnInfo().p) L.rest[p] = 0; }); save(); draw(); }
      else if (a === "more") { const p = turnInfo().p; L.rest[p] = Math.max(L.rest[p] || 0, now()) + 15000; save(); onTick(); }
      else if (a === "w-" || a === "w+") bump("#lv-w", (a === "w+" ? 1 : -1) * wStep(turnInfo().e));
      else if (a === "r-" || a === "r+") bump("#lv-r", (a === "r+" ? 1 : -1) * (turnInfo().e.t ? 5 : 1));
      else if (a === "end") { if (L.stage === "setup" || L.stage === "done") close(); else finishEarly(); }
      else if (a === "close") close();
    });
  }

  // Resume a workout left open (reload, phone locked) if it's from the last 12 hours.
  function resume() {
    if (!L) return;
    if (L.stage === "setup" || now() - L.startedAt > 12 * 3600e3 || !PLANS[L.people[0]] || !PLANS[L.people[0]].days[L.day]) { L = null; store.set(KEY, null); return; }
    started = L.started || {}; pickQuote(); show();
  }
  const active = () => !!(L && L.stage !== "setup" && L.stage !== "done");

  return { open, resume, active, day: () => L && L.day };
})();
