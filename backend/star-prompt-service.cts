import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import {
  FARMING_GITHUB_REPO,
  FARMING_GITHUB_URL,
  STAR_PROMPT_BACKOFF_DAYS,
  STAR_PROMPT_DAY_MS,
  STAR_PROMPT_DECLINE_OFFER_AFTER_CLOSES,
  STAR_PROMPT_INITIAL_THRESHOLD,
  STAR_PROMPT_MAX_APPEARANCES,
  type StarPromptMode,
  type StarPromptStarResult,
  type StarPromptStatus,
} from '../shared/star-prompt.js';
import { atomicWriteJson } from './atomic-json-store.cjs';
import * as storageLayout from './storage-layout.cjs';

const GH_COMMAND_TIMEOUT_MS = 8_000;
const PROBE_CACHE_TTL_MS = 10 * 60_000;
const PROBE_FAILURE_CACHE_TTL_MS = 60_000;
const MAX_SEEN_TURN_KEYS = 500;

export type GhStarProbeResult = 'starred' | 'not_starred' | 'unavailable';

export interface StarPromptGhRunner {
  checkStarred(repo: string): Promise<GhStarProbeResult>;
  starRepo(repo: string): Promise<boolean>;
}

/**
 * `starred` mirrors GitHub and may be reconciled either way; `declined` and
 * `accepted` record the user's own actions and are never cleared by starring or
 * unstarring.
 */
interface PersistedStarPromptState {
  completedTurns: number;
  declined: boolean;
  deferredUntil: number | null;
  dismissCount: number;
  /** The user followed the invitation (or opened GitHub from the daisy); invitations have done their job. */
  accepted: boolean;
  lastTurnAt: number | null;
  starred: boolean;
  updatedAt: number;
  version: 2;
}

export interface StarPromptServiceOptions {
  allowInTest?: boolean;
  configDir: string;
  env?: NodeJS.ProcessEnv;
  ghRunner?: StarPromptGhRunner;
  now?: () => number;
  repo?: string;
}

function execFileAsync(
  command: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      [...args],
      {
        encoding: 'utf8',
        maxBuffer: 256 * 1024,
        timeout: timeoutMs,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error) {
          const enriched = error as Error & { stdout?: string; stderr?: string };
          enriched.stdout = typeof stdout === 'string' ? stdout : '';
          enriched.stderr = typeof stderr === 'string' ? stderr : '';
          reject(enriched);
          return;
        }
        resolve({
          stdout: typeof stdout === 'string' ? stdout : '',
          stderr: typeof stderr === 'string' ? stderr : '',
        });
      },
    );
  });
}

function createDefaultGhRunner(): StarPromptGhRunner {
  return {
    async checkStarred(repo: string): Promise<GhStarProbeResult> {
      try {
        const { stdout, stderr } = await execFileAsync(
          'gh',
          ['api', '--include', `user/starred/${repo}`],
          GH_COMMAND_TIMEOUT_MS,
        );
        const combined = `${stdout}\n${stderr}`;
        if (/HTTP\/\S+\s+(?:200|204)\b/.test(combined)) {
          return 'starred';
        }
        return 'unavailable';
      } catch (caught) {
        const err = caught as { code?: unknown; message?: unknown; stdout?: unknown; stderr?: unknown };
        if (err && err.code === 'ENOENT') return 'unavailable';
        const combined = `${String(err?.stdout ?? '')}\n${String(err?.stderr ?? '')}\n${String(err?.message ?? '')}`;
        if (/\bHTTP\s+404\b|HTTP\/\S+\s+404\b/.test(combined)) {
          return 'not_starred';
        }
        return 'unavailable';
      }
    },
    async starRepo(repo: string): Promise<boolean> {
      try {
        await execFileAsync(
          'gh',
          ['api', '-X', 'PUT', `user/starred/${repo}`],
          GH_COMMAND_TIMEOUT_MS,
        );
        return true;
      } catch {
        return false;
      }
    },
  };
}

function finiteNonNegativeInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}

function finiteTimestampOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : null;
}

function defaultState(now: number): PersistedStarPromptState {
  return {
    version: 2,
    completedTurns: 0,
    declined: false,
    deferredUntil: null,
    accepted: false,
    dismissCount: 0,
    lastTurnAt: null,
    starred: false,
    updatedAt: now,
  };
}

