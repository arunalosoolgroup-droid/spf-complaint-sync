require("dotenv").config();
const express = require("express");
const multer = require("multer");
const cookieParser = require("cookie-parser");
const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");
const { parsePretty, mapSubmissionToComplaint } = require("./mapping");

const app = express();
const upload = multer();
const PORT = process.env.PORT || 3000;
const ADMIN_CODE = process.env.ADMIN_CODE || "OSOOL-ADMIN-2026";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.includes("render.com")
    ? { rejectUnauthorized: false }
    : process.env.PGSSL === "false" ? false : { rejectUnauthorized: false }
});

async function initDb() {
  const schema = fs.readFileSync(path.join(__dirname, "db", "schema.sql"), "utf8");
  await pool.query(schema);
  console.log("[db] schema ready");
}

app.use(cookieParser());
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// ---------- Health ----------
app.get("/health", (req, res) => res.json({ ok: true, time: new Date().toISOString() }));
app.get("/", (req, res) => res.redirect("/admin"));

// ---------- Jotform webhook ----------
// Jotform posts multipart/form-data with fields: submissionID, formID, pretty, rawRequest, etc.
app.post("/webhook/jotform", upload.none(), async (req, res) => {
  try {
    const body = req.body || {};
    const submissionId = body.submissionID || body.submissionId;
    if (!submissionId) {
      console.warn("[webhook] missing submissionID, payload keys:", Object.keys(body));
      return res.status(200).send("ignored: no submissionID");
    }

    // createdAt: Jotform doesn't always send a clean timestamp field; fall back to now.
    const createdAtISO = new Date().toISOString();
    const fields = parsePretty(body.pretty);

    const complaint = mapSubmissionToComplaint({ submissionId, createdAtISO, fields });

    const insertSql = `
      INSERT INTO complaints (
        id, jotform_submission_id, building_id, building_name, unit, category, priority,
        sla_hours, description, raised_by_name, raised_by_phone, raised_by_role, status,
        cost, assigned_to, created_at, updated_at, sla_due_at, comments, source, raw_payload
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21
      )
      ON CONFLICT (jotform_submission_id) DO NOTHING
      RETURNING id;
    `;
    const values = [
      complaint.id, complaint.jotform_submission_id, complaint.building_id, complaint.building_name,
      complaint.unit, complaint.category, complaint.priority, complaint.sla_hours, complaint.description,
      complaint.raised_by_name, complaint.raised_by_phone, complaint.raised_by_role, complaint.status,
      complaint.cost, complaint.assigned_to, complaint.created_at, complaint.updated_at, complaint.sla_due_at,
      JSON.stringify(complaint.comments), complaint.source, JSON.stringify(body)
    ];
    const result = await pool.query(insertSql, values);
    if (result.rowCount === 0) {
      console.log(`[webhook] duplicate submission ${submissionId}, skipped`);
    } else {
      console.log(`[webhook] inserted complaint for submission ${submissionId} (${complaint.building_name}, ${complaint.priority})`);
    }
    res.status(200).send("ok");
  } catch (err) {
    console.error("[webhook] error:", err);
    // Still 200 so Jotform doesn't endlessly retry a payload that will never parse;
    // the raw_payload column + logs keep the data for manual recovery.
    res.status(200).send("error logged");
  }
});

// ---------- Admin auth (simple cookie gate) ----------
function requireAdmin(req, res, next) {
  if (req.cookies && req.cookies.admin_auth === ADMIN_CODE) return next();
  res.redirect("/admin/login");
}

app.get("/admin/login", (req, res) => {
  res.send(renderLoginPage(req.query.error));
});

app.post("/admin/login", (req, res) => {
  const code = (req.body.code || "").trim();
  if (code === ADMIN_CODE) {
    res.cookie("admin_auth", ADMIN_CODE, { httpOnly: true, maxAge: 1000 * 60 * 60 * 12 });
    return res.redirect("/admin");
  }
  res.redirect("/admin/login?error=1");
});

app.get("/admin/logout", (req, res) => {
  res.clearCookie("admin_auth");
  res.redirect("/admin/login");
});

app.get("/admin", requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query(
      "SELECT * FROM complaints ORDER BY created_at DESC LIMIT 500"
    );
    res.send(renderDashboard(rows));
  } catch (err) {
    console.error(err);
    res.status(500).send("Error loading dashboard: " + err.message);
  }
});

app.post("/admin/complaints/:id/status", requireAdmin, async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;
  const allowed = ["Open", "In Progress", "Resolved", "Closed"];
  if (!allowed.includes(status)) return res.status(400).send("bad status");
  await pool.query("UPDATE complaints SET status=$1, updated_at=now() WHERE id=$2", [status, id]);
  res.redirect("/admin");
});

