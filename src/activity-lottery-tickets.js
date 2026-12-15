// Shared by the draw screen and roster exports. Never expose registration IDs in the public ticket label.
export function summarize(roster, mode, includeOverAttendance) {
  let people = 0, unknown = 0;
  const ends = roster.map(([, , attendance, registered]) => {
    if (mode === 'employee_only') return ++people;
    if (attendance == null) unknown++;
    const actual = attendance ?? 1;
    // Older check-ins stored under the old cap have no registration snapshot.
    people += includeOverAttendance ? actual : Math.min(actual, registered ?? actual);
    return people;
  });
  return { groups: roster.length, people, companions: people - roster.length, unknown, ends };
}

export function resolveTicket(roster, ends, ticket) {
  let start = 0, end = ends.length - 1;
  while (start < end) {
    const mid = Math.floor((start + end) / 2);
    if (ticket < ends[mid]) end = mid;
    else start = mid + 1;
  }
  const name = roster[start][1], ordinal = ticket - (ends[start - 1] ?? 0);
  const suffix = ordinal ? '-' + ordinal : '';
  return { registrationId: roster[start][0], label: name + suffix, code: String(start + 1).padStart(4, '0') + suffix, ordinal };
}

export function ticketInfo(roster, ends, ticket) {
  const { label, code, ordinal } = resolveTicket(roster, ends, ticket);
  return { label, code, ordinal };
}
