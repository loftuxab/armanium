import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { I18nProvider as AriaI18nProvider } from 'react-aria-components';
import { custom } from '../../custom';
import type { CustomMessages } from '../extensions';
import { setApiLanguage } from '../api/client';
import { getConfig } from '../config/config';
import { readStored, writeStored } from '../storage';
import { en, type Messages } from './en';
import { LANGUAGE_NAMES, matchLanguage, type Language } from './languages';
import { ptBR } from './pt-BR';
import { sv } from './sv';

export { LANGUAGE_NAMES, type Language };

/** A core text's key, or one a fork adds to `CustomMessages` (src/core/extensions.ts). */
export type MessageKey = keyof Messages | keyof CustomMessages;

/** The texts of one language: core's (complete), with the fork's overrides and own keys (any may be missing). */
export type Dictionary = Partial<Record<MessageKey, string>>;

let dictionaries: Record<Language, Dictionary> | undefined;

// Built on first use, not when the module is evaluated: src/custom may import core modules that import this one,
// and then `custom` is not defined yet while this module is evaluated (an import cycle, issue 18).
function all(): Record<Language, Dictionary> {
  return (dictionaries ??= {
    en: { ...en, ...custom.messages.en },
    sv: { ...sv, ...custom.messages.sv },
    'pt-BR': { ...ptBR, ...custom.messages['pt-BR'] },
  });
}

export type Translate = (key: MessageKey, vars?: Record<string, string>) => string;

const fill = (text: string, vars?: Record<string, string>) => text.replace(/\{(\w+)\}/g, (match, name: string) => vars?.[name] ?? match);

const warned = new Set<string>();

// Own strings only: a key named like an Object.prototype member (`toString`) or a value that is not a string is missing.
const textIn = (dict: Dictionary, key: string): string | undefined => {
  const text: unknown = Object.hasOwn(dict, key) ? dict[key as MessageKey] : undefined;
  return typeof text === 'string' ? text : undefined;
};

/**
 * The text of `key` in `language`, else the English text, else the key itself, with `{name}` placeholders filled in.
 * Only a fork's own key can be missing (core's languages are complete); the development server warns once for each.
 */
export function translateIn(dicts: Record<Language, Dictionary>, language: Language, key: MessageKey, vars?: Record<string, string>): string {
  const own = textIn(dicts[language], key);
  const text = own ?? textIn(dicts.en, key);
  if (own === undefined && import.meta.env.DEV && !warned.has(`${language} ${key}`)) {
    warned.add(`${language} ${key}`);
    console.warn(`Text "${key}" is missing in ${language}: ${text === undefined ? 'the key' : 'the English text'} is shown.`);
  }
  return fill(text ?? key, vars);
}

// The language in use, for `translateNow`.
let current: Language | null = null;

/** The translator of the language current now, for what ends after the component that started it has gone. */
export const translateNow: Translate = (key, vars) => translateIn(all(), current ?? initialLanguage(), key, vars);

interface I18nState {
  language: Language;
  languages: Language[];
  setLanguage: (language: Language) => void;
  t: Translate;
}

const I18nContext = createContext<I18nState | null>(null);

function initialLanguage(): Language {
  const { languages, defaultLanguage } = getConfig();
  const stored = readStored('language') as Language | null;
  if (stored && languages.includes(stored)) return stored;
  // No (valid) choice yet: the browser's preferences decide. Not stored, so only an explicit choice sticks.
  const preferred = navigator.languages?.length ? navigator.languages : [navigator.language];
  return matchLanguage(preferred, languages) ?? defaultLanguage;
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [language, setLanguageState] = useState<Language>(() => {
    const initial = initialLanguage();
    // Must happen before any child effect issues an API call (child effects run before this
    // provider's own effects), so it cannot live in useEffect.
    setApiLanguage(initial);
    current = initial;
    return initial;
  });

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const setLanguage = useCallback((next: Language) => {
    writeStored('language', next);
    setApiLanguage(next);
    current = next;
    // The server localises what it returns (titles, descriptions, search matching), so nothing
    // fetched in the other language may be shown: drop all data, refetch what is on screen.
    void queryClient.resetQueries();
    setLanguageState(next);
  }, [queryClient]);

  const value = useMemo<I18nState>(() => {
    return {
      language,
      languages: getConfig().languages,
      setLanguage,
      t: (key, vars) => translateIn(all(), language, key, vars),
    };
  }, [language, setLanguage]);

  // react-aria's own texts (e.g. the "Select" checkboxes of lists) follow the UI language, not the browser's.
  return (
    <I18nContext.Provider value={value}>
      <AriaI18nProvider locale={language}>{children}</AriaI18nProvider>
    </I18nContext.Provider>
  );
}

function useI18n(): I18nState {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useT/useLanguage must be used inside I18nProvider');
  return ctx;
}

export const useT = (): Translate => useI18n().t;

export function useLanguage() {
  const { language, languages, setLanguage } = useI18n();
  return { language, languages, setLanguage };
}
