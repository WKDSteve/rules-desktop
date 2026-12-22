// The words of a rule as the page shows them. Text from a rule set is untrusted: it is only ever shown as text, and
// characters that hide or reorder what is read are made visible (the guard of appkit-ui).

import { hasHidden, markHidden } from 'appkit-ui/text';

/**
 * The title without the id the engine puts in front of it (`` `DEP-01` — one `` is `one`): the id stands in a column
 * of its own. A title that does not start with its own id, or that would be empty without it, stays as it is.
 */
export function titleText(title: string, id: string): string {
  const head = `\`${id}\``;
  if (!title.startsWith(head)) return title;
  const rest = title.slice(head.length);
  const match = /^\s*[\u2014\u2013-]\s*/.exec(rest);
  if (!match) return title;
  const text = rest.slice(match[0].length);
  return text.trim() === '' ? title : text;
}

/** Text as it is shown: every hidden character as ⟦U+XXXX⟧. */
export function shownText(text: string): string {
  return markHidden(text);
}

/** Does the text hold a hidden character (the detail then says so)? */
export function holdsHidden(text: string): boolean {
  return hasHidden(text);
}

/** A piece of the text of a rule: words, the id of another rule, or the id of a task. */
export type TextPart = { t: 'text' | 'rule' | 'task'; text: string };

// A task is named by its whole id, alone in a code span (`area/some-longer-slug`): three words at least, since a branch
// or a folder (`origin/main`, `kit/project-structure`) has the same shape. A rule is named by its id as a whole word,
// never inside a path, an address or a longer word (the same limits as the engine's own reader of reports).
const REFS = /`([A-Za-z][\w.-]*\/[a-z0-9]+(?:-[a-z0-9]+){2,})`|(?<![\w./@#-])([A-Za-z]\w*(?:-\w+)*-\d+)(?![\w/-])/g;

/**
 * The text of a rule in pieces, in order and nothing left out (joined they are the text). `isRule` says which ids are
 * rules of the snapshot: the engine's list, so an id that is none stays text. Whether a task exists is not known here;
 * the page that opens it says so.
 */
export function textParts(text: string, isRule: (id: string) => boolean): TextPart[] {
  const parts: TextPart[] = [];
  let end = 0;
  const add = (t: TextPart['t'], from: number, to: number): void => {
    if (from > end) parts.push({ t: 'text', text: text.slice(end, from) });
    parts.push({ t, text: text.slice(from, to) });
    end = to;
  };
  for (const match of text.matchAll(REFS)) {
    const [whole, task, rule] = match;
    if (task !== undefined) add('task', match.index + 1, match.index + whole.length - 1);
    else if (rule !== undefined && isRule(rule)) add('rule', match.index, match.index + whole.length);
  }
  if (end < text.length) parts.push({ t: 'text', text: text.slice(end) });
  return parts;
}

/** The address of a task in tasks-desktop, which runs on this machine at `port`. */
export function taskHref(port: number, id: string): string {
  return `http://127.0.0.1:${port}/#task=${encodeURIComponent(id)}`;
}

/** `Checklists/DEP.md:5`: where the rule is, to copy. */
export function sourceLine(source: string, line: number): string {
  return Number.isInteger(line) && line > 0 ? `${source}:${line}` : source;
}

/** A check or an agent of a rule as indented JSON, for a `<pre>`: data to read, never code to run. */
export function asJson(value: unknown): string {
  return markHidden(JSON.stringify(value, null, 2) ?? '');
}
