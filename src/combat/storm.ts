/** What the sky holds round Vael just now. */
export interface StormSky {
  /** 0..1: how deep inside a cloud. */
  cloud: number;
  /** 0..1: how much of a thunderstorm it is. A fair-weather cloud gives a little, too. */
  fierce: number;
}

export const STORM = {
  /** Charge per second in the heart of a thunderhead: with wings spread, and while drinking. */
  soak: 0.035, drink: 0.16,
  /** Lightning comes to a drinking Vael after so many seconds of it, and brings this much. */
  calls: 1.5, bolt: 0.2,
  /** Health and breath that come back per second of drinking. */
  heal: 0.11, breath: 0.6,
  /** Charge that Tempest-Fire needs to begin, and burns per second. */
  begins: 0.22, burns: 0.2,
} as const;

/** The storm that Vael carries. Pure numbers: filled in thunderclouds, spent as Tempest-Fire. */
export class StormCharge {
  /** Vael knows what they are. Before that nothing of this happens. */
  awake = false;
  charge = 0;
  /** 0..1, eased: how wide the wings are open to the storm. */
  open = 0;
  /** Drinking right now, and how much there is to drink here. */
  drinking = false;
  here = 0;
  /** Lightning has struck Vael in this step. */
  struck = false;
  /** The charge has just become enough for Tempest-Fire. */
  primed = false;
  private thirst = 0;

  /** hold: the player asks to drink. spread: 0 for folded wings, 1 for open ones. */
  update(hold: boolean, spread: number, sky: StormSky, dt: number): void {
    this.struck = this.primed = false;
    if (!this.awake) {
      this.open = this.charge = this.here = 0;
      this.drinking = false;
      return;
    }
    const before = this.charge;
    this.here = Math.min(1, sky.cloud * 1.8) * (0.12 + 0.88 * sky.fierce);
    this.open += ((hold ? 1 : 0) - this.open) * (1 - Math.exp(-dt * 6));
    this.drinking = hold && this.here > 0.06;
    this.charge += this.here * spread * (STORM.soak + (STORM.drink - STORM.soak) * this.open) * dt;
    if (this.drinking && sky.fierce > 0.5) {
      this.thirst += dt * (0.4 + 0.6 * this.here);
      if (this.thirst > STORM.calls) {
        this.thirst = 0;
        this.struck = true;
        this.charge += STORM.bolt;
      }
    } else this.thirst = Math.max(0, this.thirst - dt);
    this.charge = Math.min(1, this.charge);
    this.primed = before < STORM.begins * 2 && this.charge >= STORM.begins * 2;
  }

  /** Burn some of it. False when there is not enough: to begin takes more than to go on. */
  spend(dt: number, going: boolean): boolean {
    if (!this.awake || this.charge < (going ? 0.001 : STORM.begins)) return false;
    this.charge = Math.max(0, this.charge - STORM.burns * dt);
    return true;
  }
}
