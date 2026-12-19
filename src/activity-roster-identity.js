import { activityRosterFieldColumn, formatActivityRosterName } from './activity-roster-prefill.js';
import { registeredPartyCount, storedAttendanceCount } from './activity-attendance-service.js';

const PAGE_SIZE = 50;
const registrationColumns = `r.id, r.line_user_id, r.display_name, r.form_revision, r.schema_json, r.answers_json, r.created_at,
  c.id AS checkin_id, c.checked_at, c.raw_payload AS checkin_payload`;
const registrationFrom = `FROM welfare_activity_registrations r LEFT JOIN welfare_activity_checkins c
  ON c.event_id=r.event_id AND c.line_user_id=r.line_user_id WHERE r.event_id = ?`;

function verifiedIdentitySql(includeNativeName, scope) {
  return `SELECT m.line_user_id, trim(m.employee_no) AS employee_no, r.employee_name, r.native_name, r.nationality
    FROM welfare_members m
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
      AND m.member_type IN ('employee','foreign_employee','manager') AND ${scope}`;
}

async function withRosterSchema(lookup, missingRoster) {
  try {
    try { return await lookup(true); }
    catch (error) {
      if (!/no such column:\s*(?:[\w]+\.)?native_name\b/i.test(String(error?.message || ''))) throw error;
      return await lookup(false);
    }
  } catch (error) {
    if (/no such table:\s*(?:main\.)?employee_roster\b/i.test(String(error?.message || ''))) return missingRoster();
    throw error;
  }
}

function identityDisplay(row) {
  return { employee_name: formatActivityRosterName(row.employee_name, row.native_name), nationality: row.nationality?.trim() || '' };
}

export async function readActivityPartyTotals(db, eventId) {
  const verified = verifiedIdentitySql(false, 'm.line_user_id IN (SELECT line_user_id FROM welfare_activity_registrations WHERE event_id=?)');
  const read = (withRoster) => db.prepare(`SELECT r.schema_json, r.answers_json, c.id AS checkin_id, c.raw_payload, ${withRoster ? 'verified.nationality' : 'NULL AS nationality'}
    FROM welfare_activity_registrations r ${withRoster ? 'LEFT JOIN (' + verified + ') verified ON verified.line_user_id=r.line_user_id' : ''}
    LEFT JOIN welfare_activity_checkins c ON c.event_id=r.event_id AND c.line_user_id=r.line_user_id
    WHERE r.event_id=?`).bind(...(withRoster ? [eventId,eventId] : [eventId])).all();
  let result;
  try { result = await read(true); }
  catch (error) {
    if (!/no such table:\s*(?:main\.)?(?:welfare_members|employee_roster)\b/i.test(String(error?.message || ''))) throw error;
    result = await read(false);
  }
  const { results } = result;
  const group = () => ({ expected: 0, arrived: 0 });
  const totals = { domestic: group(), foreign: group(), unknown: group(), total: group(), registrations: results.length, checkedIn: 0, missingExpected: 0, missingArrived: 0 };
  for (const row of results) {
    const nationality = (row.nationality || '').trim();
    const bucket = !nationality || ['未知','未提供','不詳','未確認'].includes(nationality) ? totals.unknown
      : ['台灣','臺灣','中華民國','本國','本國籍'].includes(nationality) ? totals.domestic : totals.foreign;
    const expected = registeredPartyCount(row,true);
    if (expected.kind === 'count') bucket.expected += expected.count;
    else totals.missingExpected++;
    if (!row.checkin_id) continue;
    totals.checkedIn++;
    const arrived = storedAttendanceCount(row.raw_payload);
    if (arrived === null) totals.missingArrived++;
    else bucket.arrived += arrived;
  }
  for (const bucket of [totals.domestic,totals.foreign,totals.unknown]) {
    totals.total.expected += bucket.expected;
    totals.total.arrived += bucket.arrived;
  }
  return totals;
}

async function readIdentityRows(db, rows) {
  const ids = [...new Set(rows.map(row => row.line_user_id).filter(Boolean))];
  if (!ids.length) return [];
  const input = JSON.stringify(ids);
  const result = await withRosterSchema(includeNativeName => db.prepare(verifiedIdentitySql(includeNativeName,
    'm.line_user_id IN (SELECT value FROM json_each(?))')).bind(input).all(), () => ({ results: [] }));
  return result.results;
}

// Call only with rows already scoped to the activity the administrator can read.
export async function readActivityRosterIdentities(db, rows) {
  return new Map((await readIdentityRows(db, rows)).map(row => [row.line_user_id, identityDisplay(row)]));
}

