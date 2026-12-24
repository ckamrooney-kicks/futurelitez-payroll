import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.PAYROLL_CONFIG || {};
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const RATES = [40, 45, 50, 55];
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const app = document.getElementById("app");
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parseIso = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const fmt = (d) => `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
const fmtShort = (d) => `${MONTHS[d.getMonth()]} ${d.getDate()}`;

function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 3000);
}
function store(k, v) {
  try {
    if (v === undefined) return JSON.parse(localStorage.getItem(k) || "null");
    if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v));
  } catch { return null; }
}

/* ── Pay periods: 21st → 20th, paid on the 1st of the next month ── */
export function periodFor(endY, endM) {
  const end = new Date(endY, endM + 1, -1), start = new Date(endY, endM, 0), pay = new Date(endY, endM + 1, 1);
  return { key: `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, "0")}`, start, end, pay,
    label: `${fmtShort(start)} – ${fmtShort(end)}, ${end.getFullYear()}` };
}
export function currentPeriod(today = new Date()) {
  const thisMonth = periodFor(today.getFullYear(), today.getMonth());
  return today.getDate() > thisMonth.end.getDate() ? periodFor(today.getFullYear(), today.getMonth() + 1) : thisMonth;
}
export const periodByKey = (k) => { const [y, m] = k.split("-").map(Number); return periodFor(y, m - 1); };
function periodOptions(back = 6) {
  const cur = currentPeriod(), out = [];
  for (let i = 1; i >= -back; i--) out.push(periodFor(cur.end.getFullYear(), cur.end.getMonth() + i));
  return out;
}
function periodSelectHtml(id, selected) {
  const cur = currentPeriod().key;
  return `<select id="${id}">${periodOptions().map((p) =>
    `<option value="${p.key}" ${p.key === selected ? "selected" : ""}>${p.label}${p.key === cur ? " (current)" : ""}</option>`).join("")}</select>`;
}

/* ── App state ── */
let session = null, me = null, tab = "sheet", booted = false;

sb.auth.onAuthStateChange((_evt, s) => {
  const changed = (s?.user?.id ?? null) !== (session?.user?.id ?? null);
  session = s;
  // Supabase recommends not awaiting other Supabase calls inside this callback
  if (!booted || changed) { booted = true; setTimeout(boot, 0); }
});

async function boot() {
  if (!SUPABASE_URL || SUPABASE_URL.includes("YOUR-PROJECT")) {
    app.innerHTML = `<div class="login panel"><h2>Almost there</h2><p class="note">Add your Supabase URL and key to <b>web/config.js</b>, then reload.</p></div>`;
    return;
  }
  if (!session) return renderLogin();
  const email = session.user.email.toLowerCase();
  const { data, error } = await sb.from("employees").select("*").eq("email", email).maybeSingle();
  if (error) { app.innerHTML = `<div class="login panel"><h2>Can't load your account</h2><p class="note">${esc(error.message)}</p></div>`; return; }
  me = data;
  if (!me || !me.active) {
    app.innerHTML = `<div class="login panel"><h2>Not on the roster yet</h2>
      <p class="note">${esc(email)} isn't on the FuturElitez payroll roster. Ask an admin to add this exact email, then sign in again.</p>
      <button class="btn" id="signout">Sign out</button></div>`;
    $("signout").onclick = () => sb.auth.signOut();
    return;
  }
  renderShell();
}

/* ── Login: email → 6-digit code (works inside the home-screen app, unlike magic links) ── */
function renderLogin(sentTo) {
  app.innerHTML = `<div class="login stack">
    <div><div class="eyebrow">FuturElitez</div><h1>Coach Payroll</h1></div>
    <div class="panel">
      ${sentTo ? `
        <p>We emailed a 6-digit code to <b>${esc(sentTo)}</b>.</p>
        <label class="f">Code<input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="123456"></label>
        <button class="btn primary" id="verify">Sign in</button>
        <button class="btn link" id="back">Use a different email</button>`
      : `
        <label class="f">Your work email<input id="email" type="email" autocomplete="email" placeholder="you@futurelitez.com"></label>
        <button class="btn primary" id="send">Email me a sign-in code</button>
        <p class="note">Use the email your admin added to the payroll roster.</p>`}
    </div></div>`;
  if (sentTo) {
    $("code").focus();
    $("back").onclick = () => renderLogin();
    const go = async () => {
      const token = $("code").value.trim();
      if (!token) return;
      $("verify").disabled = true;
      const { error } = await sb.auth.verifyOtp({ email: sentTo, token, type: "email" });
      if (error) { toast("That code didn't work. Check it or request a new one."); $("verify").disabled = false; }
    };
    $("verify").onclick = go;
    $("code").onkeydown = (e) => { if (e.key === "Enter") go(); };
  } else {
    const send = async () => {
      const email = $("email").value.trim().toLowerCase();
      if (!email.includes("@")) return toast("Enter your email");
      $("send").disabled = true;
      const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
      if (error) { toast(error.message); $("send").disabled = false; return; }
      renderLogin(email);
    };
    $("send").onclick = send;
    $("email").onkeydown = (e) => { if (e.key === "Enter") send(); };
  }
}

/* ── Shell with tabs ── */
function renderShell() {
  const isAdmin = me.role === "admin";
  const canAttend = isAdmin || !!me.attendance_access;
  const p = currentPeriod();
  if (isAdmin && tab === "sheet") tab = "attend"; // admins don't submit timesheets
  app.innerHTML = `
    <div class="head">
      <div><div class="eyebrow">FuturElitez · ${esc(me.full_name)}</div><h1>Coach Payroll</h1></div>
      <div class="period"><span class="eyebrow">Current pay period</span><b>${p.label}</b><span class="pill">Paid ${fmt(p.pay)}</span></div>
    </div>
    <div class="tabs" role="tablist">
      ${isAdmin ? "" : `<button role="tab" data-tab="sheet">My timesheet</button>`}
      ${canAttend ? `<button role="tab" data-tab="attend">Attendance</button>` : ""}
      ${isAdmin ? `<button role="tab" data-tab="subs">Submissions</button><button role="tab" data-tab="roster">Employees</button><button role="tab" data-tab="settings">Settings</button>` : ""}
      <button role="tab" data-tab="signout" style="margin-left:auto">Sign out</button>
    </div>
    <div id="view"></div>`;
  app.querySelector(".tabs").onclick = (e) => {
    const t = e.target.dataset?.tab; if (!t) return;
    if (t === "signout") return sb.auth.signOut();
    tab = t; showTab();
  };
  showTab();
}
function showTab() {
  for (const b of app.querySelectorAll(".tabs button")) b.setAttribute("aria-selected", b.dataset.tab === tab);
  document.querySelector(".bar")?.remove();
  ({ sheet: renderSheet, attend: renderAttendance, subs: renderSubs, roster: renderRoster, settings: renderSettings }[tab] || renderSheet)();
}

/* ── Timesheet ── */
let sheet = null; // { periodKey, entries: {date: {on, hours, rate, extra}}, notes, existing }

