/**
 * Token bucket for renderer-to-agent messages. Generated components share the
 * A2UI surface and can dispatch events programmatically; without a bound, a
 * timer loop can start an agent turn per event. The bucket keeps normal
 * interaction responsive (a small burst) while limiting sustained spam.
 */
export class A2uiEventLimiter {
  private tokens: number;
  private last: number;

  constructor(
    private readonly capacity = 5,
    private readonly refillMs = 500,
    private readonly now: () => number = Date.now,
  ) {
    this.tokens = capacity;
    this.last = now();
  }

  /** Consume one token, or return false when the surface is over budget. */
  take(): boolean {
    const now = this.now();
    if (now > this.last) {
      this.tokens = Math.min(this.capacity, this.tokens + (now - this.last) / this.refillMs);
      this.last = now;
    }
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