function historicalColumn(field) {
  if (field?.showWhen) return null;
  const column = activityRosterFieldColumn(field);
  if (['employee_name', 'employee_no'].includes(column)) return column;
  return ['text', 'textarea'].includes(field?.type) && typeof field.label === 'string' && field.label.trim() === '姓名' ? 'plain_name' : null;
}

export function recordedIdentity(row) {
  const schema = JSON.parse(row.schema_json), answers = JSON.parse(row.answers_json);
  const fields = Array.isArray(schema?.fields) ? schema.fields : [];
  const read = column => {
    const matches = fields.filter(field => historicalColumn(field) === column);
    if (matches.length !== 1) return '';
    const value = answers?.[matches[0].id];
    return typeof value === 'string' && value.trim().length <= (column === 'employee_no' ? 100 : 300) ? value.trim() : '';
  };
  return { employee_no: read('employee_no'), employee_name: fields.some(field => historicalColumn(field) === 'employee_name')
    ? read('employee_name') : read('plain_name') };
}

function pageRow(row, identity) {
  const recorded = recordedIdentity(row), verified = identity ? identityDisplay(identity) : {};
  return { ...row, ...verified,
    ...(identity?.employee_no || recorded.employee_no ? { employee_no: identity?.employee_no || recorded.employee_no } : {}),
    ...(!verified.employee_name && recorded.employee_name ? { recorded_employee_name: recorded.employee_name } : {}) };
}

// Only field labels/types are discovered across this authorized event. Answers
// stay in SQLite until the matching page (at most 50 registrations) is selected.
async function searchFieldKinds(db, eventId) {
  const field = "CASE WHEN f.type='object' THEN f.value ELSE '{}' END";
  const result = await db.prepare(`SELECT DISTINCT json_extract(${field}, '$.label') AS label,
    json_extract(${field}, '$.type') AS type FROM welfare_activity_registrations r,
    json_each(CASE WHEN json_valid(r.schema_json) THEN r.schema_json ELSE '{}' END, '$.fields') f
    WHERE r.event_id = ?`).bind(eventId).all();
  return JSON.stringify(result.results.flatMap(field => {
    const column = historicalColumn(field);
    return column ? [{ ...field, column }] : [];
  }));
}

function searchSql(includeNativeName, includeRoster, statusOnly = false) {
  const field = "CASE WHEN f.type='object' THEN f.value ELSE '{}' END";
  const verified = includeRoster ? verifiedIdentitySql(includeNativeName, 'm.line_user_id IN (SELECT line_user_id FROM scoped)')
    : `SELECT NULL AS line_user_id, '' AS employee_no, '' AS employee_name, '' AS native_name, '' AS nationality WHERE 0`;
  // The displayed name follows the same masked-name/native-name rules as the
  // existing roster formatter, so a search result always has a visible name.
  return `WITH scoped AS (SELECT ${registrationColumns} ${registrationFrom}),
    kinds AS (SELECT json_extract(value,'$.label') AS label, json_extract(value,'$.type') AS type,
      json_extract(value,'$.column') AS column_name FROM json_each(?)),
    verified AS (${verified}),
    historical_fields AS (
      SELECT r.id, k.column_name, CASE WHEN a.type='text' AND length(trim(a.value)) <=
        CASE WHEN k.column_name='employee_no' THEN 100 ELSE 300 END THEN trim(a.value) ELSE '' END AS answer
      FROM scoped r JOIN json_each(CASE WHEN json_valid(r.schema_json) THEN r.schema_json ELSE '{}' END, '$.fields') f
      JOIN kinds k ON k.label=json_extract(${field},'$.label') AND k.type=json_extract(${field},'$.type')
      LEFT JOIN json_each(CASE WHEN json_valid(r.answers_json) THEN r.answers_json ELSE '{}' END) a ON a.key=json_extract(${field},'$.id')
      WHERE f.type='object' AND COALESCE(json_type(${field},'$.showWhen'),'null')='null'),
    historical AS (SELECT id,
      CASE WHEN SUM(column_name='employee_no')=1 THEN MAX(CASE WHEN column_name='employee_no' THEN answer END) ELSE '' END AS recorded_no,
      CASE WHEN SUM(column_name='employee_name')=1 THEN MAX(CASE WHEN column_name='employee_name' THEN answer END)
        WHEN SUM(column_name='employee_name')=0 AND SUM(column_name='plain_name')=1 THEN MAX(CASE WHEN column_name='plain_name' THEN answer END)
        ELSE '' END AS recorded_name FROM historical_fields GROUP BY id),
    enriched AS (SELECT r.*, v.employee_no AS verified_no, v.employee_name AS verified_chinese,
      v.native_name AS verified_native, v.nationality AS verified_nationality,
      COALESCE(NULLIF(v.employee_no,''),h.recorded_no,'') AS search_no,
      COALESCE(NULLIF(CASE WHEN trim(v.native_name)<>'' THEN CASE WHEN trim(v.employee_name)<>'' AND trim(v.employee_name)<>trim(v.native_name)
        THEN trim(v.employee_name)||'（'||trim(v.native_name)||'）' ELSE trim(v.native_name) END
        WHEN trim(v.employee_name) GLOB '*[㐀-鿿][OＯ○〇●*＊0][㐀-鿿]*' THEN '' ELSE trim(v.employee_name) END,''),
        NULLIF(h.recorded_name,''),r.display_name,'') AS search_name
      FROM scoped r LEFT JOIN verified v ON v.line_user_id=r.line_user_id LEFT JOIN historical h ON h.id=r.id)
    ${statusOnly ? `SELECT e.checkin_id IS NOT NULL AS checked_in FROM enriched e
      LEFT JOIN historical h ON h.id=e.id CROSS JOIN (SELECT lower(?) AS term)
      WHERE lower(e.search_no)=term OR (?=1 AND (
        instr(lower(e.verified_chinese),term)>0 OR instr(lower(e.verified_native),term)>0
        OR (COALESCE(e.verified_no,'')='' AND instr(lower(h.recorded_name),term)>0)))
      LIMIT 2` : 'SELECT * FROM enriched WHERE instr(lower(search_name),lower(?))>0 OR instr(lower(search_no),lower(?))>0'}`;
}

