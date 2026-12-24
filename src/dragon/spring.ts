/** A value drawn to its goal like a weight on a spring: it never jumps, and its speed never jumps either. */
export class Spring {
  value = 0;
  speed = 0;

  /** rate is how quickly it gets there, per second. Damping below 1 swings past the goal and back. */
  constructor(private readonly rate: number, private readonly damping = 1) {}

  toward(goal: number, dt: number, rate = this.rate): number {
    const steps = Math.max(1, Math.ceil((dt * rate) / 0.2));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.speed += ((goal - this.value) * rate - 2 * this.damping * this.speed) * rate * h;
      this.value += this.speed * h;
    }
    return this.value;
  }

  /** Start at rest somewhere. */
  settle(value: number): void {
    this.value = value;
    this.speed = 0;
  }
}
