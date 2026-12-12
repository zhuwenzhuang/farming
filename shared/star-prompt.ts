export const FARMING_GITHUB_REPO = 'zhuwenzhuang/farming';
export const FARMING_GITHUB_URL = `https://github.com/${FARMING_GITHUB_REPO}`;

/** Completed real Agent turns before the first invitation. */
export const STAR_PROMPT_INITIAL_THRESHOLD = 5;
/** Cooldown after the 1st, 2nd and 3rd close. */
export const STAR_PROMPT_BACKOFF_DAYS = [2, 7, 30] as const;
/** The invitation is shown at most this many times; the last close ends it. */
export const STAR_PROMPT_MAX_APPEARANCES = STAR_PROMPT_BACKOFF_DAYS.length + 1;
/** "No thanks" is offered from the 3rd appearance onward. */
export const STAR_PROMPT_DECLINE_OFFER_AFTER_CLOSES = 2;
export const STAR_PROMPT_DAY_MS = 24 * 60 * 60 * 1000;

export type StarPromptMode = 'gh' | 'web';
export type StarPromptOutcome = 'pending' | 'starred' | 'dismissed_forever';

export interface StarPromptStatus {
  canDecline: boolean;
  completedTurns: number;
  deferredUntil: number | null;
  dismissCount: number;
  eligible: boolean;
  mode: StarPromptMode;
  nextThreshold: number;
  outcome: StarPromptOutcome;
  probed: boolean;
  readOnly: boolean;
  repoUrl: string;
}

export interface StarPromptStarResult {
  mode: StarPromptMode;
  ok: boolean;
  repoUrl: string;
  starred: boolean;
  status: StarPromptStatus;
}
