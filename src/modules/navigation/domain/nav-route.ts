import type { Coordinate } from '../../../shared/domain/geo';

export type ManeuverType =
  | 'depart' | 'arrive' | 'turn' | 'continue' | 'merge' | 'on ramp' | 'off ramp' | 'fork'
  | 'end of road' | 'new name' | 'roundabout' | 'rotary' | 'roundabout turn' | 'exit roundabout' | 'notification' | string;

export type ManeuverModifier = 'uturn' | 'sharp right' | 'right' | 'slight right' | 'straight' | 'slight left' | 'left' | 'sharp left' | string;

export interface NavStep {
  /** Human sentence, e.g. "Turn left onto Allen Avenue". */
  instruction: string;
  type: ManeuverType;
  modifier?: ManeuverModifier;
  /** Road the rider is on after the maneuver. */
  name: string;
  /** Where the maneuver happens. */
  location: Coordinate;
  distanceM: number;
  durationS: number;
  roundaboutExit?: number;
}

export type Congestion = 'unknown' | 'free' | 'moderate' | 'heavy' | 'severe';

/** A drivable path from the routing engine, enriched with fleet traffic. */
export interface NavRoute {
  id: string;
  geometry: Coordinate[];
  steps: NavStep[];
  distanceM: number;
  /** Engine estimate (Mapbox includes live traffic, OSRM does not). */
  baseDurationS: number;
  /** Estimate after applying speeds our riders actually achieved on these roads. */
  durationS: number;
  /** Congestion per geometry segment (length = geometry.length - 1). */
  congestion: Congestion[];
  /** Name of the main road, e.g. "via Ikorodu Road". */
  summary: string;
  source: 'osrm' | 'mapbox';
  /** How many road cells had fleet speed observations. */
  fleetCoverage: number;
}

const ORDINAL = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];

/** Builds the spoken / displayed instruction for a maneuver (OSRM & Mapbox share the vocabulary). */
export function instructionFor(type: ManeuverType, modifier: ManeuverModifier | undefined, name: string, exit?: number): string {
  const onto = name ? ` onto ${name}` : '';
  const dir = modifier && modifier !== 'straight' ? modifier : '';
  switch (type) {
    case 'depart':
      return name ? `Head out on ${name}` : 'Start driving';
    case 'arrive':
      return dir ? `Arrive at your destination on the ${dir.replace('slight ', '')}` : 'You have arrived at your destination';
    case 'roundabout':
    case 'rotary':
      return exit ? `At the roundabout, take the ${ORDINAL[exit] ?? `${exit}th`} exit${onto}` : `Enter the roundabout${onto}`;
    case 'exit roundabout':
      return `Exit the roundabout${onto}`;
    case 'merge':
      return `Merge${dir ? ` ${dir}` : ''}${onto}`;
    case 'on ramp':
      return `Take the ramp${dir ? ` on the ${dir}` : ''}${onto}`;
    case 'off ramp':
      return `Take the exit${dir ? ` on the ${dir}` : ''}${onto}`;
    case 'fork':
      return `Keep ${dir.includes('left') ? 'left' : 'right'} at the fork${onto}`;
    case 'end of road':
      return `At the end of the road, turn ${dir || 'ahead'}${onto}`;
    case 'continue':
    case 'new name':
      return modifier === 'uturn' ? `Make a U-turn${onto}` : `Continue${dir ? ` ${dir}` : ' straight'}${onto}`;
    default:
      if (modifier === 'uturn') return `Make a U-turn${onto}`;
      if (!dir) return `Continue straight${onto}`;
      return `Turn ${dir}${onto}`;
  }
}
