// POST { period_key: "2026-10", rows: [{date, hours, rate}], notes?: string }
// Coaches whose timesheet comes from attendance (employees.attendance_tracked) send no rows:
// their dates, sessions and hours are built here from session_attendance, at their set rate.
// Verifies the coach, saves the timesheet (database re-checks every row and computes the total),
// builds the PDF and emails it to the admins with a copy to the coach.
import { adminClient, cors, env, json, userFromRequest } from "../_shared/http.ts";
import { buildTimesheetPdf, pdfFileName, type TimesheetRow } from "../_shared/pdf.ts";
import { money, parseIso, periodByKey } from "../_shared/period.ts";

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  try {
    const caller = await userFromRequest(req);
    if (!caller) return json({ error: "Please sign in again." }, 401);

    const admin = adminClient();
    const { data: emp } = await admin.from("employees").select("*").eq("email", caller.email).eq("active", true).maybeSingle();
    if (!emp) return json({ error: "Your email isn't on the FuturElitez payroll roster. Ask an admin to add you." }, 403);

    if (emp.role === "admin") return json({ error: "Admins don't submit timesheets." }, 400);

    const body = await req.json().catch(() => null);
    const periodKey = String(body?.period_key ?? "");
    let period;
    try { period = periodByKey(periodKey); } catch { return json({ error: "Pick a valid pay period." }, 400); }
    let rows: TimesheetRow[];
    if (emp.attendance_tracked) {
      // Locked timesheet: one row per date the coach was marked on a session
      const iso = (d: Date) => d.toISOString().slice(0, 10);
      const { data: att, error: attErr } = await admin
        .from("session_attendance")
        .select("work_date, hours, session_id, training_sessions(name)")
        .eq("employee_id", emp.id)
        .gte("work_date", iso(period.start))
        .lte("work_date", iso(period.end))
        .order("work_date");
      if (attErr) return json({ error: attErr.message }, 500);
      const byDate: Record<string, { hours: number; sessions: string[]; ids: string[] }> = {};
      const { data: open } = await admin.from("payroll_open_periods").select("period_key").eq("period_key", periodKey).maybeSingle();
      if (open) {
        // Opened period: the coach picks days and sessions; anything recorded in Attendance is always included.
        const { data: sess, error: sErr } = await admin.from("training_sessions").select("id, name, hours");
        if (sErr) return json({ error: sErr.message }, 500);
        const sById = new Map((sess ?? []).map((x) => [x.id, x]));
        const picked: Record<string, Set<string>> = {};
        for (const a of att ?? []) (picked[a.work_date] ||= new Set()).add("att:" + a.session_id);
        const startIso = iso(period.start), endIso = iso(period.end);
        for (const r of (Array.isArray(body?.rows) ? body.rows : []).slice(0, 40)) {
          const date = String(r?.date ?? "");
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < startIso || date > endIso) return json({ error: `${date} isn't in this pay period.` }, 400);
          for (const id of Array.isArray(r?.session_ids) ? r.session_ids : []) {
            if (!sById.has(String(id))) return json({ error: "One of the sessions picked no longer exists. Reload and try again." }, 400);
            const set = (picked[date] ||= new Set());
            if (!set.has("att:" + id)) set.add("own:" + id);
          }
        }
        for (const a of att ?? []) {
          const d = (byDate[a.work_date] ||= { hours: 0, sessions: [], ids: [] }); d.ids.push(a.session_id);
          d.hours += Number(a.hours);
          // deno-lint-ignore no-explicit-any
          d.sessions.push((a as any).training_sessions?.name ?? "Session");
        }
        for (const [date, set] of Object.entries(picked)) {
          for (const tag of set) {
            if (!tag.startsWith("own:")) continue;
            const s = sById.get(tag.slice(4))!;
            const d = (byDate[date] ||= { hours: 0, sessions: [], ids: [] });
            d.hours += Number(s.hours); d.sessions.push(s.name); d.ids.push(s.id);
          }
        }
      } else for (const a of att ?? []) {
        const d = (byDate[a.work_date] ||= { hours: 0, sessions: [], ids: [] }); d.ids.push(a.session_id);
        d.hours += Number(a.hours);
        // deno-lint-ignore no-explicit-any
        d.sessions.push((a as any).training_sessions?.name ?? "Session");
      }
      rows = Object.keys(byDate).sort().map((date) => ({
        date, hours: Math.round(byDate[date].hours * 100) / 100, rate: Number(emp.default_rate), sessions: byDate[date].sessions, session_ids: byDate[date].ids,
      }));
      if (rows.length === 0) return json({ error: "No sessions for this pay period yet. Pick the sessions you coached, or check with Ckameron or Demitri." }, 400);
      if (rows.some((r) => r.hours > 12)) return json({ error: "A day adds up to more than 12 hours of sessions. Ask Ckameron or Demitri to check attendance." }, 400);
    } else {
      if (!Array.isArray(body?.rows) || body.rows.length === 0) return json({ error: "Tick at least one date you worked." }, 400);
      // Mark which dates fall outside the coach's set workdays, so admins can spot extras.
      const workdays: number[] = emp.workdays ?? [];
      rows = body.rows.slice(0, 31).map((r: TimesheetRow) => ({
        date: String(r.date),
        hours: Number(r.hours),
        rate: Number(r.rate),
        extra: !workdays.includes(parseIso(String(r.date)).getUTCDay()),
      }));
    }
    const notes = body?.notes ? String(body.notes).slice(0, 1000) : null;

    const { data: existing } = await admin.from("submissions").select("status").eq("employee_id", emp.id).eq("period_key", periodKey).maybeSingle();
    if (existing?.status === "paid") return json({ error: "This pay period is already marked paid. Ask an admin to reopen it." }, 409);

    const { data: saved, error: saveErr } = await admin
      .from("submissions")
      .upsert(
        { employee_id: emp.id, period_key: periodKey, rows, notes, status: "submitted", submitted_at: new Date().toISOString(), emailed_at: null },
        { onConflict: "employee_id,period_key" },
      )
      .select("*")
      .single();
    if (saveErr) return json({ error: saveErr.message }, 400); // validation messages from the database are written for people

    // Email the PDF
    const { data: settings } = await admin.from("settings").select("admin_emails").eq("id", 1).single();
    const to: string[] = (settings?.admin_emails ?? []).filter(Boolean);
    let emailed = false, emailError: string | null = null;

    if (to.length === 0) {
      emailError = "No admin email is set yet. An admin can add one under Settings.";
    } else {
      const pdf = await buildTimesheetPdf({
        employeeName: emp.full_name, employeeEmail: emp.email, periodKey, rows: saved.rows,
        days: saved.days, hours: Number(saved.hours), total: Number(saved.total),
        notes: saved.notes, submittedAt: saved.submitted_at, status: saved.status,
      });
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: env("PAYROLL_FROM_EMAIL"),
          to,
          cc: [emp.email],
          reply_to: emp.email,
          subject: `Payroll timesheet – ${emp.full_name} – ${period.label}`,
          text:
            `${emp.full_name} submitted a timesheet.\n\n` +
            `Pay period: ${period.label}\n` +
            `${saved.days} days · ${saved.hours} hours · Total ${money(Number(saved.total))}\n` +
            (saved.notes ? `\nNotes: ${saved.notes}\n` : "") +
            `\nThe PDF is attached.`,
          attachments: [{ filename: pdfFileName(emp.full_name, periodKey), content: toBase64(pdf) }],
        }),
      });
      if (res.ok) {
        emailed = true;
        await admin.from("submissions").update({ emailed_at: new Date().toISOString() }).eq("id", saved.id);
      } else {
        emailError = `Email failed (${res.status}): ${(await res.text()).slice(0, 200)}`;
        console.error(emailError);
      }
    }

    return json({ ok: true, id: saved.id, total: Number(saved.total), days: saved.days, hours: Number(saved.hours), emailed, emailError });
  } catch (e) {
    console.error(e);
    return json({ error: e instanceof Error ? e.message : "Something went wrong" }, 500);
  }
});
