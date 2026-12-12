/** The team files, checked as they load. Each file is one team; add a line here for each new one. */
import { parseTeam } from '../team';
import awayRaw from './away-test.json';
import homeRaw from './home-test.json';

/** Two neutral placeholders for the tests and the first drawn matches. Not the final teams. */
export const HOME_TEST = parseTeam(homeRaw, 'home-test.json');
export const AWAY_TEST = parseTeam(awayRaw, 'away-test.json');
