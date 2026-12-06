// Field mapping rules shared by the webhook handler.
// Kept identical in spirit to the rules used in the Claude Artifact's
// manual sync, so records look the same regardless of which path wrote them.

const BUILDING_MAP = [
  { match: ["azaiba 18"], id: "azaiba-18", name: "Azaiba 18" },
  { match: ["ruwi 1809"], id: "ruwi-1809", name: "Ruwi 1809" },
  { match: ["ruwi 745"], id: "ruwi-745", name: "Ruwi 745" },
  { match: ["ruwi mic", "mic building"], id: "ruwi-mic", name: "Ruwi MIC Building" },
  { match: ["ruwi 1541"], id: "ruwi-1541", name: "Ruwi 1541" },
  { match: ["ruwi 1287"], id: "ruwi-1287", name: "Ruwi 1287" },
  { match: ["shatti", "al shatti", "qurm"], id: "shatti-qurm", name: "Al Shatti Qurm Building" },
  { match: ["ghala"], id: "ghala-warehouse", name: "Ghala Warehouse" }
];

const CATEGORIES = [
  "Electrical", "Plumbing", "AC / HVAC", "Elevator", "Structural / Civil",
  "Fire & Safety", "Security / Access Control", "Cleaning / Housekeeping",
  "Pest Control", "Other"
];

const SLA_HOURS = { Urgent: 24, High: 48, Medium: 120, Low: 240 };

// Ordered labels exactly as Jotform appends them to the "pretty" webhook field.
// If the form's field order/labels ever change in the Jotform builder, update this list.
const PRETTY_LABELS = [
  "Full Name",
  "Phone Number",
  "Building",
  "Unit / Flat Number",
  "Category",
  "How urgent is this?",
  "Describe the issue",
  "Photo"
];

function parsePretty(pretty) {
  const out = {};
  if (!pretty || typeof pretty !== "string") return out;
  // Find each label's position, slice up to the next label.
  const positions = [];
  for (const label of PRETTY_LABELS) {
    const needle = label + ":";
    const idx = pretty.indexOf(needle);
    if (idx !== -1) positions.push({ label, idx, valueStart: idx + needle.length });
  }
  positions.sort((a, b) => a.idx - b.idx);
  for (let i = 0; i < positions.length; i++) {
    const start = positions[i].valueStart;
    const end = i + 1 < positions.length ? positions[i + 1].idx : pretty.length;
    let value = pretty.slice(start, end).trim();
    // Strip a trailing ", " separator before the next label.
    value = value.replace(/,\s*$/, "").trim();
    out[positions[i].label] = value;
  }
  return out;
}

function matchBuilding(rawText) {
  const norm = (rawText || "").trim().toLowerCase();
  if (!norm) return null;
  for (const b of BUILDING_MAP) {
    if (b.match.some((m) => norm === m || norm.includes(m))) return b;
  }
  return null;
}

function matchCategory(rawText) {
  const norm = (rawText || "").trim().toLowerCase();
  const hit = CATEGORIES.find((c) => c.toLowerCase() === norm);
  return hit || "Other";
}

function matchPriority(rawText) {
  const norm = (rawText || "").trim().toLowerCase();
  const leading = norm.split("(")[0].trim();
  const hit = Object.keys(SLA_HOURS).find((p) => p.toLowerCase() === leading);
  return hit || "Medium";
}

// True calendar-correct date arithmetic — never string concatenation on the hour.
function addHoursISO(isoString, hours) {
  const d = new Date(isoString);
  d.setUTCHours(d.getUTCHours() + hours);
  return d.toISOString();
}

function mapSubmissionToComplaint({ submissionId, createdAtISO, fields }) {
  const buildingRaw = fields["Building"] || "";
  const building = matchBuilding(buildingRaw);
  const category = matchCategory(fields["Category"]);
  const priority = matchPriority(fields["How urgent is this?"]);
  const slaHours = SLA_HOURS[priority];
  const createdAt = createdAtISO;
  const slaDueAt = addHoursISO(createdAt, slaHours);

  let description = fields["Describe the issue"] || "";
  const photo = fields["Photo"] || "";
  if (photo) {
    const urls = photo.split(",").map((s) => s.trim()).filter(Boolean);
    if (urls.length) {
      description += "\n\n" + urls.map((u) => `\u{1F4F7} Photo: ${u}`).join("\n");
    }
  }

  let buildingId, buildingName;
  if (building) {
    buildingId = building.id;
    buildingName = building.name;
  } else {
    buildingId = "unknown-building";
    buildingName = buildingRaw || "Unknown";
    description = `⚠️ Could not auto-match building — submitted as: "${buildingRaw}"\n\n` + description;
  }

  return {
    id: "jf-" + submissionId,
    jotform_submission_id: String(submissionId),
    building_id: buildingId,
    building_name: buildingName,
    unit: fields["Unit / Flat Number"] || "",
    category,
    priority,
    sla_hours: slaHours,
    description,
    raised_by_name: fields["Full Name"] || "Public form submission",
    raised_by_phone: fields["Phone Number"] || "",
    raised_by_role: "tenant",
    status: "Open",
    cost: 0,
    assigned_to: "",
    created_at: createdAt,
    updated_at: createdAt,
    sla_due_at: slaDueAt,
    comments: [],
    source: "jotform"
  };
}

module.exports = { parsePretty, mapSubmissionToComplaint, matchBuilding, matchCategory, matchPriority, addHoursISO };
