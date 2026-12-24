import { renderGroup, uniform } from 'three/tsl';

/**
 * A number, vector or colour that is the same for everything in a picture. An ordinary uniform belongs to each object that reads it, and three.js
 * skips objects that stand still, so they would keep the light of an hour ago.
 */
export const shared = ((value: never) => uniform(value).setGroup(renderGroup)) as unknown as typeof uniform;