// Only disclose status for a unique match. Employee numbers must match in full.
export async function readAttendanceStatus(db, eventId, keyword) {
  const term = keyword.trim();
  if (!term) throw new Error('Missing attendance keyword');
  const kinds = await searchFieldKinds(db, eventId);
  const read = async (native, roster = true) => {
    const matchName = /\p{L}/u.test(term);
    const { results } = await db.prepare(searchSql(native, roster, true)).bind(eventId, kinds, term, Number(matchName)).all();
    if (results.length > 1) return { ambiguous: true };
    return { registered: results.length === 1, checkedIn: Boolean(results[0]?.checked_in) };
  };
  return withRosterSchema(native => read(native), () => read(false, false));
}

// The caller has already authorized this event. Both search and pagination are
// read-only; searching never changes full-event statistics, exports or records.
export async function readActivityRosterPage(db, eventId, keyword, requestedPage, total) {
  if (!keyword) {
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE)), page = Math.min(requestedPage, pages);
    const result = await db.prepare(`SELECT ${registrationColumns} ${registrationFrom}
      ORDER BY r.created_at DESC, r.id DESC LIMIT ${PAGE_SIZE} OFFSET ?`).bind(eventId, (page - 1) * PAGE_SIZE).all();
    const rows = result.results || [], identities = new Map((await readIdentityRows(db, rows)).map(row => [row.line_user_id, row]));
    return { rows: rows.map(row => pageRow(row, identities.get(row.line_user_id))), matchCount: total, page, pages, pageSize: PAGE_SIZE };
  }
  const kinds = await searchFieldKinds(db, eventId);
  const read = async (includeNativeName, includeRoster = true) => {
    const sql = searchSql(includeNativeName, includeRoster), args = [eventId, kinds, keyword, keyword];
    const count = await db.prepare(`SELECT COUNT(*) AS total FROM (${sql})`).bind(...args).first();
    const matchCount = Number(count?.total || 0), pages = Math.max(1, Math.ceil(matchCount / PAGE_SIZE)), page = Math.min(requestedPage, pages);
    const result = await db.prepare(`SELECT * FROM (${sql}) ORDER BY created_at DESC, id DESC LIMIT ${PAGE_SIZE} OFFSET ?`)
      .bind(...args, (page - 1) * PAGE_SIZE).all();
    return { rows: result.results.map(row => {
      const { verified_no, verified_chinese, verified_native, verified_nationality, search_name, search_no, ...saved } = row;
      return pageRow(saved, verified_no ? { employee_no: verified_no, employee_name: verified_chinese,
        native_name: verified_native, nationality: verified_nationality } : null);
    }), matchCount, page, pages, pageSize: PAGE_SIZE };
  };
  return withRosterSchema(includeNativeName => read(includeNativeName), () => read(false, false));
}
