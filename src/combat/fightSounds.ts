import { audio, type Lasting } from '../audio';
import type { Vec3 } from '../physics/flightModel';
import type { Fight } from './fight';

/**
 * What a fight in the air sounds like apart from voices: spat embers, the long breath, bursting fire, bodies and claws that meet, and
 * timber that burns. It reads the news of the fight and changes nothing.
 */
export class FightSounds {
  private breath?: Lasting | undefined;
  private readonly fires = new Map<Vec3, { sound: Lasting; until: number }>();

  hear(fight: Fight, burning: ReadonlyMap<Vec3, unknown>, dt: number): void {
    for (const { kind, at, strength = 0.5 } of fight.news) {
      if (kind === 'bolt') audio.play('ember', at);
      else if (kind === 'spent') audio.play('fire_burst', at);
      else if (kind === 'hit') audio.play('strike', at, { gain: 0.6 + strength * 0.6 });
      else if (kind === 'bump') {
        audio.play('strike', at, { gain: 1.3, speed: 0.85 });
        audio.play('claws_small', at, { gain: 6, speed: 0.45, delay: 0.08 });
      }
    }
    const who = [fight.vael, ...fight.rivals].find((f) => f.blowing && !f.tempest);
    if (who) {
      this.breath ??= audio.loop('fire_breath', who.mouth);
      this.breath.move(who.mouth);
    } else {
      this.breath?.stop(0.35);
      this.breath = undefined;
    }
    for (const place of burning.keys()) {
      const fire = this.fires.get(place);
      if (!fire) {
        audio.play('fire_burst', place, { speed: 0.8 });
        audio.play('timber_fall', place, { delay: 0.5 });
        this.fires.set(place, { sound: audio.loop('timber_burn', place), until: 6 + Math.random() * 7 });
      } else if ((fire.until -= dt) < 0) {
        fire.until = 7 + Math.random() * 9;
        audio.play('timber_fall', place, { gain: 0.7 });
      }
    }
  }

  end(): void {
    this.breath?.stop(0.2);
    this.breath = undefined;
    for (const { sound } of this.fires.values()) sound.stop(1);
    this.fires.clear();
  }
}
