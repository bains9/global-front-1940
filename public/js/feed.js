// The log and the chat: a list of lines that grows at the end while someone may be reading further up.

/**
 * How the lines on the page (`old`) become the lines to show (`now`): take `drop` off the top, keep the rest, and add
 * those from number `from` on. Lines that don't follow on from the old ones, as after an undo, are all drawn again.
 */
export function follow(old, now) {
  for (let drop = 0; drop < old.length; drop++) {
    const kept = old.length - drop;
    if (kept <= now.length && old.slice(drop).every((l, i) => l === now[i])) return { drop, from: kept };
  }
  return { drop: old.length, from: 0 };
}

/**
 * Show `lines` in `box`, each { key, draw }. A reader at the end is kept at the end; anyone further up stays on the
 * line they are reading. `list` names what is listed (log or chat): changing it starts again from the end.
 */
export function showLines(box, list, lines) {
  const was = box.shown?.list === list ? box.shown.keys : null, keys = lines.map((l) => l.key);
  if (!was) box.replaceChildren();
  // At the end, or no higher than where the last lines left them at the end: a box that got shorter since has moved the
  // end away from someone who never scrolled.
  const atEnd = !was || box.scrollHeight - box.scrollTop - box.clientHeight < 24 || box.scrollTop >= box.shown.end;
  const { drop, from } = follow(was ?? [], keys), top = box.scrollTop, height = box.scrollHeight;
  for (let i = 0; i < drop; i++) box.firstChild.remove();
  const gone = was && drop < was.length ? height - box.scrollHeight : 0; // what went from above the reader
  box.append(...lines.slice(from).map((l) => l.draw()));
  box.scrollTop = atEnd ? box.scrollHeight : Math.max(0, top - gone);
  box.shown = { list, keys, end: atEnd ? box.scrollTop : Infinity };
}
