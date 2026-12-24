// The types of the Vite client (`import.meta.env`, imports of assets) for the sources of the page.

/// <reference types="vite/client" />

/** The documents of the project by id and title, put in by `vite.config.ts`. */
declare const __DOC_INDEX__: readonly { id: string; title: string }[];

/** The version of the web variant; only in the build of `index.web.html`. */
declare const __WEB_VERSION__: string;
