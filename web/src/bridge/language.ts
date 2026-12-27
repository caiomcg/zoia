import type { LanguageState } from '@desktop/shared/ipc';
import {
  isLanguagePreference,
  resolveLanguage,
  type Language,
  type LanguagePreference,
} from '../../../desktop/src/shared/i18n/core.ts';

export interface LanguageDeps {
  /** Where the choice is kept; null when the browser gives none (a private window). */
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  /** The browser's preferred languages, most wanted first. */
  locales(): readonly string[];
}

const KEY = 'zoia.language';

/**
 * Which language the page speaks. The choice lives in this browser only, as a
 * per-viewer convenience: a failing or missing store means "follow the
 * browser", never an error. `system` is the browser's own list.
 */
export function createLanguage(deps: LanguageDeps) {
  function read(): LanguagePreference {
    try {
      const saved = deps.storage?.getItem(KEY);
      return isLanguagePreference(saved) ? saved : 'system';
    } catch {
      return 'system';
    }
  }

  let preference = read();

  const current = (): Language => resolveLanguage(preference, deps.locales());
  const state = (): LanguageState => ({
    preference,
    language: current(),
    system: resolveLanguage('system', deps.locales()),
  });

  return {
    current,
    api: {
      get: async () => state(),
      set: async (next: unknown) => {
        if (isLanguagePreference(next)) {
          preference = next;
          try {
            deps.storage?.setItem(KEY, next);
          } catch {
            // Remembering is a convenience; the choice still applies this session.
          }
        }
        return state();
      },
    },
  };
}
