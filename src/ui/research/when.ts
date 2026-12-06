// When something happened, short enough to sit on one line of chrome.
//
// The system's own locale formats it: this surface has English and Chinese
// strings, but a clock is read the same way in both, and the user's computer
// already knows how they write a date.

/** "12:54" for today, "6 Dec 12:54" for any other day. */
export function whenLabel(at: number, now = Date.now()): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const today = new Date(now);
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  if (sameDay) {
    return time;
  }
  return `${date.toLocaleDateString([], { day: "numeric", month: "short" })} ${time}`;
}