function buildEntries(p, prev) {
  const entries = {};
  for (let d = new Date(p.start); d <= p.end; d.setDate(d.getDate() + 1)) {
    if ((me.workdays || []).includes(d.getDay())) {
      const k = iso(d);
      entries[k] = prev?.[k] ?? { on: true, hours: Number(me.default_hours), rate: me.default_rate, extra: false };
    }
  }
  if (prev) for (const k in prev) if (!entries[k]) entries[k] = { ...prev[k], extra: true };
  return entries;
}
const draftKey = (k) => `fe-payroll:${me.id}:${k}`;
const saveDraft = () => sheet && store(draftKey(sheet.periodKey), { entries: sheet.entries, notes: sheet.notes });

async function renderSheet(periodKey = sheet?.periodKey || currentPeriod().key) {
  if (me.attendance_tracked) return renderLockedSheet(periodKey);
  const view = $("view");
  view.innerHTML = `<div class="stack">
    <div class="panel">
      <div class="row">
        <label class="f">Pay period ${periodSelectHtml("periodSel", periodKey)}</label>
      </div>
      <p class="note" id="sched"></p>
      <div id="status"></div>
    </div>
    <div class="panel">
      <div class="head" style="margin:0">
        <h2>Dates worked</h2>
        <label class="f" style="flex-direction:row;align-items:center;gap:6px">Set all rates
          <select id="bulkRate" style="width:auto"><option value="">—</option>${RATES.map((r) => `<option value="${r}">$${r}</option>`).join("")}</select>
        </label>
      </div>
      <p class="note">Filled in from your set workdays. Untick days you didn't work, adjust hours, and add any extra dates.</p>
      <div class="tablewrap"><table class="days">
        <thead><tr><th>Worked</th><th>Date</th><th>Hours</th><th>Rate/hr</th><th style="text-align:right">Amount</th></tr></thead>
        <tbody id="dayRows"></tbody>
      </table></div>
      <div class="row" style="align-items:end">
        <label class="f">Add an extra date<input type="date" id="extraDate"></label>
        <div style="flex:0 0 auto"><button class="btn" id="addExtra">Add date</button></div>
      </div>
      <label class="f">Notes for admins (optional)<textarea id="notes" rows="2" maxlength="1000" placeholder="e.g. Covered U9 session for another coach on the 14th"></textarea></label>
    </div>
  </div>`;
  document.querySelectorAll(".bar").forEach((b) => b.remove());
  if (tab !== "sheet") return;
  const bar = document.createElement("div");
  bar.className = "bar";
  bar.innerHTML = `<div class="in"><div class="total"><small id="totalMeta"></small><span class="big" id="totalAmt">$0.00</span></div>
    <button class="btn primary" id="submitBtn">Submit for payroll</button></div>`;
  document.body.appendChild(bar);

  const p = periodByKey(periodKey);
  $("sched").textContent = `Your set days: ${(me.workdays || []).slice().sort().map((d) => WD[d]).join(", ") || "none"} · default ${money(me.default_rate)}/hr · ${Number(me.default_hours)} hrs/day · paid ${fmt(p.pay)}`;
  $("extraDate").min = iso(p.start); $("extraDate").max = iso(p.end);

  const { data: existing } = await sb.from("submissions").select("*").eq("employee_id", me.id).eq("period_key", periodKey).maybeSingle();
  const draft = store(draftKey(periodKey));
  let prev = draft?.entries;
  if (!prev && existing) {
    prev = {};
    for (const r of existing.rows) prev[r.date] = { on: true, hours: r.hours, rate: r.rate, extra: !!r.extra };
    // scheduled days that were left off the submission show as unticked
    const sched = buildEntries(p, null);
    for (const k in sched) if (!prev[k]) prev[k] = { ...sched[k], on: false };
  }
  sheet = { periodKey, entries: buildEntries(p, prev), notes: draft?.notes ?? existing?.notes ?? "", existing };
  $("notes").value = sheet.notes;
  renderStatus();
  drawRows();

  $("periodSel").onchange = (e) => { sheet = null; renderSheet(e.target.value); };
  $("dayRows").onchange = (e) => {
    const [kind, ...rest] = (e.target.id || "").split("_"); const k = rest.join("_"); const en = sheet.entries[k]; if (!en) return;
    if (kind === "on") en.on = e.target.checked;
    if (kind === "hrs") en.hours = Math.min(12, Math.max(0, parseFloat(e.target.value) || 0));
    if (kind === "rate") en.rate = Number(e.target.value);
    saveDraft(); drawRows();
  };
  $("dayRows").onclick = (e) => { const k = e.target.dataset?.del; if (!k) return; delete sheet.entries[k]; saveDraft(); drawRows(); };
  $("addExtra").onclick = () => {
    const v = $("extraDate").value; if (!v) return;
    const d = parseIso(v);
    if (d < p.start || d > p.end) return toast("That date is outside this pay period");
    if (sheet.entries[v]) { sheet.entries[v].on = true; toast("Already listed, marked as worked"); }
    else sheet.entries[v] = { on: true, hours: Number(me.default_hours), rate: me.default_rate, extra: true };
    $("extraDate").value = ""; saveDraft(); drawRows();
  };
  $("bulkRate").onchange = (e) => { const r = Number(e.target.value); if (!r) return; for (const k in sheet.entries) sheet.entries[k].rate = r; e.target.value = ""; saveDraft(); drawRows(); };
  $("notes").oninput = (e) => { sheet.notes = e.target.value; clearTimeout(saveDraft._t); saveDraft._t = setTimeout(saveDraft, 400); };
  $("submitBtn").onclick = submit;
}

