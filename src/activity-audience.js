const employeeTypes = new Set(['employee', 'foreign_employee', 'manager']);
export const restrictedAudienceLabel = '["restricted"]';

export function parseActivityAudience(scope) {
  if (Array.isArray(scope)) return scope;
  try { return JSON.parse(scope || '["all"]'); } catch { return null; }
}

export function isRestrictedActivity(scope) {
  const audience = parseActivityAudience(scope);
  return audience?.mode === 'restricted' || (Array.isArray(audience) && audience.includes('restricted'));
}

export function canRegisterForActivity(event, member, verifiedEmployeeNo = null) {
  const audience = parseActivityAudience(event.audience_scope);
  if (isRestrictedActivity(event.audience_scope)) {
    return Boolean(verifiedEmployeeNo && Array.isArray(audience?.employee_nos) &&
      audience.employee_nos.includes(verifiedEmployeeNo));
  }
  if (!Array.isArray(audience)) return false;
  if (audience.includes('all')) return true;
  const bound = member?.status === 'active' && member?.bind_status === 'bound';
  const type = bound ? member.member_type : 'visitor';
  if (audience.includes('visitor') && type === 'visitor') return true;
  if (audience.includes('employee') && employeeTypes.has(type)) return true;
  return audience.includes('manager') && type === 'manager';
}

// The UID comes from LINE verification, never from form answers or the URL.
const verifiedEmployeeSql = `SELECT trim(m.employee_no) AS employee_no FROM welfare_members m
  WHERE m.line_user_id=? AND m.status='active' AND m.bind_status='bound'
    AND m.member_type IN ('employee','foreign_employee','manager') AND trim(m.employee_no)<>''
    AND (SELECT COUNT(*) FROM employee_roster r WHERE trim(r.employee_no)=trim(m.employee_no))=1
    AND (SELECT COUNT(*) FROM welfare_members other WHERE trim(other.employee_no)=trim(m.employee_no))=1`;

export async function readActivityEmployeeNo(db, lineUserId) {
  if (!lineUserId) return null;
  try {
    const row = await db.prepare(verifiedEmployeeSql).bind(lineUserId).first();
    return row?.employee_no || null;
  } catch (error) {
    if (/no such table:\s*(?:main\.)?employee_roster\b/i.test(String(error?.message))) return null;
    throw error;
  }
}

export async function readActivityEmployeeNationality(db, lineUserId) {
  try {
    const row = await db.prepare(`SELECT trim(identity_type) AS nationality
      FROM employee_roster WHERE trim(employee_no) = (${verifiedEmployeeSql})`).bind(lineUserId).first();
    return row?.nationality || null;
  } catch {
    // Roster display is optional and must not change a successful check-in result.
    return null;
  }
}

// In writes the activity's serialized audience and the employee binding must
// still match the checks performed at the start of the request.
export function activityEmployeeWriteGuard(event, lineUserId, employeeNo) {
  return isRestrictedActivity(event.audience_scope)
    ? { sql: ` AND ? IN (${verifiedEmployeeSql})`, params: [employeeNo, lineUserId] }
    : { sql: '', params: [] };
}

export async function validateRestrictedAudience(db, value, previousScope) {
  if (value?.mode !== 'restricted' || !Array.isArray(value.employee_nos) || value.employee_nos.length > 5000 ||
    value.employee_nos.some(code => typeof code !== 'string' || !code.trim() || code.length > 100)) {
    throw new Error('限定對象名單格式不正確。');
  }
  const employeeNos = [...new Set(value.employee_nos.map(code => code.trim()))].sort();
  if (!employeeNos.length) throw new Error('請至少勾選一位限定對象。');
  const previous = new Set(parseActivityAudience(previousScope)?.employee_nos || []);
  const added = employeeNos.filter(code => !previous.has(code));
  if (added.length) {
    const result = await db.prepare(`SELECT trim(employee_no) AS employee_no FROM employee_roster
      WHERE trim(employee_no) IN (SELECT value FROM json_each(?))
      GROUP BY trim(employee_no) HAVING COUNT(*)=1`).bind(JSON.stringify(added)).all();
    if (result.results.length !== added.length) throw new Error('部分工號已不在員工名冊，請重新載入並核對已選名單。');
  }
  return JSON.stringify({ mode: 'restricted', employee_nos: employeeNos });
}
