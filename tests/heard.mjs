/** What must be heard while each scene of the story is played, by the names of the legs in story.play.mjs: effects and lasting sounds from src/audio/bank.ts, and music as mood:name. With a | either will do. */
export const HEARD = {
  hum: ['step_wood', 'murmur', 'glider_open', 'glider_canvas', 'step_moss', 'mood:calm_flight'],
  nest: ['step_moss', 'hook_throw', 'hook_catch', 'leather', 'mood:grotto'],
  defend: ['torch_burn', 'torch_whoosh', 'lynx_land', 'lynx_growl', 'lynx_snarl', 'lynx_yelp', 'lynx_hiss', 'lynx_climb', 'egg_crack', 'static', 'mood:tension', 'mood:fight', 'mood:null'],
  hatch: ['glade', 'egg_crack', 'static', 'egg_hatch', 'claws_small', 'munch', 'vael_hatchling_question', 'vael_hatchling_sneeze', 'vael_hatchling_joy', 'vael_hatchling_sigh', 'vael_hatchling_purr', 'mood:null', 'mood:grotto'],
  tithe: ['murmur', 'step_wood', 'mood:village_night'],
  catch: ['fish', 'glider_open', 'hook_throw', 'hook_catch', 'mood:calm_flight'],
  growing: ['glade', 'claws_small', 'munch', 'paw', 'vael_hatchling_beg', 'vael_hatchling_chirp', 'vael_hatchling_sneeze', 'vael_scout_roar', 'mood:grotto'],
  lanterns: ['ray', 'beam', 'hook_throw', 'hook_catch', 'mood:tension'],
  flight: ['leather', 'wing_beat', 'gate_pass', 'vael_scout_joy', 'vael_scout_chirp', 'mood:grotto', 'mood:soar'],
  raid: ['ember', 'fire_burst', 'fire_breath', 'strike', 'vael_scout_roar', 'vael_scout_joy', 'mood:fight', 'mood:null'],
  horn: ['horn', 'murmur', 'timber_burn', 'vael_scout_roar', 'mood:village_night'],
  ascent: ['wing_beat', 'vael_scout_joy', 'cheer', 'mood:calm_flight', 'mood:academy'],
  welcome: ['murmur', 'static', 'step_rock', 'mood:academy'],
  trial_rings: ['gate_stone', 'gate_pass', 'mood:soar'],
  trial_dive: ['gate_stone', 'gate_pass', 'mood:soar'],
  trial_thermal: ['gate_stone', 'gate_pass', 'mood:soar'],
  trial_catch: ['gate_stone', 'whistle', 'mood:soar'],
  armory: ['buckle', 'leather', 'murmur', 'vael_grown_roar', 'mood:academy'],
  spar: ['gate_pass', 'ember', 'strike', 'rain', 'thunder_far', 'vael_grown_roar', 'mood:duel', 'mood:tension'],
  awakening: ['rain', 'thunder', 'storm_bolt', 'static', 'ice_groan', 'ice_shatter', 'vael_grown_roar', 'mood:last_fight', 'mood:null', 'mood:awakening', 'mood:title'],
  maelstrom: ['static', 'storm_drink', 'thunder|thunder_far', 'mood:calm_flight', 'mood:tension'],
  beacon1: ['ember', 'tempest_start', 'egg_hatch', 'thunder', 'mood:tension', 'mood:fight', 'mood:soar'],
  beacon2: ['ember', 'step_rock', 'egg_crack', 'egg_hatch', 'mood:soar', 'mood:fight', 'mood:tension'],
  beacon3: ['ember', 'tempest_start', 'tempest_beam', 'ignis_roar', 'mood:last_fight', 'mood:soar'],
  apex: ['storm_bolt', 'static', 'vael_grown_roar', 'ignis_roar', 'mood:tension', 'mood:null', 'mood:awakening', 'mood:last_fight'],
  ignis: ['ignis_roar', 'ignis_pain', 'ignis_calm', 'wing_flare', 'ember', 'tempest_beam', 'mood:last_fight', 'mood:calm_flight'],
  dawn: ['vael_grown_joy', 'vael_grown_roar', 'mood:title'],
  open_sky: ['mood:calm_flight'],
};

/** Names on the list of a leg that were not heard. */
export const missing = (leg, heard) => (HEARD[leg] ?? []).filter((name) => !name.split('|').some((n) => heard?.[n]));
