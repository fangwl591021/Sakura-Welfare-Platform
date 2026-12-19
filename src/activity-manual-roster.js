import { recordedIdentity } from './activity-roster-identity.js';
import { parseActivityAudience, isRestrictedActivity } from './activity-audience.js';
import { formatActivityRosterName } from './activity-roster-prefill.js';

// Evidence is derived from the saved registration and the roster, never from the client.
export async function manualRosterProof(db, event, registration, member, uid) {
  const audience = parseActivityAudience(event.audience_scope);
  const {employee_no:no, employee_name:name} = recordedIdentity(registration);
  if (!no || !name || (member && (member.status !== 'active' || member.bind_status === 'bound'))) return null;
  const eligible = isRestrictedActivity(event.audience_scope) ? audience?.employee_nos?.includes(no) :
    Array.isArray(audience) && audience.includes('employee');
  if (!eligible) return null;
  const {results} = await db.prepare('SELECT employee_name, native_name FROM employee_roster WHERE trim(employee_no)=? LIMIT 2').bind(no).all();
  if (results.length !== 1) return null;
  const {employee_name:chinese,native_name:native} = results[0];
  const names = [formatActivityRosterName(chinese,''),formatActivityRosterName('',native),formatActivityRosterName(chinese,native)];
  if (!names.includes(name)) return null;
  const sql = ` AND (SELECT COUNT(*) FROM employee_roster WHERE trim(employee_no)=?)=1
    AND EXISTS (SELECT 1 FROM employee_roster WHERE trim(employee_no)=? AND employee_name IS ? AND native_name IS ?)
    AND NOT EXISTS (SELECT 1 FROM welfare_members WHERE (trim(employee_no)=? AND line_user_id<>?)
      OR (line_user_id=? AND coalesce(trim(employee_no),'') NOT IN ('',?)))
    AND NOT EXISTS (SELECT 1 FROM welfare_activity_checkins WHERE event_id=? AND line_user_id<>?
      AND CASE WHEN json_valid(raw_payload) THEN json_extract(raw_payload,'$.card_verified_employee_no') END=?)`;
  const params = [no,no,chinese,native,no,uid,uid,no,event.id,uid,no];
  const verified = await db.prepare('SELECT 1 AS ok WHERE 1=1'+sql).bind(...params).first();
  return verified ? {no,name,sql,params} : null;
}
