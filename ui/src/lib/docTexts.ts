// The documents the Help menu opens: the readme and the files of `docs/`, bundled at build time (so they read without a
// network, and are the text of this commit). A module of its own: the page loads it when the documentation is opened.
// Not among them: how a release of the app is made (`NOT_IN_HELP`), which is for its maintainer.

import type { DocEntry } from 'appkit-ui/docs';
import { entriesOf } from './docTitles';

const files = import.meta.glob(['../../../README.md', '../../../docs/*.md', '!../../../docs/RELEASING.md', '!../../../docs/WEB.md'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

export const DOCS: DocEntry[] = entriesOf(files);