// ---------- Views ----------
function renderLoginPage(error) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>SPF Complaint Register — Admin Login</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#e2e8f0;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}
    form{background:#1e293b;padding:2rem;border-radius:12px;width:320px;box-shadow:0 10px 30px rgba(0,0,0,.4)}
    h1{font-size:1.1rem;margin:0 0 1.2rem}
    input{width:100%;padding:.7rem;border-radius:8px;border:1px solid #334155;background:#0f172a;color:#e2e8f0;box-sizing:border-box;font-size:1rem}
    button{width:100%;margin-top:1rem;padding:.7rem;border:none;border-radius:8px;background:#2563eb;color:white;font-size:1rem;cursor:pointer}
    .err{color:#f87171;font-size:.9rem;margin-top:.6rem}
  </style></head><body>
  <form method="post" action="/admin/login">
    <h1>SPF Complaint Register — Admin</h1>
    <input name="code" type="password" placeholder="Access code" autofocus required>
    <button type="submit">Sign in</button>
    ${error ? '<div class="err">Incorrect access code.</div>' : ""}
  </form>
  </body></html>`;
}

function slaBadge(row) {
  const now = new Date();
  const due = new Date(row.sla_due_at);
  const closed = row.status === "Resolved" || row.status === "Closed";
  if (closed) return `<span style="color:#64748b">—</span>`;
  if (due < now) return `<span style="color:#f87171;font-weight:600">OVERDUE</span>`;
  const hoursLeft = Math.round((due - now) / 36e5);
  const color = hoursLeft <= 6 ? "#f59e0b" : "#34d399";
  return `<span style="color:${color}">${hoursLeft}h left</span>`;
}

function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function renderDashboard(rows) {
  const counts = rows.reduce((acc, r) => {
    acc.total++;
    acc[r.status] = (acc[r.status] || 0) + 1;
    if (new Date(r.sla_due_at) < new Date() && r.status !== "Resolved" && r.status !== "Closed") acc.overdue++;
    return acc;
  }, { total: 0, overdue: 0 });

  const rowsHtml = rows.map((r) => `
    <tr>
      <td>${escapeHtml(r.building_name)}<div class="muted">Unit ${escapeHtml(r.unit)}</div></td>
      <td>${escapeHtml(r.category)}</td>
      <td><span class="pill pill-${escapeHtml(r.priority)}">${escapeHtml(r.priority)}</span></td>
      <td class="desc">${escapeHtml((r.description || "").slice(0, 140))}${(r.description || "").length > 140 ? "…" : ""}</td>
      <td>${escapeHtml(r.raised_by_name)}${r.raised_by_phone ? `<div class="muted">${escapeHtml(r.raised_by_phone)}</div>` : ""}</td>
      <td>${new Date(r.created_at).toLocaleString()}</td>
      <td>${slaBadge(r)}</td>
      <td>
        <form method="post" action="/admin/complaints/${encodeURIComponent(r.id)}/status" style="display:flex;gap:.4rem">
          <select name="status" onchange="this.form.submit()">
            ${["Open", "In Progress", "Resolved", "Closed"].map((s) => `<option value="${s}" ${s === r.status ? "selected" : ""}>${s}</option>`).join("")}
          </select>
        </form>
      </td>
    </tr>`).join("");

  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>SPF Complaint Register — Admin</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:1.5rem}
    h1{font-size:1.3rem;margin:0 0 .3rem}
    .sub{color:#94a3b8;margin-bottom:1.2rem;font-size:.9rem}
    .cards{display:flex;gap:.8rem;flex-wrap:wrap;margin-bottom:1.5rem}
    .card{background:#1e293b;border-radius:10px;padding:.8rem 1.2rem;min-width:110px}
    .card .n{font-size:1.6rem;font-weight:700}
    .card .l{font-size:.78rem;color:#94a3b8;text-transform:uppercase;letter-spacing:.04em}
    table{width:100%;border-collapse:collapse;background:#1e293b;border-radius:10px;overflow:hidden;font-size:.88rem}
    th{text-align:left;background:#111827;color:#94a3b8;padding:.6rem .7rem;font-size:.75rem;text-transform:uppercase}
    td{padding:.6rem .7rem;border-top:1px solid #334155;vertical-align:top}
    .muted{color:#64748b;font-size:.78rem}
    .desc{max-width:260px}
    select{background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:6px;padding:.3rem}
    .pill{padding:.15rem .5rem;border-radius:99px;font-size:.78rem;font-weight:600}
    .pill-Urgent{background:#7f1d1d;color:#fca5a5}
    .pill-High{background:#78350f;color:#fcd34d}
    .pill-Medium{background:#1e3a8a;color:#93c5fd}
    .pill-Low{background:#064e3b;color:#6ee7b7}
    a.logout{color:#94a3b8;font-size:.85rem;float:right;text-decoration:none}
  </style></head><body>
  <a class="logout" href="/admin/logout">Sign out</a>
  <h1>SPF Complaint Register</h1>
  <div class="sub">Live sync from Jotform — new submissions appear here within seconds of being filed.</div>
  <div class="cards">
    <div class="card"><div class="n">${counts.total}</div><div class="l">Total</div></div>
    <div class="card"><div class="n">${counts.Open || 0}</div><div class="l">Open</div></div>
    <div class="card"><div class="n">${counts["In Progress"] || 0}</div><div class="l">In Progress</div></div>
    <div class="card"><div class="n" style="color:${counts.overdue ? "#f87171" : "#e2e8f0"}">${counts.overdue}</div><div class="l">Overdue</div></div>
  </div>
  <table>
    <thead><tr><th>Building</th><th>Category</th><th>Priority</th><th>Description</th><th>Reported by</th><th>Received</th><th>SLA</th><th>Status</th></tr></thead>
    <tbody>${rowsHtml || '<tr><td colspan="8" style="text-align:center;color:#64748b;padding:2rem">No complaints yet — they will appear here automatically as tenants submit the form.</td></tr>'}</tbody>
  </table>
  </body></html>`;
}

initDb()
  .then(() => {
    app.listen(PORT, () => console.log(`[server] listening on ${PORT}`));
  })
  .catch((err) => {
    console.error("[db] failed to initialize schema:", err);
    process.exit(1);
  });
