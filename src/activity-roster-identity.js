import { formatActivityRosterName } from './activity-roster-prefill.js';

// Call only with rows already scoped to the activity the administrator can read.
export async function readActivityRosterIdentities(db, rows) {
  const ids = [...new Set(rows.map(row => row.line_user_id).filter(Boolean))];
  if (!ids.length) return new Map();
  const input = JSON.stringify(ids);
  const lookup = includeNativeName => db.prepare(`SELECT m.line_user_id, r.employee_name, r.native_name, r.nationality
    FROM json_each(?) ids JOIN welfare_members m ON m.line_user_id = ids.value
    JOIN (
      SELECT trim(employee_no) AS roster_no FROM welfare_members
      WHERE trim(employee_no) <> '' GROUP BY trim(employee_no) HAVING COUNT(*) = 1
    ) bound ON bound.roster_no = trim(m.employee_no)
    JOIN (
      SELECT trim(employee_no) AS roster_no, MAX(employee_name) AS employee_name,
        ${includeNativeName ? 'MAX(native_name)' : "''"} AS native_name, MAX(identity_type) AS nationality
      FROM employee_roster GROUP BY trim(employee_no) HAVING COUNT(*) = 1
    ) r ON r.roster_no = bound.roster_no
    WHERE m.status = 'active' AND m.bind_status = 'bound'
      AND m.member_type IN ('employee','foreign_employee','manager')`).bind(input).all();
  let result;
  try {
    try { result = await lookup(true); }
    catch (error) {
      if (!/no such column:\s*(?:[\w]+\.)?native_name\b/i.test(String(error?.message || ''))) throw error;
      result = await lookup(false);
    }
  } catch (error) {
    if (/no such table:\s*(?:main\.)?employee_roster\b/i.test(String(error?.message || ''))) return new Map();
    throw error;
  }
  return new Map(result.results.map(row => [row.line_user_id, {
    employee_name: formatActivityRosterName(row.employee_name, row.native_name),
    nationality: row.nationality?.trim() || ''
  }]));
}