/** Version 1 doubled a turn step on every close; recover the close count from it. */
function closesFromLegacyStep(nextStep: unknown): number {
  if (typeof nextStep !== 'number' || !Number.isFinite(nextStep) || nextStep <= STAR_PROMPT_INITIAL_THRESHOLD) return 0;
  return clampInt(Math.round(Math.log2(nextStep / STAR_PROMPT_INITIAL_THRESHOLD)), 0, STAR_PROMPT_MAX_APPEARANCES - 1);
}

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function readPersistedState(filePath: string, now: number): PersistedStarPromptState {
  try {
    if (!fs.existsSync(filePath)) return defaultState(now);
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') return defaultState(now);
    const legacy = raw.version !== 2;
    const starred = legacy ? raw.outcome === 'starred' : raw.starred === true;
    const declined = legacy ? raw.outcome === 'dismissed_forever' : raw.declined === true;
    const dismissCount = legacy
      ? closesFromLegacyStep(raw.nextStep)
      : clampInt(finiteNonNegativeInt(raw.dismissCount, 0), 0, STAR_PROMPT_MAX_APPEARANCES);
    return {
      version: 2,
      completedTurns: finiteNonNegativeInt(raw.completedTurns, 0),
      declined,
      deferredUntil: finiteTimestampOrNull(raw.deferredUntil),
      dismissCount,
      accepted: !legacy && raw.accepted === true,
      lastTurnAt: legacy ? null : finiteTimestampOrNull(raw.lastTurnAt),
      starred,
      updatedAt: finiteTimestampOrNull(raw.updatedAt) ?? now,
    };
  } catch {
    return defaultState(now);
  }
}

class StarPromptService extends EventEmitter {
  readonly #stateFile: string;
  readonly #repo: string;
  readonly #repoUrl: string;
  readonly #now: () => number;
  readonly #env: NodeJS.ProcessEnv;
  readonly #allowInTest: boolean;
  readonly #ghRunner: StarPromptGhRunner;
  #state: PersistedStarPromptState;
  readonly #seenTurnKeys = new Set<string>();
  #cachedProbe: { value: GhStarProbeResult; expiresAt: number } | null = null;
  #inFlightProbe: Promise<GhStarProbeResult> | null = null;
  #probeGeneration = 0;
  #inFlightStar: Promise<StarPromptStarResult> | null = null;

  constructor(options: StarPromptServiceOptions) {
    super();
    this.#stateFile = storageLayout.starPromptStateFile(options.configDir);
    this.#repo = options.repo || FARMING_GITHUB_REPO;
    this.#repoUrl = options.repo ? `https://github.com/${options.repo}` : FARMING_GITHUB_URL;
    this.#now = options.now || (() => Date.now());
    this.#env = options.env || process.env;
    this.#allowInTest = options.allowInTest === true;
    this.#ghRunner = options.ghRunner || createDefaultGhRunner();
    this.#state = readPersistedState(this.#stateFile, this.#now());
  }

  #isPromptDisabledByEnv(): boolean {
    if (this.#env.FARMING_STAR_PROMPT_DISABLED === '1') return true;
    if (!this.#allowInTest && this.#env.NODE_ENV === 'test' && this.#env.FARMING_STAR_PROMPT_ENABLE_IN_TEST !== '1') {
      return true;
    }
    return false;
  }

  #isGhProbeBlockedByEnv(): boolean {
    if (this.#env.FARMING_STAR_PROMPT_DISABLED === '1') return true;
    if (!this.#allowInTest && this.#env.NODE_ENV === 'test' && this.#env.FARMING_STAR_PROMPT_ENABLE_IN_TEST !== '1') {
      return true;
    }
    return false;
  }

  /**
   * First invitation: after the initial completed-turn threshold. Later invitations:
   * only once the backoff has elapsed *and* a new turn has completed since, so the
   * prompt follows fresh value instead of greeting a cold page load.
   */
  #meetsTurnEligibility(now: number): boolean {
    if (this.#isPromptDisabledByEnv()) return false;
    const s = this.#state;
    if (s.starred || s.declined || s.accepted || s.dismissCount >= STAR_PROMPT_MAX_APPEARANCES) return false;
    if (s.completedTurns < STAR_PROMPT_INITIAL_THRESHOLD) return false;
    if (s.deferredUntil === null) return true;
    return now >= s.deferredUntil && s.lastTurnAt !== null && s.lastTurnAt >= s.deferredUntil;
  }

