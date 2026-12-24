// The texts only the web variant shows, English and German: the way in, and what the app says on a page without a hub
// (`page.*`). Apart from the dictionary of the app (lib/i18n.ts): the page of the hub never shows them and does not
// carry them.

import { fill } from 'appkit-ui/i18n';
import type { Lang } from '../lib/i18n';

const en = {
  title: 'Rules: choose a folder',
  lead: 'Choose the folder of your rules vault (the one with the folder "rulesets" in it). It is read here in the browser; nothing is uploaded. A file in it is only changed when you change a rule here.',
  copy: 'This browser hands out a copy of the folder: the rules are shown and cannot be changed. To see later changes, choose it again.',
  starting: 'Starting …',
  opening: 'Reading {name} …',
  pick: 'Choose folder',
  recent: 'Used before',
  open: 'Open {name}',
  allow: 'Allow access to {name}',
  allow_hint: 'After a restart the browser asks again whether this page may use a folder.',
  forget: 'Forget {name}',
  'access.granted': 'ready',
  'access.prompt': 'the browser asks again',
  'access.denied': 'not allowed',
  'access.gone': 'not there any more',
  'unsupported.missing': 'This browser cannot open a folder. Use a current Chrome, Edge, Firefox or Safari.',
  'unsupported.insecure': 'The browser gives folders only to a page opened from disk or over https.',
  'notice.cancelled': 'No folder was chosen.',
  'notice.empty': 'The folder is empty.',
  'notice.no_paths': 'The browser did not say where the files are in the folder, so it cannot be read here.',
  'notice.blocked': 'The browser did not open the dialog: {detail}',
  'notice.failed': 'The folder could not be read: {detail}',
  'notice.denied': 'This page was not allowed to use the folder.',
  'notice.gone': 'The folder is not there any more.',
  'notice.limit': 'The folder is too large for this page: {detail}',
  'notice.no_vault': 'This is no rules vault: it has no folder "rulesets".',
  'notice.no_vault_below': 'This is no rules vault. The folder {detail} inside it looks like one: choose that.',
  'notice.recent_failed': 'The folders used before could not be read. Choose the folder again.',
  'page.folder': 'Choose another folder',
  'page.read_only': 'read only',
  'page.sources': 'The rule sets of the chosen folder. This page only reads them.',
  'page.classes': 'What a rule set may be, on this device. One without a class is shown and not written. The classes are kept in this browser, not in the folder.',
  'page.waivers': 'The waivers belong to a project, a folder beside the vault. This page reads the vault only.',
};

export type EntryKey = keyof typeof en;

const de: Record<EntryKey, string> = {
  title: 'Regeln: Ordner wählen',
  lead: 'Wähle den Ordner deines Regel-Vaults (der mit dem Ordner „rulesets“ darin). Er wird hier im Browser gelesen; nichts wird hochgeladen. Eine Datei darin ändert sich nur, wenn du hier eine Regel änderst.',
  copy: 'Dieser Browser gibt eine Kopie des Ordners heraus: die Regeln werden gezeigt und lassen sich nicht ändern. Um spätere Änderungen zu sehen, wähle ihn erneut.',
  starting: 'Startet …',
  opening: 'Liest {name} …',
  pick: 'Ordner wählen',
  recent: 'Zuletzt benutzt',
  open: '{name} öffnen',
  allow: 'Zugriff auf {name} erlauben',
  allow_hint: 'Nach einem Neustart fragt der Browser erneut, ob diese Seite einen Ordner benutzen darf.',
  forget: '{name} vergessen',
  'access.granted': 'bereit',
  'access.prompt': 'der Browser fragt nach',
  'access.denied': 'nicht erlaubt',
  'access.gone': 'nicht mehr da',
  'unsupported.missing': 'Dieser Browser kann keinen Ordner öffnen. Nimm einen aktuellen Chrome, Edge, Firefox oder Safari.',
  'unsupported.insecure': 'Der Browser gibt Ordner nur an eine Seite, die von der Festplatte oder über https geöffnet ist.',
  'notice.cancelled': 'Es wurde kein Ordner gewählt.',
  'notice.empty': 'Der Ordner ist leer.',
  'notice.no_paths': 'Der Browser hat nicht gesagt, wo die Dateien im Ordner liegen; er lässt sich hier nicht lesen.',
  'notice.blocked': 'Der Browser hat den Dialog nicht geöffnet: {detail}',
  'notice.failed': 'Der Ordner ließ sich nicht lesen: {detail}',
  'notice.denied': 'Diese Seite durfte den Ordner nicht benutzen.',
  'notice.gone': 'Der Ordner ist nicht mehr da.',
  'notice.limit': 'Der Ordner ist zu groß für diese Seite: {detail}',
  'notice.no_vault': 'Das ist kein Regel-Vault: der Ordner „rulesets“ fehlt.',
  'notice.no_vault_below': 'Das ist kein Regel-Vault. Der Ordner {detail} darin sieht wie einer aus: wähle den.',
  'notice.recent_failed': 'Die zuletzt benutzten Ordner ließen sich nicht lesen. Wähle den Ordner erneut.',
  'page.folder': 'Anderen Ordner wählen',
  'page.read_only': 'nur lesen',
  'page.sources': 'Die Regelwerke des gewählten Ordners. Diese Seite liest sie nur.',
  'page.classes': 'Was ein Regelwerk sein darf, auf diesem Gerät. Eins ohne Klasse wird gezeigt und nicht geschrieben. Die Klassen liegen in diesem Browser, nicht im Ordner.',
  'page.waivers': 'Die Waiver gehören zu einem Projekt, einem Ordner neben dem Vault. Diese Seite liest nur den Vault.',
};

export function entryText(lang: Lang, key: EntryKey, params: Record<string, string | number> = {}): string {
  return fill((lang === 'de' ? de : en)[key], params);
}
