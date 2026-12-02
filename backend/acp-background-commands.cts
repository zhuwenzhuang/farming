import type { AcpEntry } from './acp-session-state.cjs';

type StopReason = 'end_turn' | 'cancelled';
const COMMAND_SILENCE_MS = 30 * 60_000;
const REPLY_SILENCE_MS = 2 * 60_000;
const WAKE_SETTLE_MS = 3_000;

/** The provider RPC returned while commands owned by this turn were still running. */
export class AcpBackgroundCommands {
  private readonly running: Set<string>;
  private readonly followupTools = new Set<string>();
  private sawReply = false;
  private replyEnded = false;
  private closed = false;
  private revision = 0;
  private readonly pendingWake?: () => Promise<boolean>;
  private readonly hasActiveWork?: () => Promise<boolean>;
  private timer?: NodeJS.Timeout;
  private resolve!: (reason: StopReason) => void;
  private reject!: (error: Error) => void;
  readonly completion = new Promise<StopReason>((resolve, reject) => {
    this.resolve = resolve;
    this.reject = reject;
  });

  private readonly needsReply: boolean;
  private readonly awaitingInput: () => boolean;

  constructor(
    entries: AcpEntry[],
    needsReply: boolean,
    awaitingInput: () => boolean,
    pendingWake?: () => Promise<boolean>,
    hasActiveWork?: () => Promise<boolean>,
  ) {
    this.pendingWake = pendingWake;
    this.hasActiveWork = hasActiveWork;
    this.needsReply = needsReply;
    this.awaitingInput = awaitingInput;
    this.running = new Set(entries.map(entry => String(entry.id)));
    this.arm();
  }

  get commandIds(): Iterable<string> { return this.running.values(); }

  get count() { return this.running.size; }

  get hasOpenWork() { return this.count > 0 || this.followupTools.size > 0; }

  async needsHold() {
    const revision = this.revision;
    return this.hasOpenWork || Boolean(await this.pendingWake?.()) || revision !== this.revision;
  }

  private arm() {
    clearTimeout(this.timer);
    if (this.closed) return;
    const ready = !this.hasOpenWork && (!this.needsReply || this.replyEnded);
    const revision = ++this.revision;
    this.timer = setTimeout(async () => {
      if (this.awaitingInput()) { this.arm(); return; }
      if (ready) {
        let pending: boolean | undefined;
        try { pending = await this.pendingWake?.(); }
        catch (error) {
          if (!this.closed && this.revision === revision) this.reject(error instanceof Error ? error : new Error(String(error)));
          return;
        }
        if (this.closed || this.revision !== revision) return;
        if (pending) { this.replyEnded = this.sawReply = false; this.arm(); }
        else this.resolve('end_turn');
      } else {
        if (this.hasActiveWork) {
          let active = false;
          try { active = await this.hasActiveWork(); }
          catch (error) {
            if (!this.closed && this.revision === revision) this.reject(error instanceof Error ? error : new Error(String(error)));
            return;
          }
          if (this.closed || this.revision !== revision) return;
          if (active) { this.arm(); return; }
        }
        this.reject(new Error(this.hasOpenWork
          ? 'Background command stopped reporting progress; its outcome is unknown'
          : 'Background commands ended without a confirmed follow-up reply'));
      }
    }, ready ? WAKE_SETTLE_MS : this.hasOpenWork ? COMMAND_SILENCE_MS : REPLY_SILENCE_MS);
    this.timer.unref();
  }

  observe(kind: string, entry: AcpEntry | undefined, owned: boolean, cancelling: boolean, followupTool = false) {
    if (this.closed) return;
    if (kind === 'tool_call' || kind === 'tool_call_update') {
      if (!entry) return;
      const id = String(entry.id);
      if (entry.status === 'in_progress' && owned) {
        this.followupTools.delete(id);
        this.running.add(id);
      }
      else if ((followupTool || this.followupTools.has(id)) && ['pending', 'in_progress'].includes(String(entry.status))) this.followupTools.add(id);
      else if (['completed', 'failed', 'cancelled'].includes(String(entry.status))) {
        if (!this.running.delete(id) && !this.followupTools.delete(id)) return;
      } else return;
      this.sawReply = this.replyEnded = false;
      if (cancelling && !this.hasOpenWork) this.resolve('cancelled');
    } else if (kind === 'agent_message_chunk' || kind === 'agent_thought_chunk') {
      if (!this.hasOpenWork) {
        this.replyEnded = false;
        if (kind === 'agent_message_chunk') this.sawReply = true;
      }
    } else if (kind === 'usage_update' && !this.hasOpenWork && this.sawReply) {
      this.replyEnded = true;
    } else return;
    this.arm();
  }

  release(id: string) {
    const command = this.running.delete(id);
    if (!this.followupTools.delete(id) && !command) return;
    this.arm();
  }

  promptEnded() {
    if (this.closed || this.hasOpenWork) return;
    this.sawReply = this.replyEnded = true;
    this.arm();
  }

  cancelled() { this.resolve('cancelled'); }
  close() { this.closed = true; clearTimeout(this.timer); }
}
