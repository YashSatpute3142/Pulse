// Public contact address for the footer (owner decision 3). Unset or malformed = the Contact link is hidden.
export function contactEmail() {
  const v = String(import.meta.env.VITE_CONTACT_EMAIL || '').trim();
  return /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(v) ? v : '';
}
