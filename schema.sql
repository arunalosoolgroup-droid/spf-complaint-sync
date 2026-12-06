CREATE TABLE IF NOT EXISTS complaints (
  id                    TEXT PRIMARY KEY,
  jotform_submission_id TEXT UNIQUE,
  building_id           TEXT NOT NULL,
  building_name         TEXT NOT NULL,
  unit                  TEXT DEFAULT '',
  category              TEXT NOT NULL,
  priority              TEXT NOT NULL,
  sla_hours             INTEGER NOT NULL,
  description           TEXT DEFAULT '',
  raised_by_name        TEXT DEFAULT '',
  raised_by_phone       TEXT DEFAULT '',
  raised_by_role        TEXT DEFAULT 'tenant',
  status                TEXT NOT NULL DEFAULT 'Open',
  cost                  NUMERIC DEFAULT 0,
  assigned_to           TEXT DEFAULT '',
  created_at            TIMESTAMPTZ NOT NULL,
  updated_at            TIMESTAMPTZ NOT NULL,
  sla_due_at            TIMESTAMPTZ NOT NULL,
  comments              JSONB NOT NULL DEFAULT '[]',
  source                TEXT DEFAULT 'jotform',
  raw_payload           JSONB
);

CREATE INDEX IF NOT EXISTS idx_complaints_status ON complaints (status);
CREATE INDEX IF NOT EXISTS idx_complaints_building ON complaints (building_id);
CREATE INDEX IF NOT EXISTS idx_complaints_sla_due ON complaints (sla_due_at);