/* ── Timesheet built from attendance (locked): coach reviews and submits ── */
async function renderLockedSheet(periodKey) {
  document.querySelectorAll(".bar").forEach((b) => b.remove());
  const p = periodByKey(periodKey);
  const { data: open } = await sb.from("payroll_open_periods").select("period_key").eq("period_key", periodKey).maybeSingle();
  if (open) return renderOpenSheet(periodKey, p);
  $("view").innerHTML = `<div class="stack">
    <div class="panel">
      <label class="f">Pay period ${periodSelectHtml("periodSel", periodKey)}</label>
      <p class="note">Your dates and sessions are filled in from coach attendance, recorded by Ckameron and Demitri. Check them, then submit. If anything is missing or wrong, tell them before you submit so they can fix it. Paid ${fmt(p.pay)}.</p>
      <div id="status"></div>
    </div>
    <div class="panel">
      <h2>Sessions you coached</h2>
      <div class="tablewrap"><table class="days">
        <thead><tr><th>Date</th><th>Sessions</th><th>Hours</th><th style="text-align:right">Amount</th></tr></thead>
        <tbody id="lockRows"><tr><td colspan="4" class="note">Loading…</td></tr></tbody>
      </table></div>
      <label class="f">Notes for admins (optional)<textarea id="notes" rows="2" maxlength="1000" placeholder="e.g. I also covered the Dec 14 clinic"></textarea></label>
    </div>
  </div>`;
  $("periodSel").onchange = (e) => renderLockedSheet(e.target.value);
  if (tab !== "sheet") return;
  const bar = document.createElement("div");
  bar.className = "bar";
  bar.innerHTML = `<div class="in"><div class="total"><small id="totalMeta"></small><span class="big" id="totalAmt">$0.00</span></div>
    <button class="btn primary" id="submitBtn" disabled>Submit for payroll</button></div>`;
  document.body.appendChild(bar);

  const [{ data: att, error }, { data: existing }] = await Promise.all([
    sb.from("session_attendance").select("work_date, hours, training_sessions(name)").eq("employee_id", me.id)
      .gte("work_date", iso(p.start)).lte("work_date", iso(p.end)).order("work_date"),
    sb.from("submissions").select("*").eq("employee_id", me.id).eq("period_key", periodKey).maybeSingle(),
  ]);
  if (error) { $("lockRows").innerHTML = `<tr><td colspan="4"><div class="notice">${esc(error.message)}</div></td></tr>`; return; }
  const byDate = {};
  for (const a of att || []) { const d = (byDate[a.work_date] ||= { hours: 0, sessions: [] }); d.hours += Number(a.hours); d.sessions.push(a.training_sessions?.name || "Session"); }
  const dates = Object.keys(byDate).sort();
  const rate = Number(me.default_rate);
  let hours = 0;
  $("lockRows").innerHTML = dates.length ? dates.map((k) => {
    const d = parseIso(k), r = byDate[k], h = Math.round(r.hours * 100) / 100; hours += h;
    return `<tr><td class="dt"><b>${WD[d.getDay()]} ${fmtShort(d)}</b></td><td>${esc(r.sessions.join(", "))}</td><td>${h}</td><td class="amt">${money(h * rate)}</td></tr>`;
  }).join("") : `<tr><td colspan="4" class="note">No sessions recorded for you in this period yet. They appear here as Ckameron and Demitri mark attendance.</td></tr>`;
  hours = Math.round(hours * 100) / 100;
  $("totalAmt").textContent = money(hours * rate);
  $("totalMeta").textContent = `${dates.length} day${dates.length === 1 ? "" : "s"} · ${hours} hrs · ${money(rate)}/hr`;
  $("notes").value = existing?.notes || "";

  // status of an earlier submission, and whether attendance changed since
  const st = $("status");
  const btn = $("submitBtn");
  const paid = existing?.status === "paid";
  if (existing) {
    const same = existing.rows.length === dates.length && existing.rows.every((r) => byDate[r.date] && Math.abs(Number(r.hours) - byDate[r.date].hours) < 0.01);
    st.innerHTML = `<div class="${paid ? "ok" : "notice"}">${paid ? "Paid" : "Submitted"} ${new Date(paid ? existing.paid_at || existing.submitted_at : existing.submitted_at).toLocaleDateString("en-US")} · ${money(existing.total)}
      ${paid ? "" : same ? " · Up to date." : " · Attendance changed since you submitted. Review and submit again."}</div>
      <div class="acts" style="margin-top:8px"><button class="btn small" id="myPdf">Download my PDF</button></div>`;
    $("myPdf").onclick = () => downloadPdf(existing.id, $("myPdf"));
  }
  btn.disabled = paid || !dates.length;
  btn.textContent = paid ? "Paid — locked" : existing ? "Submit again" : "Submit for payroll";
  $("notes").disabled = paid;
  btn.onclick = async () => {
    btn.disabled = true; btn.textContent = "Submitting…";
    const { data, error } = await sb.functions.invoke("submit-timesheet", { body: { period_key: periodKey, notes: $("notes").value.trim(), rows: [] } });
    if (error) {
      let msg = "Couldn't submit. Check your connection and try again.";
      try { msg = (await error.context.json()).error || msg; } catch {}
      toast(msg); btn.disabled = false; btn.textContent = existing ? "Submit again" : "Submit for payroll"; return;
    }
    toast(data.emailed ? `Submitted · ${money(data.total)} · emailed to admins` : `Submitted · ${money(data.total)}`);
    await renderLockedSheet(periodKey);
    if (!data.emailed && data.emailError) $("status").insertAdjacentHTML("beforeend", `<div class="notice" style="margin-top:8px">Saved for admins, but the email didn't go out: ${esc(data.emailError)}</div>`);
  };
}

