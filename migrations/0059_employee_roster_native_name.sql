-- Display metadata only. Existing employee identity and bindings remain authoritative.
ALTER TABLE employee_roster ADD COLUMN native_name TEXT NOT NULL DEFAULT '';
