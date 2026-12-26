/**
 * Short labels for room participants (BUG-6). The first word of the display name when it is unique in the room;
 * otherwise the full display name; and when even that is identical, the full name plus @username.
 * Returns Map<userId, string>.
 */
export function participantLabels(participants) {
  const users = participants.map((p) => p.user);
  const norm = (s) => String(s || '').trim().toLowerCase();
  const first = (u) => String(u.displayName || u.username || '').trim().split(/\s+/)[0];
  const count = (key) => users.reduce((m, u) => m.set(key(u), (m.get(key(u)) || 0) + 1), new Map());
  const firsts = count((u) => norm(first(u)));
  const fulls = count((u) => norm(u.displayName));
  const out = new Map();
  for (const u of users) {
    const full = String(u.displayName || u.username || '').trim();
    if (firsts.get(norm(first(u))) === 1) out.set(u.id, first(u));
    else if (fulls.get(norm(u.displayName)) === 1) out.set(u.id, full);
    else out.set(u.id, u.username ? `${full} (@${u.username})` : full);
  }
  return out;
}
