import { MathUtils } from 'three/webgpu';
import { blend, type Mood } from './moods';

/** A part of the world with weather of its own. */
export interface Region {
  mood: Mood;
  centre: [number, number];
  altitude: [number, number];
}

/** The sun circles all day long without setting, as it does this far north: its middle height, and how far it rises and sinks from there, in degrees. */
const MIDDLE = 17, SWING = 14;
/** Seconds the sun takes to go all the way round. */
const DAY = 3600;
/** Metres over which one region's weather gives way to the next. */
const REACH = 1000;
/** Seconds the weather takes to answer when a place changes suddenly. */
const LAG = 3.5;

/** A wave that never quite repeats, -1..1. */
const wander = (t: number, seconds: number) => Math.sin((t / seconds) * 2 * Math.PI) * 0.6 + Math.sin((t / seconds) * 2 * Math.PI * 1.618 + 2.1) * 0.4;

/** The light and weather over time: the sun's round, what each region brings, clouds that cross the sun, and what the story asks for. */
export class Weather {
  mood: Mood;
  /** Where the sun stands: radians from +z towards +x. */
  heading: number;
  private readonly start: { angle: number; heading: number; clock: number };
  private story?: { mood: Mood; from?: Mood; share: number; wanted: number; speed: number };

  /** Begins as the given mood, with the sun where it stands now and about to sink. */
  constructor(private readonly regions: Region[], mood: Mood, heading: number, private clock = 0) {
    this.mood = { ...mood };
    this.heading = heading;
    this.start = { angle: Math.acos(MathUtils.clamp((mood.height - MIDDLE) / SWING, -1, 1)), heading, clock };
  }

  /** A scene takes over the light. Its mood holds until release, sun height included. One scene's light melts into the next one's. */
  take(mood: Mood, seconds: number): void {
    this.story = { mood, from: this.told, share: 0, wanted: 1, speed: 1 / Math.max(seconds, 0.01) };
  }

  release(seconds: number): void {
    if (this.story) this.story = { mood: this.now, share: 1, wanted: 0, speed: 1 / Math.max(seconds, 0.01) };
  }

  /** The weather that belongs to a place, before time does anything to it. */
  over(x: number, y: number, z: number): Mood {
    let sum = 0, out: Mood | undefined;
    for (const { mood, centre, altitude } of this.regions) {
      const aside = Math.hypot(x - centre[0], z - centre[1]), above = Math.max(altitude[0] - y, y - altitude[1], 0);
      const weight = Math.exp(-((aside / REACH) ** 2) - ((above / REACH) ** 2) * 1.5) + 1e-9;
      sum += weight;
      out = out ? blend(out, mood, weight / sum) : mood;
    }
    return { ...out! };
  }

  update(x: number, y: number, z: number, clock: number): void {
    const dt = Math.max(clock - this.clock, 0);
    this.clock = clock;
    const turned = ((clock - this.start.clock) / DAY) * 2 * Math.PI;
    this.heading = this.start.heading + turned;

    const wanted = this.over(x, y, z);
    // A bank of cloud slides over the sun now and then, more often where the sky is full
    const crossing = MathUtils.smoothstep(wander(clock, 97), 0.62 - wanted.cover * 0.5, 1);
    wanted.veil = Math.min(wanted.veil + crossing * 0.55 * wanted.cover, 0.85);
    wanted.mist *= 1 + 0.4 * wander(clock + 40, 173);
    wanted.swell = MathUtils.clamp(wanted.swell + 0.12 * wander(clock, 211), 0, 1);
    const kept = Math.exp(-dt / LAG);
    this.mood = blend(wanted, this.mood, kept);
    this.mood.height = MIDDLE + SWING * Math.cos(this.start.angle + turned);

    const { story } = this;
    if (!story) return;
    story.share = MathUtils.clamp(story.share + Math.sign(story.wanted - story.share) * dt * story.speed, 0, 1);
    this.told = blend(story.from ?? this.mood, story.mood, MathUtils.smootherstep(story.share, 0, 1));
    if (story.share === 0 && story.wanted === 0) this.story = this.told = undefined;
  }

  private told?: Mood;
  /** What to light the world with now. */
  get now(): Mood {
    return this.told ?? this.mood;
  }
}
