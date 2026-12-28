// The title of the tab: the app and the vault it reads, so that two open vaults are told apart.

/** The longest name of a folder in the title; a tab shows less, a list of windows not much more. */
const MAX = 60;

/**
 * `Rules - rules-vault`; only the name of the app while no vault is known. `vault` is the name of the folder, never its
 * path. Control and format characters (a folder may be named with them) are left out.
 */
export function pageTitle(name: string, vault: string | null): string {
  const clean = (vault ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ' ').trim();
  if (clean === '') return name;
  const letters = [...clean];
  return `${name} - ${letters.length > MAX ? `${letters.slice(0, MAX - 1).join('')}…` : clean}`;
}
