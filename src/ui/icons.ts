import { svg } from './dom';

/**
 * Every icon, drawn in one hand: a 24 unit square, one even line with cut corners as a chisel leaves them, and at most one filled part.
 * f is filled, l is line.
 */
const SHAPES = {
  heart: { l: 'M12 20.2L4 12V7.4L7.2 4.6H9.6L12 7L14.4 4.6H16.8L20 7.4V12Z' },
  flame: { l: 'M12.4 2.8L13.4 7.6L17.6 11.6V16.4L14 20.6H10L6.4 16.4V12L9 9.2L10 11.4Z', f: 'M12 13L14.2 16.2L12 19L9.8 16.2Z' },
  wing: { l: 'M3 6.4L10 4.4L21 8.6L16.6 11L17.4 15L12.8 13.6L11.4 18.6L8.2 13.8L4.6 15.4L6 10.4Z' },
  bolt: { l: 'M13.6 2.8L5.8 13.4H11L9.6 21.2L18.2 10.2H12.8Z' },
  wind: { l: 'M3 9H14.6L17 6.8L15 4.4L12.8 5.6M3 13H19L21 15.2L19 17.6L16.8 16.4M3 17H11L12.8 18.8L11.2 20.8' },
  horn: { l: 'M3.4 8L7.4 11.6L14 13.4L20.6 9V19L14 16.6L6.6 14.8L2.6 10.6Z', f: 'M9 12.2L10.4 12.6L10 15.6L8.6 15.2Z' },
  mark: { l: 'M12 2.6L14 10L21.4 12L14 14L12 21.4L10 14L2.6 12L10 10Z', f: 'M12 10.2L13.8 12L12 13.8L10.2 12Z' },
  warning: { l: 'M12 3.6L21.4 20H2.6Z', f: 'M11.2 9H12.8L12.5 14.6H11.5ZM11.2 16H12.8V17.6H11.2Z' },
  lynx: { l: 'M4 3.6L8.6 7.4H15.4L20 3.6L19 14.6L12 20.6L5 14.6Z', f: 'M7.6 11.2L10.6 12.8L8.4 13.8ZM16.4 11.2L13.4 12.8L15.6 13.8Z' },
  egg: { l: 'M12 3L16.4 7.2L18.4 13.4L16 18.6L12 20.8L8 18.6L5.6 13.4L7.6 7.2Z', f: 'M12.8 7.6L9.8 13H12L11 17.2L14.4 11.8H12.2Z' },
  lock: { l: 'M6 11H18V20H6ZM8.4 11V6.8L10.4 4.4H13.6L15.6 6.8V11' },
  tick: { l: 'M4.6 12.6L9.8 17.8L19.4 6.6' },
  saddle: { l: 'M3.6 8.4L6.6 5.4L9.4 9.6H14.6L18 6L20.8 8.6L18.4 13H5.4ZM8 13V18.4M6 18.4H10V20.8H6ZM15.6 13V16' },
  fin: { l: 'M12 21V9M12 9L4.6 3.4L3 12L7 11L9 15.4L12 13.4L15 15.4L17 11L21 12L19.4 3.4Z' },
  lantern: { l: 'M12 2.6V5.4M8.4 5.4H15.6L17 9V17L15 20.4H9L7 17V9Z', f: 'M12 9.4L13.8 13L12 16.6L10.2 13Z' },
  eye: { l: 'M2.4 12L7.4 7H16.6L21.6 12L16.6 17H7.4Z', f: 'M12 8.6L15.4 12L12 15.4L8.6 12Z' },
  lid: { l: 'M2.4 11L7.4 15H16.6L21.6 11M5.6 13.6L4 16.4M10 15L9.4 18.2M14 15L14.6 18.2M18.4 13.6L20 16.4' },
  mouse: { l: 'M8 3H16L19 6V17L15 21H9L5 17V6ZM12 6V10' },
  chevron: { l: 'M9 5L16 12L9 19' },
  arrow: { l: 'M12 20V5M6 10.6L12 4.6L18 10.6' },
  letter: { l: 'M4 20L12 4L20 20M7.2 14.4H16.8' },
  diamond: { f: 'M12 3L21 12L12 21L3 12Z' },
} as const;
export type IconName = keyof typeof SHAPES;

export function icon(name: IconName, className = ''): SVGSVGElement {
  const { l, f } = SHAPES[name] as { l?: string; f?: string };
  return svg('0 0 24 24', `icon ${className}`, ...(l ? [{ d: l }] : []), ...(f ? [{ d: f, className: 'filled' }] : []));
}

/** One corner of a panel: a band that weaves over and under itself, as on a carved door post. Turned for the other three. */
const KNOT = 'M1 47V13L13 1H47M7 47V22L22 7H47M7 13.5H18.5V25H13.5V7M13.5 18.5H25V7';
export const corners = (): SVGSVGElement[] => ['nw', 'ne', 'se', 'sw'].map((side) => svg('0 0 48 48', `knot ${side}`, { d: KNOT }));

/** A line with a small woven diamond in the middle, between a heading and what it heads. */
export const rule = (className = ''): SVGSVGElement => svg('0 0 400 16', `rule ${className}`,
  { d: 'M0 8H182M218 8H400' }, { d: 'M182 8L191 0L200 8L209 0L218 8L209 16L200 8L191 16Z' });