  #outcome(): StarPromptStatus['outcome'] {
    if (this.#state.starred) return 'starred';
    if (this.#state.declined) return 'dismissed_forever';
    return 'pending';
  }

  #persist(): void {
    this.#state.updatedAt = this.#now();
    try {
      atomicWriteJson(this.#stateFile, this.#state);
    } catch {
      // Persistence failure must never interrupt Agent supervision.
    }
  }

  #rememberTurnKey(turnKey: string): boolean {
    if (this.#seenTurnKeys.has(turnKey)) return false;
    if (this.#seenTurnKeys.size >= MAX_SEEN_TURN_KEYS) {
      const oldest = this.#seenTurnKeys.values().next().value;
      if (oldest !== undefined) this.#seenTurnKeys.delete(oldest);
    }
    this.#seenTurnKeys.add(turnKey);
    return true;
  }

  #resolveMode(probe: GhStarProbeResult | null): StarPromptMode {
    return probe === 'not_starred' ? 'gh' : 'web';
  }

  #buildStatus(options: {
    now: number;
    probe: GhStarProbeResult | null;
    probed: boolean;
    readOnly: boolean;
  }): StarPromptStatus {
    const eligible = !options.readOnly
      && this.#meetsTurnEligibility(options.now)
      && options.probe !== 'starred';
    return {
      canDecline: this.#state.dismissCount >= STAR_PROMPT_DECLINE_OFFER_AFTER_CLOSES,
      completedTurns: this.#state.completedTurns,
      deferredUntil: this.#state.deferredUntil,
      dismissCount: this.#state.dismissCount,
      eligible,
      mode: options.readOnly ? 'web' : this.#resolveMode(options.probe),
      nextThreshold: STAR_PROMPT_INITIAL_THRESHOLD,
      outcome: this.#outcome(),
      probed: options.probed,
      readOnly: options.readOnly,
      repoUrl: this.#repoUrl,
    };
  }

  async #probeGhStarred(forceRefresh = false): Promise<GhStarProbeResult> {
    if (!forceRefresh && this.#state.starred) return 'starred';
    if (this.#isGhProbeBlockedByEnv()) {
      return this.#state.starred ? 'starred' : 'unavailable';
    }

    const now = this.#now();
    if (!forceRefresh && this.#cachedProbe && this.#cachedProbe.expiresAt > now) {
      return this.#cachedProbe.value;
    }

    if (!forceRefresh && this.#inFlightProbe) return this.#inFlightProbe;

    // A fresh About read supersedes older reads, just as a settled star does.
    const generation = ++this.#probeGeneration;
    const probePromise: Promise<GhStarProbeResult> = this.#ghRunner.checkStarred(this.#repo)
      .catch((): GhStarProbeResult => 'unavailable')
      .then((result) => {
        if (this.#probeGeneration !== generation) {
          if (this.#inFlightProbe && this.#inFlightProbe !== probePromise) return this.#inFlightProbe;
          return this.#cachedProbe?.value ?? 'unavailable';
        }
        const ttl = result === 'unavailable' ? PROBE_FAILURE_CACHE_TTL_MS : PROBE_CACHE_TTL_MS;
        this.#cachedProbe = {
          value: result,
          expiresAt: this.#now() + ttl,
        };
        if (result === 'starred' && !this.#state.starred) {
          this.#state = { ...this.#state, starred: true };
          this.#persist();
        } else if (result === 'not_starred' && this.#state.starred) {
          // Unstarred on GitHub: mirror it, but keep the user's own decline and backoff.
          this.#state = { ...this.#state, starred: false };
          this.#persist();
        }
        return result;
      })
      .finally(() => {
        if (this.#inFlightProbe === probePromise) {
          this.#inFlightProbe = null;
        }
      });

    this.#inFlightProbe = probePromise;
    return probePromise;
  }

  recordCompletedTurn(turnKey: string): boolean {
    if (!turnKey || !this.#rememberTurnKey(turnKey)) return false;
    const now = this.#now();
    const wasEligible = this.#meetsTurnEligibility(now);
    this.#state = {
      ...this.#state,
      completedTurns: this.#state.completedTurns + 1,
      lastTurnAt: now,
    };
    this.#persist();
    const isNowEligible = this.#meetsTurnEligibility(now);
    if (!wasEligible && isNowEligible) {
      this.emit('eligible', {
        completedTurns: this.#state.completedTurns,
        dismissCount: this.#state.dismissCount,
      });
    }
    return true;
  }

  async getStatus(options: { probe?: boolean; readOnly?: boolean } = {}): Promise<StarPromptStatus> {
    const readOnly = options.readOnly === true;
    const now = this.#now();
    if (readOnly) {
      return this.#buildStatus({ now, probe: null, probed: false, readOnly: true });
    }

    const explicitProbe = options.probe === true;
    const shouldProbe = explicitProbe || this.#meetsTurnEligibility(now);
    if (!shouldProbe) {
      const cached = this.#cachedProbe && this.#cachedProbe.expiresAt > now
        ? this.#cachedProbe.value
        : null;
      return this.#buildStatus({ now, probe: cached, probed: cached !== null, readOnly: false });
    }

    const probe = await this.#probeGhStarred(explicitProbe);
    return this.#buildStatus({ now: this.#now(), probe, probed: true, readOnly: false });
  }

  async starWithGh(): Promise<StarPromptStarResult> {
    if (this.#inFlightStar) return this.#inFlightStar;

    const run = (async (): Promise<StarPromptStarResult> => {
      const now = this.#now();
      if (this.#state.starred) {
        return {
          ok: true,
          mode: 'gh',
          starred: true,
          repoUrl: this.#repoUrl,
          status: this.#buildStatus({ now, probe: 'starred', probed: true, readOnly: false }),
        };
      }

      if (this.#isGhProbeBlockedByEnv()) {
        return {
          ok: false,
          mode: 'web',
          starred: false,
          repoUrl: this.#repoUrl,
          status: this.#buildStatus({ now, probe: 'unavailable', probed: true, readOnly: false }),
        };
      }

      const starred = await this.#ghRunner.starRepo(this.#repo).catch(() => false);
      this.#probeGeneration += 1;
      const settledAt = this.#now();
      if (starred) {
        this.#cachedProbe = { value: 'starred', expiresAt: settledAt + PROBE_CACHE_TTL_MS };
        this.#state = { ...this.#state, starred: true };
        this.#persist();
        return {
          ok: true,
          mode: 'gh',
          starred: true,
          repoUrl: this.#repoUrl,
          status: this.#buildStatus({ now: settledAt, probe: 'starred', probed: true, readOnly: false }),
        };
      }

      this.#cachedProbe = { value: 'unavailable', expiresAt: settledAt + PROBE_FAILURE_CACHE_TTL_MS };
      return {
        ok: false,
        mode: 'web',
        starred: false,
        repoUrl: this.#repoUrl,
        status: this.#buildStatus({ now: settledAt, probe: 'unavailable', probed: true, readOnly: false }),
      };
    })().finally(() => {
      if (this.#inFlightStar === run) {
        this.#inFlightStar = null;
      }
    });

    this.#inFlightStar = run;
    return run;
  }

  #cachedStatus(now: number): StarPromptStatus {
    const cached = this.#cachedProbe && this.#cachedProbe.expiresAt > now ? this.#cachedProbe.value : null;
    return this.#buildStatus({ now, probe: cached, probed: cached !== null, readOnly: false });
  }

  /** Closing the invitation: back off 2 → 7 → 30 days; the final close ends the invitations. */
  defer(): StarPromptStatus {
    const now = this.#now();
    const s = this.#state;
    if (!s.starred && !s.declined && s.dismissCount < STAR_PROMPT_MAX_APPEARANCES) {
      const dismissCount = s.dismissCount + 1;
      const backoffDays = STAR_PROMPT_BACKOFF_DAYS[dismissCount - 1];
      this.#state = {
        ...s,
        dismissCount,
        declined: backoffDays === undefined,
        deferredUntil: backoffDays === undefined ? null : now + backoffDays * STAR_PROMPT_DAY_MS,
      };
      this.#persist();
    }
    return this.#cachedStatus(now);
  }

  /**
   * The user followed the invitation into About, or opened GitHub from the daisy.
   * Neither proves a star, so the outcome stays `pending`, but asking again would
   * only nag someone who has already acted: automatic invitations end. The About
   * daisy remains available.
   */
  accept(): StarPromptStatus {
    const now = this.#now();
    if (!this.#state.accepted) {
      this.#state = { ...this.#state, accepted: true, deferredUntil: null };
      this.#persist();
    }
    return this.#cachedStatus(now);
  }

  /** "No thanks": the user's own choice; starring or unstarring later never revives prompts. */
  decline(): StarPromptStatus {
    const now = this.#now();
    if (!this.#state.declined) {
      this.#state = { ...this.#state, declined: true, deferredUntil: null };
      this.#persist();
    }
    return this.#cachedStatus(now);
  }
}

export {
  GH_COMMAND_TIMEOUT_MS,
  PROBE_CACHE_TTL_MS,
  PROBE_FAILURE_CACHE_TTL_MS,
  StarPromptService,
  createDefaultGhRunner,
};