/* ── Opened period: coach picks their own days and sessions; recorded attendance stays locked in ── */
async function renderOpenSheet(periodKey, p) {
  $("view").innerHTML = `<div class="stack">
    <div class="panel">
      <label class="f">Pay period ${periodSelectHtml("periodSel", periodKey)}</label>
      <p class="note">For this pay period, tap the sessions you coached each day. Sessions with a lock were already recorded in Attendance by Ckameron or Demitri and are included automatically. Paid ${fmt(p.pay)}.</p>
      <div id="sessLegend" class="note"></div>
      <div id="status"></div>
    </div>
    <div class="panel">
      <h2>Your sessions</h2>
      <div id="openDays" class="list"><div class="note">Loading…</div></div>
      <label class="f">Notes for admins (optional)<textarea id="notes" rows="2" maxlength="1000" placeholder="e.g. covered for Gage on Dec 10"></textarea></label>
    </div>
  </div>`;
  $("periodSel").onchange = (e) => renderLockedSheet(e.target.value);
  if (tab !== "sheet") return;
  const bar = document.createElement("div");
  bar.className = "bar";
  bar.innerHTML = `<div class="in"><div class="total"><small id="totalMeta"></small><span class="big" id="totalAmt">$0.00</span></div>
    <button class="btn primary" id="submitBtn" disabled>Submit for payroll</button></div>`;
  document.body.appendChild(bar);

  const [{ data: sessions, error: sErr }, { data: att, error: aErr }, { data: existing }] = await Promise.all([
    sb.from("training_sessions").select("id, name, hours, active, sort").order("sort").order("name"),
    sb.from("session_attendance").select("work_date, session_id").eq("employee_id", me.id).gte("work_date", iso(p.start)).lte("work_date", iso(p.end)),
    sb.from("submissions").select("*").eq("employee_id", me.id).eq("period_key", periodKey).maybeSingle(),
  ]);
  if (sErr || aErr) { $("openDays").innerHTML = `<div class="notice">${esc((sErr || aErr).message)}</div>`; return; }
  const locked = {}; // date -> Set(session_id) recorded in Attendance
  for (const a of att || []) (locked[a.work_date] ||= new Set()).add(a.session_id);
  const lockedIds = new Set((att || []).map((a) => a.session_id));
  const shown = (sessions || []).filter((x) => x.active || lockedIds.has(x.id));
  const byId = Object.fromEntries((sessions || []).map((x) => [x.id, x]));
  const short = (x) => x.name.split(" · ")[0];
  $("sessLegend").innerHTML = shown.filter((x) => x.name.includes(" · ")).map((x) => `<b>${esc(short(x))}</b>: ${esc(x.name.split(" · ").slice(1).join(" · "))} (${Number(x.hours)} hr${Number(x.hours) === 1 ? "" : "s"})`).join("<br>");

  const picked = {}; // date -> Set(session_id)
  for (const r of existing?.rows || []) for (const id of r.session_ids || []) (picked[r.date] ||= new Set()).add(id);
  for (const [d, set] of Object.entries(locked)) for (const id of set) (picked[d] ||= new Set()).add(id);

  const paid = existing?.status === "paid";
  const rate = Number(me.default_rate);
  const days = [];
  for (let d = new Date(p.start); d <= p.end; d.setDate(d.getDate() + 1)) days.push(iso(d));
  const list = $("openDays"); list.innerHTML = "";
  for (const k of days) {
    const d = parseIso(k);
    const el = document.createElement("div"); el.className = "item openday";
    el.innerHTML = `<div class="who"><b>${WD[d.getDay()]} ${fmtShort(d)}</b><span class="dayhrs"></span></div>
      <div class="chips">${shown.map((x) => {
        const isLocked = locked[k]?.has(x.id);
        return `<button type="button" class="chip${isLocked ? " locked" : ""}" data-s="${x.id}" aria-pressed="${!!picked[k]?.has(x.id)}" ${isLocked || paid ? "disabled" : ""} title="${esc(x.name)}${isLocked ? " (recorded in Attendance)" : ""}">${isLocked ? "🔒 " : ""}${esc(short(x))}</button>`;
      }).join("")}</div>`;
    el.querySelectorAll("[data-s]").forEach((b) => b.onclick = () => {
      const set = (picked[k] ||= new Set());
      set.has(b.dataset.s) ? set.delete(b.dataset.s) : set.add(b.dataset.s);
      b.setAttribute("aria-pressed", set.has(b.dataset.s));
      update();
    });
    list.appendChild(el);
  }
  function update() {
    let hours = 0, n = 0;
    list.querySelectorAll(".openday").forEach((el, i) => {
      const h = [...(picked[days[i]] || [])].reduce((a, id) => a + Number(byId[id]?.hours || 0), 0);
      el.querySelector(".dayhrs").textContent = h ? `${Math.round(h * 100) / 100} hrs · ${money(h * rate)}` : "";
      el.classList.toggle("on", h > 0);
      if (h) { hours += h; n++; }
    });
    hours = Math.round(hours * 100) / 100;
    $("totalAmt").textContent = money(hours * rate);
    $("totalMeta").textContent = `${n} day${n === 1 ? "" : "s"} · ${hours} hrs · ${money(rate)}/hr`;
    $("submitBtn").disabled = paid || !n;
  }
  update();
  $("notes").value = existing?.notes || "";
  $("notes").disabled = paid;
  const btn = $("submitBtn");
  if (existing) {
    $("status").innerHTML = `<div class="${paid ? "ok" : "notice"}">${paid ? "Paid" : "Submitted"} ${new Date(paid ? existing.paid_at || existing.submitted_at : existing.submitted_at).toLocaleDateString("en-US")} · ${money(existing.total)}${paid ? "" : " · You can change your sessions and submit again until it's paid."}</div>
      <div class="acts" style="margin-top:8px"><button class="btn small" id="myPdf">Download my PDF</button></div>`;
    $("myPdf").onclick = () => downloadPdf(existing.id, $("myPdf"));
  }
  btn.textContent = paid ? "Paid — locked" : existing ? "Submit again" : "Submit for payroll";
  btn.onclick = async () => {
    btn.disabled = true; btn.textContent = "Submitting…";
    const rows = days.filter((k) => picked[k]?.size).map((k) => ({ date: k, session_ids: [...picked[k]] }));
    const { data, error } = await sb.functions.invoke("submit-timesheet", { body: { period_key: periodKey, notes: $("notes").value.trim(), rows } });
    if (error) {
      let msg = "Couldn't submit. Check your connection and try again.";
      try { msg = (await error.context.json()).error || msg; } catch {}
      toast(msg); btn.disabled = false; btn.textContent = existing ? "Submit again" : "Submit for payroll"; return;
    }
    toast(data.emailed ? `Submitted · ${money(data.total)} · emailed to admins` : `Submitted · ${money(data.total)}`);
    await renderLockedSheet(periodKey);
    if (!data.emailed && data.emailError) $("status").insertAdjacentHTML("beforeend", `<div class="notice" style="margin-top:8px">Saved for admins, but the email didn't go out: ${esc(data.emailError)}</div>`);
  };
}

function renderStatus() {
  const s = sheet.existing, el = $("status");
  if (!s) { el.innerHTML = ""; return; }
  const paid = s.status === "paid";
  el.innerHTML = `<div class="${paid ? "ok" : "notice"}">${paid ? "Paid" : "Submitted"} ${new Date(paid ? s.paid_at || s.submitted_at : s.submitted_at).toLocaleDateString("en-US")} · ${money(s.total)}
    ${paid ? "" : " · You can change it and submit again before payday."}</div>
    <div class="acts" style="margin-top:8px"><button class="btn small" id="myPdf">Download my PDF</button></div>`;
  $("myPdf").onclick = () => downloadPdf(s.id, $("myPdf"));
}

function totals() {
  let days = 0, hours = 0, amt = 0;
  for (const k in sheet.entries) { const e = sheet.entries[k]; if (!e.on || !(e.hours > 0)) continue; days++; hours += e.hours; amt += e.hours * e.rate; }
  return { days, hours: Math.round(hours * 100) / 100, amt };
}

function drawRows() {
  const tb = $("dayRows"), keys = Object.keys(sheet.entries).sort();
  const locked = sheet.existing?.status === "paid";
  tb.innerHTML = keys.length ? "" : `<tr><td colspan="5" class="note">None of your set workdays fall in this period. Add dates below.</td></tr>`;
  for (const k of keys) {
    const e = sheet.entries[k], d = parseIso(k), tr = document.createElement("tr");
    if (!e.on) tr.className = "off";
    tr.innerHTML = `<td><input type="checkbox" id="on_${k}" ${e.on ? "checked" : ""} ${locked ? "disabled" : ""} aria-label="Worked ${fmt(d)}"></td>
      <td class="dt"><b>${WD[d.getDay()]} ${fmtShort(d)}</b><span>${e.extra ? '<span class="extra-tag">EXTRA</span>' : "Scheduled"}</span></td>
      <td><input type="number" id="hrs_${k}" min="0" max="12" step="0.25" value="${e.hours}" ${locked ? "disabled" : ""} aria-label="Hours on ${fmt(d)}"></td>
      <td><select id="rate_${k}" ${locked ? "disabled" : ""} aria-label="Rate on ${fmt(d)}">${RATES.map((r) => `<option value="${r}" ${Number(e.rate) === r ? "selected" : ""}>$${r}</option>`).join("")}</select></td>
      <td class="amt">${e.on ? money(e.hours * e.rate) : "—"}${e.extra && !locked ? ` <button class="x" data-del="${k}" aria-label="Remove ${fmt(d)}">×</button>` : ""}</td>`;
    tb.appendChild(tr);
  }
  const t = totals();
  $("totalAmt").textContent = money(t.amt);
  $("totalMeta").textContent = `${t.days} day${t.days === 1 ? "" : "s"} · ${t.hours} hrs`;
  const btn = $("submitBtn");
  btn.disabled = locked || t.days === 0;
  btn.textContent = locked ? "Paid — locked" : sheet.existing ? "Resubmit for payroll" : "Submit for payroll";
  for (const el of document.querySelectorAll("#addExtra,#extraDate,#bulkRate,#notes")) el.disabled = locked;
}

