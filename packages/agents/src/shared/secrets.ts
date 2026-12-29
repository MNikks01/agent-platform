const TEST_FILE = /(^|\/)(tests?|specs?|__tests__)\/|(^|\/)test_[^/]*$|[._-](test|spec)\.[^/]+$/i;
export const isTestFile = (path: string) => TEST_FILE.test(path);

/** Stands in for a secret in what the model reads. */
export const HIDDEN = '[hidden: looks like a secret]';

const SECRETS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, HIDDEN],
  // A line of a key whose first line is out of sight, also behind the file name of a search result.
  [/^((?:[^\s:]+:\d+:)?[+ -]?)[A-Za-z0-9+/]{60,76}={0,2}$/gm, `$1${HIDDEN}`],
  [/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, HIDDEN],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, HIDDEN],
  [/\bAIza[\w-]{35}/g, HIDDEN],
  [
    /\b(?:sk|pk|rk|ghp|gho|ghs|ghu|github_pat|glpat|npm|xox[abprs])[-_](?=[\w-]*\d)[\w-]{16,}/g,
    HIDDEN,
  ],
  // Not a template such as `postgres://${user}:${password}@host`.
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@'"`]*:)[^\s@/${}<>'"`]+@/gi, `$1${HIDDEN}@`],
  // A quoted value under a telling name. It needs a digit or a symbol, so that code which only
  // mentions passwords (`type: 'password'`) stays readable.
  [
    /((?:password|passwd|pwd|secret|token|credentials?|(?:api|access|secret|private|encryption|signing)[-_]?key)["'\]]*(?:\s*:\s*\w+)?\s*(?:=>|[:=])\s*)(["'])(?=[^"'\s]*[\d!@#$%^&*+=])[^"'\s]{8,}(?:\2|$)/gim,
    `$1$2${HIDDEN}$2`,
  ],
  // NAME=value, as in .env files. `$NAME` and `$(command)` hold no secret themselves.
  [
    /(\b[A-Z0-9_]*(?:PASSWORD|PASSWD|SECRET|TOKEN|KEY|CREDENTIALS?)[A-Z0-9_]*=)(?!\$|\[hidden)["']?[^\s"'$]{6,}["']?/g,
    `$1${HIDDEN}`,
  ],
];

/**
 * Hides what looks like a credential in source code. Stricter than the filter for log lines, because
 * the model has to edit what it reads. A safety net, not a guarantee: a secret without a telling name
 * or shape stays.
 */
export const hideSecrets = (code: string) =>
  SECRETS.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), code);
