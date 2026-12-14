import { decodeControlPointResponse } from '../../protocols/ftms';
import type { Clock } from '../../time/clock';

export class ControlPointError extends Error {
  override name = 'ControlPointError';
}

interface Pending {
  opCode: number;
  resolve: (result: number) => void;
  reject: (error: Error) => void;
  cancelTimeout: () => void;
}

/**
 * Serializes FTMS control point requests: FTMS allows only one outstanding procedure,
 * and each write is answered by a response indication (0x80, op code, result).
 */
export class ControlPointClient {
  private queue: Promise<unknown> = Promise.resolve();
  private pending: Pending | null = null;

  constructor(
    private readonly write: (bytes: Uint8Array) => Promise<void>,
    private readonly clock: Clock,
    private readonly timeoutMs: number,
  ) {}

  /** Sends a request and resolves with the FTMS result code. Rejects on timeout or write failure. */
  send(request: Uint8Array): Promise<number> {
    const run = () => this.sendNow(request);
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  handleIndication(view: DataView): void {
    const response = decodeControlPointResponse(view);
    if (!response || !this.pending || response.requestOpCode !== this.pending.opCode) return;
    const pending = this.pending;
    this.pending = null;
    pending.cancelTimeout();
    pending.resolve(response.result);
  }

  /** Fails the outstanding request (e.g. after a disconnect). */
  reset(reason = 'Connection reset'): void {
    const pending = this.pending;
    this.pending = null;
    pending?.cancelTimeout();
    pending?.reject(new ControlPointError(reason));
  }

  private sendNow(request: Uint8Array): Promise<number> {
    const opCode = request[0];
    if (opCode === undefined) return Promise.reject(new ControlPointError('Empty request'));
    return new Promise<number>((resolve, reject) => {
      const cancelTimeout = this.clock.after(this.timeoutMs, () => {
        if (this.pending?.opCode !== opCode) return;
        this.pending = null;
        reject(new ControlPointError(`No response to op code 0x${opCode.toString(16)} within ${this.timeoutMs} ms`));
      });
      this.pending = { opCode, resolve, reject, cancelTimeout };
      this.write(request).catch((error: unknown) => {
        if (this.pending?.opCode !== opCode) return;
        this.pending = null;
        cancelTimeout();
        reject(error instanceof Error ? error : new ControlPointError(String(error)));
      });
    });
  }
}