async function submit() {
  const btn = $("submitBtn"); btn.disabled = true; btn.textContent = "Submitting…";
  const rows = Object.keys(sheet.entries).sort().filter((k) => sheet.entries[k].on && sheet.entries[k].hours > 0)
    .map((k) => ({ date: k, hours: sheet.entries[k].hours, rate: sheet.entries[k].rate }));
  const { data, error } = await sb.functions.invoke("submit-timesheet", { body: { period_key: sheet.periodKey, rows, notes: sheet.notes } });
  if (error) {
    let msg = "Couldn't submit. Check your connection and try again.";
    try { msg = (await error.context.json()).error || msg; } catch {}
    toast(msg); drawRows(); return;
  }
  store(draftKey(sheet.periodKey), null);
  toast(data.emailed ? `Submitted · ${money(data.total)} · emailed to admins` : `Submitted · ${money(data.total)}`);
  await renderSheet(sheet.periodKey);
  if (!data.emailed && data.emailError) {
    $("status").insertAdjacentHTML("beforeend", `<div class="notice" style="margin-top:8px">Saved for admins, but the email didn't go out: ${esc(data.emailError)}</div>`);
  }
}

async function downloadPdf(id, btn) {
  if (btn) { btn.disabled = true; btn.dataset.label = btn.textContent; btn.textContent = "Preparing…"; }
  try {
    const { data: { session: s } } = await sb.auth.getSession();
    const res = await fetch(`${SUPABASE_URL}/functions/v1/timesheet-pdf?id=${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${s.access_token}`, apikey: SUPABASE_ANON_KEY },
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Error ${res.status}`);
    const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "")?.[1] || "timesheet.pdf";
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (e) { toast("Couldn't get the PDF: " + e.message); }
  finally { if (btn) { btn.disabled = false; btn.textContent = btn.dataset.label; } }
}

/* ── Admin: submissions ── */
async function renderSubs(periodKey = currentPeriod().key) {
  $("view").innerHTML = `<div class="stack"><div class="panel">
    <div class="row" style="align-items:end">
      <label class="f">Pay period ${periodSelectHtml("subsPeriod", periodKey)}</label>
      <div class="total" style="flex:0 0 auto;text-align:right"><small>Period total</small><span class="big" id="subsTotal">—</span></div>
    </div>
    <p class="note" id="subsMeta"></p>
    <div class="list" id="subsList"><div class="note">Loading…</div></div>
  </div></div>`;
  $("subsPeriod").onchange = (e) => renderSubs(e.target.value);
  const p = periodByKey(periodKey);
  const [{ data: subs, error }, { data: emps }, { data: att }, { data: firstAtt }, { data: openP }] = await Promise.all([
    sb.from("submissions").select("*, employees(full_name, email)").eq("period_key", periodKey),
    sb.from("employees").select("id, full_name, active").eq("active", true).neq("role", "admin").order("full_name"),
    sb.from("session_attendance").select("employee_id, work_date, hours, training_sessions(name)").gte("work_date", iso(p.start)).lte("work_date", iso(p.end)),
    sb.from("session_attendance").select("work_date").order("work_date").limit(1),
    sb.from("payroll_open_periods").select("period_key").eq("period_key", periodKey).maybeSingle(),
  ]);
  if (error) { $("subsList").innerHTML = `<div class="notice">${esc(error.message)}</div>`; return; }
  const trackedFrom = firstAtt?.[0]?.work_date || null; // dates before attendance tracking began aren't checked
  const attBy = {};
  for (const a of att || []) (((attBy[a.employee_id] ||= {})[a.work_date]) ||= []).push({ hours: a.hours, session: a.training_sessions?.name || "Session" });
  const attDays = new Set((att || []).map((a) => a.work_date)); // days attendance was taken this period
  subs.sort((a, b) => a.employees.full_name.localeCompare(b.employees.full_name));
  const total = subs.reduce((a, s) => a + Number(s.total), 0);
  const paid = subs.filter((s) => s.status === "paid").length;
  $("subsTotal").textContent = money(total);
  $("subsMeta").textContent = `${subs.length} submitted · ${paid} paid · payday ${fmt(p.pay)}`;
  const list = $("subsList"); list.innerHTML = "";
  for (const s of subs) {
    const el = document.createElement("div"); el.className = "item";
    el.innerHTML = `<div class="who"><b>${esc(s.employees.full_name)}</b><span>${s.days} days · ${Number(s.hours)} hrs · submitted ${new Date(s.submitted_at).toLocaleDateString("en-US")}${s.emailed_at ? "" : " · not emailed"}${s.notes ? " · has notes" : ""}</span></div>
      <span class="pill ${s.status === "paid" ? "" : "warn"}">${s.status === "paid" ? "Paid" : "Awaiting payment"}</span>
      <span class="money">${money(s.total)}</span>
      <div class="acts"><button class="btn small" data-pdf>PDF</button><button class="btn small" data-paid>${s.status === "paid" ? "Reopen" : "Mark paid"}</button></div>
      ${attendanceCheckHtml(s, attBy[s.employee_id] || {}, trackedFrom, p, openP ? attDays : null)}`;
    const tog = el.querySelector("[data-issues]");
    if (tog) tog.onclick = () => { const box = el.querySelector(".issues"); box.hidden = !box.hidden; tog.textContent = box.hidden ? "Show details" : "Hide details"; };
    el.querySelector("[data-pdf]").onclick = (e) => downloadPdf(s.id, e.target);
    el.querySelector("[data-paid]").onclick = async (e) => {
      e.target.disabled = true;
      const toPaid = s.status !== "paid";
      const { error } = await sb.from("submissions").update({ status: toPaid ? "paid" : "submitted", paid_at: toPaid ? new Date().toISOString() : null }).eq("id", s.id);
      if (error) { toast(error.message); e.target.disabled = false; return; }
      renderSubs(periodKey);
    };
    list.appendChild(el);
  }
  const done = new Set(subs.map((s) => s.employee_id));
  for (const e of emps || []) {
    if (done.has(e.id)) continue;
    const el = document.createElement("div"); el.className = "item";
    el.innerHTML = `<div class="who"><b>${esc(e.full_name)}</b><span>No timesheet yet</span></div><span class="pill warn">Missing</span>`;
    list.appendChild(el);
  }
  if (!list.children.length) list.innerHTML = `<div class="note">No coaches on the roster yet. Add them in Employees.</div>`;
}

/* ── Compare a submission with recorded session attendance ── */
// recs: { 'YYYY-MM-DD': [{hours, session}] } for one coach
// attDays (opened periods only): coaches entered their own sessions, so only days attendance was taken are checked
function attendanceCheckHtml(s, recs, trackedFrom, p, attDays = null) {
  if (!trackedFrom) return `<div class="attcheck"><span class="pill muted">Attendance not tracked yet</span></div>`;
  const issues = [];
  const claimed = new Set();
  const dayLabel = (k) => { const d = parseIso(k); return `${WD[d.getDay()]} ${fmtShort(d)}`; };
  const sum = (list) => Math.round(list.reduce((a, r) => a + Number(r.hours), 0) * 100) / 100;
  const names = (list) => list.map((r) => r.session).join(", ");
  for (const r of s.rows) {
    claimed.add(r.date);
    if (r.date < trackedFrom) continue;
    if (attDays && !attDays.has(r.date)) continue;
    const list = recs[r.date] || [];
    if (!list.length) issues.push(`${dayLabel(r.date)}: claimed ${r.hours} hrs, not marked on any session`);
    else if (Number(r.hours) > sum(list)) issues.push(`${dayLabel(r.date)}: claimed ${r.hours} hrs, sessions add up to ${sum(list)} hrs (${names(list)})`);
  }
  for (const k of Object.keys(recs).sort()) {
    if (!claimed.has(k)) issues.push(`${dayLabel(k)}: ran ${names(recs[k])} (${sum(recs[k])} hrs) but not on timesheet`);
  }
  const partial = attDays ? ` · coach-entered; checked on ${attDays.size} attendance day${attDays.size === 1 ? "" : "s"}` : trackedFrom > iso(p.start) ? ` · checked from ${fmtShort(parseIso(trackedFrom))}` : "";
  if (!issues.length) return `<div class="attcheck"><span class="pill">✓ Matches attendance${partial}</span></div>`;
  return `<div class="attcheck"><span class="pill bad">${issues.length} attendance mismatch${issues.length === 1 ? "" : "es"}${partial}</span>
    <button class="btn link small" data-issues>Show details</button>
    <ul class="issues" hidden>${issues.map((i) => `<li>${esc(i)}</li>`).join("")}</ul></div>`;
}

/* ── Coach attendance per session (admins + people with attendance access) ── */
let attDate = null;
async function renderAttendance(dateStr = attDate || iso(new Date())) {
  attDate = dateStr;
  const d = parseIso(dateStr), dow = d.getDay();
  const weekAgo = (() => { const x = parseIso(dateStr); x.setDate(x.getDate() - 7); return iso(x); })();
  $("view").innerHTML = `<div class="stack">
    <div class="panel">
      <div class="head" style="margin:0"><h2>Coach attendance</h2>
        <div class="acts"><button class="btn small" id="attPrev" aria-label="Previous day">‹</button>
          <input type="date" id="attDate" value="${dateStr}" style="width:auto">
          <button class="btn small" id="attNext" aria-label="Next day">›</button>
          <button class="btn small" id="attToday">Today</button></div></div>
      <p class="note">Tap the coaches who ran each session on ${WD[dow]} ${fmt(d)}. Each tap saves. Admins check timesheets against this before running payroll.</p>
      <div id="attSummary" class="attsum"></div>
      <div class="acts"><button class="btn small" id="attCopy">Copy coaches from last ${WD[dow]}</button></div>
    </div>
    <div id="attSessions" class="stack"><div class="note">Loading…</div></div>
  </div>`;
  const shift = (n) => { const x = parseIso(attDate); x.setDate(x.getDate() + n); renderAttendance(iso(x)); };
  $("attPrev").onclick = () => shift(-1);
  $("attNext").onclick = () => shift(1);
  $("attToday").onclick = () => renderAttendance(iso(new Date()));
  $("attDate").onchange = (e) => e.target.value && renderAttendance(e.target.value);

  const [{ data: roster, error: e1 }, { data: sessions, error: e2 }, { data: recs, error: e3 }] = await Promise.all([
    sb.rpc("attendance_roster"),
    sb.from("training_sessions").select("*").eq("active", true).order("sort").order("name"),
    sb.from("session_attendance").select("*").eq("work_date", dateStr),
  ]);
  if (attDate !== dateStr) return; // moved to another day while loading
  const err = e1 || e2 || e3;
  if (err) { $("attSessions").innerHTML = `<div class="notice">${esc(err.message)}</div>`; return; }
  const coaches = roster || [];
  const names = Object.fromEntries(coaches.map((c) => [c.id, c.full_name]));
  const today = (sessions || []).filter((s) => (s.weekdays || []).includes(dow));
  const otherSessions = (sessions || []).filter((s) => !(s.weekdays || []).includes(dow));
  const marks = {}; // session_id -> { employee_id -> row }
  for (const r of recs || []) (marks[r.session_id] ||= {})[r.employee_id] = r;
  // a session from another day shows up here too if someone was marked on it
  const shown = [...today, ...otherSessions.filter((s) => marks[s.id])];
  const hidden = otherSessions.filter((s) => !marks[s.id]);
  // coaches whose timesheet comes from attendance; those scheduled on this weekday first
  const sortedCoaches = [...coaches].sort((a, b) => a.full_name.localeCompare(b.full_name));

  const cardHtml = (s) => {
    const m = marks[s.id] || {};
    const on = Object.keys(m).length;
    const last = Object.values(m).sort((a, b) => b.recorded_at.localeCompare(a.recorded_at))[0];
    return `<div class="panel session" data-sess="${s.id}">
      <div class="head" style="margin:0"><h3>${esc(s.name)}</h3><span class="pill ${on ? "" : "muted"}">${on} coach${on === 1 ? "" : "es"} · ${Number(s.hours)} hrs</span></div>
      <div class="chips">${sortedCoaches.map((c) => `<button type="button" class="chip" data-emp="${c.id}" aria-pressed="${!!m[c.id]}">${esc(c.full_name)}</button>`).join("")}</div>
      <p class="note">${last ? `Last change by ${esc(names[last.recorded_by] || "admin")} at ${new Date(last.recorded_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : "No coaches marked yet"}</p>
    </div>`;
  };
  const draw = () => {
    const box = $("attSessions");
    if (!(sessions || []).length) { box.innerHTML = `<div class="panel"><p class="note">No sessions set up yet. An admin adds them in Settings → Sessions.</p></div>`; return; }
    box.innerHTML = (shown.length ? shown.map(cardHtml).join("") : `<div class="panel"><p class="note">No sessions normally run on ${WD[dow]}s.</p></div>`)
      + (hidden.length ? `<div class="panel"><label class="f">Add a session that ran today (extra or makeup)
          <select id="attAddSess"><option value="">Choose a session…</option>${hidden.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("")}</select></label></div>` : "");
    // summary: hours per coach today
    const per = {};
    for (const sid in marks) for (const eid in marks[sid]) (per[eid] ||= { hrs: 0, n: [] }), per[eid].hrs += Number(marks[sid][eid].hours), per[eid].n.push((sessions || []).find((s) => s.id === sid)?.name || "Session");
    const ids = Object.keys(per).sort((a, b) => (names[a] || "").localeCompare(names[b] || ""));
    $("attSummary").innerHTML = ids.length
      ? `<b>${ids.length}</b> coach${ids.length === 1 ? "" : "es"} worked today: ` + ids.map((id) => `${esc(names[id] || "Coach")} <b>${Math.round(per[id].hrs * 100) / 100} hrs</b>`).join(" · ")
      : `<span class="warn-text">No coaches marked for ${WD[dow]} ${fmtShort(d)} yet</span>`;
    const add = $("attAddSess");
    if (add) add.onchange = () => { const s = hidden.find((x) => x.id === add.value); if (!s) return; hidden.splice(hidden.indexOf(s), 1); shown.push(s); draw(); };
  };
  draw();

  $("attSessions").onclick = async (e) => {
    const b = e.target.closest("[data-emp]"); if (!b) return;
    const sid = b.closest("[data-sess]").dataset.sess, eid = b.dataset.emp;
    const s = (sessions || []).find((x) => x.id === sid);
    b.disabled = true;
    if (marks[sid]?.[eid]) {
      const { error } = await sb.from("session_attendance").delete().eq("session_id", sid).eq("employee_id", eid).eq("work_date", dateStr);
      if (error) { b.disabled = false; return toast(error.message); }
      delete marks[sid][eid];
    } else {
      const { data, error } = await sb.from("session_attendance").insert({ session_id: sid, employee_id: eid, work_date: dateStr, hours: Number(s.hours) }).select().single();
      if (error) { b.disabled = false; return toast(error.message); }
      (marks[sid] ||= {})[eid] = data;
    }
    draw();
  };
  $("attCopy").onclick = async () => {
    const { data: prev, error } = await sb.from("session_attendance").select("session_id, employee_id").eq("work_date", weekAgo);
    if (error) return toast(error.message);
    const active = new Set((sessions || []).map((s) => s.id));
    const rows = (prev || []).filter((r) => active.has(r.session_id) && !marks[r.session_id]?.[r.employee_id])
      .map((r) => ({ session_id: r.session_id, employee_id: r.employee_id, work_date: dateStr, hours: Number((sessions || []).find((s) => s.id === r.session_id).hours) }));
    if (!(prev || []).length) return toast(`Nothing was marked on ${fmtShort(parseIso(weekAgo))}`);
    if (!rows.length) return toast("Already matches last week");
    const { error: e2 } = await sb.from("session_attendance").insert(rows);
    if (e2) return toast(e2.message);
    toast(`Copied ${rows.length} from ${fmtShort(parseIso(weekAgo))}. Untick anyone who wasn't there.`);
    renderAttendance(dateStr);
  };
}

/* ── Admin: employees ── */
let formDays = [];
async function renderRoster() {
  $("view").innerHTML = `<div class="stack">
    <div class="panel">
      <h2 id="empFormTitle">Add employee</h2>
      <input type="hidden" id="empId">
      <div class="row">
        <label class="f">Full name<input id="empName" placeholder="Jordan Alvarez"></label>
        <label class="f">Email (they sign in with this)<input id="empEmail" type="email" placeholder="jordan@example.com"></label>
      </div>
      <div class="row">
        <label class="f">Default rate (per hour)<select id="empRate">${RATES.map((r) => `<option value="${r}" ${r === 45 ? "selected" : ""}>$${r}</option>`).join("")}</select></label>
        <label class="f">Default hours per day<input id="empHours" type="number" step="0.25" min="0.25" max="12" value="1.5"></label>
        <label class="f">Access<select id="empRole"><option value="coach">Coach</option><option value="admin">Admin</option></select></label>
      </div>
      <label class="check"><input type="checkbox" id="empTracked" checked> Timesheet comes from attendance <span class="note">(dates and sessions are locked; they review and submit)</span></label>
      <label class="check"><input type="checkbox" id="empAttend"> Can record coach attendance <span class="note">(admins always can)</span></label>
      <div class="f">Set workdays<div class="chips" id="empDays"></div></div>
      <div class="acts"><button class="btn primary" id="saveEmp">Save employee</button><button class="btn" id="cancelEmp" hidden>Cancel</button></div>
    </div>
    <div class="panel"><h2>Roster</h2><div class="list" id="rosterList"><div class="note">Loading…</div></div></div>
  </div>`;
  const chips = () => ($("empDays").innerHTML = WD.map((n, i) => `<button type="button" class="chip" aria-pressed="${formDays.includes(i)}" data-d="${i}">${n}</button>`).join(""));
  const reset = () => { $("empId").value = ""; $("empName").value = ""; $("empEmail").value = ""; $("empRate").value = "45"; $("empHours").value = "1.5"; $("empRole").value = "coach"; $("empAttend").checked = false; $("empTracked").checked = true; formDays = []; chips(); $("empFormTitle").textContent = "Add employee"; $("cancelEmp").hidden = true; };
  reset();
  $("empDays").onclick = (e) => { const d = e.target.dataset?.d; if (d === undefined) return; const n = Number(d); formDays = formDays.includes(n) ? formDays.filter((x) => x !== n) : [...formDays, n]; chips(); };
  $("cancelEmp").onclick = reset;
  $("saveEmp").onclick = async () => {
    const row = {
      full_name: $("empName").value.trim(), email: $("empEmail").value.trim().toLowerCase(),
      default_rate: Number($("empRate").value), default_hours: parseFloat($("empHours").value) || 1,
      role: $("empRole").value, attendance_access: $("empAttend").checked, attendance_tracked: $("empTracked").checked, workdays: formDays.slice().sort(), active: true,
    };
    if (!row.full_name || !row.email.includes("@")) return toast("Enter a name and email");
    const id = $("empId").value;
    if (id === me.id && row.role !== "admin") return toast("You can't remove your own admin access");
    const { error } = id ? await sb.from("employees").update(row).eq("id", id) : await sb.from("employees").insert(row);
    if (error) return toast(error.code === "23505" ? "That email is already on the roster" : error.message);
    toast(`Saved ${row.full_name}`);
    if (id === me.id) me = { ...me, ...row };
    reset(); loadList();
  };
  async function loadList() {
    const { data, error } = await sb.from("employees").select("*").order("active", { ascending: false }).order("full_name");
    const list = $("rosterList");
    if (error) { list.innerHTML = `<div class="notice">${esc(error.message)}</div>`; return; }
    list.innerHTML = data.length ? "" : `<div class="note">No employees yet. Add your first coach above.</div>`;
    for (const e of data) {
      const el = document.createElement("div"); el.className = "item";
      el.innerHTML = `<div class="who"><b>${esc(e.full_name)}${e.role === "admin" ? ' <span class="pill">Admin</span>' : ""}${e.attendance_access ? ' <span class="pill">Takes attendance</span>' : ""}${e.attendance_tracked ? ' <span class="pill muted">From attendance</span>' : ""}${e.active ? "" : ' <span class="pill warn">Inactive</span>'}</b>
        <span>${esc(e.email)} · ${(e.workdays || []).map((d) => WD[d]).join(", ") || "no set days"} · ${money(e.default_rate)}/hr · ${Number(e.default_hours)} hrs/day</span></div>
        <div class="acts"><button class="btn small" data-edit>Edit</button>${e.id === me.id ? "" : `<button class="btn small" data-act>${e.active ? "Deactivate" : "Reactivate"}</button>`}</div>`;
      el.querySelector("[data-edit]").onclick = () => {
        $("empId").value = e.id; $("empName").value = e.full_name; $("empEmail").value = e.email; $("empRate").value = String(e.default_rate);
        $("empHours").value = Number(e.default_hours); $("empRole").value = e.role; $("empAttend").checked = !!e.attendance_access; $("empTracked").checked = !!e.attendance_tracked; formDays = [...(e.workdays || [])]; chips();
        $("empFormTitle").textContent = `Edit ${e.full_name}`; $("cancelEmp").hidden = false; window.scrollTo({ top: 0, behavior: "smooth" });
      };
      const act = el.querySelector("[data-act]");
      if (act) act.onclick = async () => {
        const { error } = await sb.from("employees").update({ active: !e.active }).eq("id", e.id);
        if (error) return toast(error.message);
        loadList();
      };
      list.appendChild(el);
    }
  }
  loadList();
}

/* ── Admin: settings ── */
async function renderSettings() {
  $("view").innerHTML = `<div class="stack"><div class="panel">
    <h2>Payroll email</h2>
    <p class="note">Every submitted timesheet PDF is emailed here automatically. The coach gets a copy.</p>
    <label class="f">Admin email addresses (comma-separated)<input id="adminEmails" placeholder="payroll@futurelitez.com, owner@futurelitez.com"></label>
    <div class="acts"><button class="btn primary" id="saveSettings">Save</button></div>
  </div>
  <div class="panel">
    <h2>Coach self-entry</h2>
    <p class="note">Normally coaches' timesheets come only from Attendance. Open a pay period to let them tap the days and sessions they coached themselves (for a month where attendance wasn't taken every day). Days recorded in Attendance stay locked in, and Submissions still checks those days.</p>
    <div id="openList" class="list"></div>
  </div>
  <div class="panel">
    <h2 id="sessFormTitle">Sessions</h2>
    <p class="note">The sessions coaches are marked on in Attendance. Length sets how many hours each session counts for when timesheets are checked.</p>
    <input type="hidden" id="sessId">
    <div class="row">
      <label class="f">Session name<input id="sessName" maxlength="60" placeholder="Elitez Advanced"></label>
      <label class="f">Length (hours)<input id="sessHours" type="number" step="0.25" min="0.25" max="12" value="1"></label>
    </div>
    <div class="f">Runs on<div class="chips" id="sessDays"></div></div>
    <div class="acts"><button class="btn primary" id="saveSess">Add session</button><button class="btn" id="cancelSess" hidden>Cancel</button></div>
    <div class="list" id="sessList"><div class="note">Loading…</div></div>
  </div></div>`;
  let sDays = [];
  const sChips = () => ($("sessDays").innerHTML = WD.map((n, i) => `<button type="button" class="chip" aria-pressed="${sDays.includes(i)}" data-d="${i}">${n}</button>`).join(""));
  const sReset = () => { $("sessId").value = ""; $("sessName").value = ""; $("sessHours").value = "1"; sDays = []; sChips(); $("saveSess").textContent = "Add session"; $("cancelSess").hidden = true; };
  sReset();
  $("sessDays").onclick = (e) => { const d = e.target.dataset?.d; if (d === undefined) return; const n = Number(d); sDays = sDays.includes(n) ? sDays.filter((x) => x !== n) : [...sDays, n]; sChips(); };
  $("cancelSess").onclick = sReset;
  $("saveSess").onclick = async () => {
    const row = { name: $("sessName").value.trim(), hours: parseFloat($("sessHours").value), weekdays: sDays.slice().sort() };
    if (!row.name) return toast("Enter a session name");
    if (!(row.hours > 0 && row.hours <= 12)) return toast("Length must be between 0.25 and 12 hours");
    const id = $("sessId").value;
    const { error } = id ? await sb.from("training_sessions").update(row).eq("id", id) : await sb.from("training_sessions").insert(row);
    if (error) return toast(error.message);
    toast(`Saved ${row.name}`); sReset(); loadSess();
  };
  async function loadSess() {
    const { data, error } = await sb.from("training_sessions").select("*").order("active", { ascending: false }).order("sort").order("name");
    const list = $("sessList");
    if (error) { list.innerHTML = `<div class="notice">${esc(error.message)}</div>`; return; }
    list.innerHTML = data.length ? "" : `<div class="note">No sessions yet.</div>`;
    for (const x of data) {
      const el = document.createElement("div"); el.className = "item";
      el.innerHTML = `<div class="who"><b>${esc(x.name)}${x.active ? "" : ' <span class="pill warn">Hidden</span>'}</b><span>${(x.weekdays || []).map((d) => WD[d]).join(", ") || "no set days"} · ${Number(x.hours)} hrs</span></div>
        <div class="acts"><button class="btn small" data-edit>Edit</button><button class="btn small" data-act>${x.active ? "Hide" : "Show"}</button></div>`;
      el.querySelector("[data-edit]").onclick = () => { $("sessId").value = x.id; $("sessName").value = x.name; $("sessHours").value = Number(x.hours); sDays = [...(x.weekdays || [])]; sChips(); $("saveSess").textContent = "Save session"; $("cancelSess").hidden = false; $("sessName").focus(); };
      el.querySelector("[data-act]").onclick = async () => { const { error } = await sb.from("training_sessions").update({ active: !x.active }).eq("id", x.id); if (error) return toast(error.message); loadSess(); };
      list.appendChild(el);
    }
  }
  loadSess();
  async function loadOpen() {
    const cur = currentPeriod().key;
    const shift = (k, n) => { const [y, m] = k.split("-").map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
    const keys = [shift(cur, -1), cur, shift(cur, 1)];
    const { data, error } = await sb.from("payroll_open_periods").select("period_key").in("period_key", keys);
    const box = $("openList");
    if (error) { box.innerHTML = `<div class="notice">${esc(error.message)}</div>`; return; }
    const open = new Set((data || []).map((r) => r.period_key));
    box.innerHTML = "";
    for (const k of keys) {
      const pp = periodByKey(k), isOpen = open.has(k);
      const el = document.createElement("div"); el.className = "item";
      el.innerHTML = `<div class="who"><b>${fmtShort(pp.start)} – ${fmtShort(pp.end)}</b><span>Paid ${fmt(pp.pay)}${k === cur ? " · current period" : ""}</span></div>
        <span class="pill ${isOpen ? "warn" : "muted"}">${isOpen ? "Coaches fill in" : "From attendance"}</span>
        <div class="acts"><button class="btn small">${isOpen ? "Close" : "Open to coaches"}</button></div>`;
      el.querySelector("button").onclick = async () => {
        const { error } = isOpen ? await sb.from("payroll_open_periods").delete().eq("period_key", k) : await sb.from("payroll_open_periods").insert({ period_key: k });
        if (error) return toast(error.message);
        toast(isOpen ? "Closed: timesheets come from attendance only" : "Opened: coaches can fill in their sessions"); loadOpen();
      };
      box.appendChild(el);
    }
  }
  loadOpen();
  const { data } = await sb.from("settings").select("admin_emails").eq("id", 1).single();
  $("adminEmails").value = (data?.admin_emails || []).join(", ");
  $("saveSettings").onclick = async () => {
    const list = $("adminEmails").value.split(/[,\s;]+/).map((s) => s.trim().toLowerCase()).filter((s) => s.includes("@"));
    const { error } = await sb.from("settings").update({ admin_emails: list }).eq("id", 1);
    if (error) return toast(error.message);
    $("adminEmails").value = list.join(", ");
    toast("Saved");
  };
}

