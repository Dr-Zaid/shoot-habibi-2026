/** The team files, checked as they load. Each file is one team; add a line here for each new one. */
import { parseTeam, type Team } from '../team';
import argentinaRaw from './argentina.json';
import awayRaw from './away-test.json';
import brazilRaw from './brazil.json';
import deepLearningRoversRaw from './deep-learning-rovers.json';
import hallucinationRaw from './hallucination-fc.json';
import homeRaw from './home-test.json';
import italyRaw from './italy.json';
import promptUnitedRaw from './prompt-united.json';
import spainRaw from './spain.json';
import sportingTokensRaw from './sporting-tokens.json';

/** Two neutral placeholders for the tests and the first drawn matches. Not the final teams. */
export const HOME_TEST = parseTeam(homeRaw, 'home-test.json');
export const AWAY_TEST = parseTeam(awayRaw, 'away-test.json');

/** The eight teams, in this fixed order: the four countries, then the four clubs. Names are drafts until Zaid approves them (`draftNames`). */
export const TEAMS: readonly Team[] = [
  parseTeam(brazilRaw, 'brazil.json'),
  parseTeam(italyRaw, 'italy.json'),
  parseTeam(spainRaw, 'spain.json'),
  parseTeam(argentinaRaw, 'argentina.json'),
  parseTeam(promptUnitedRaw, 'prompt-united.json'),
  parseTeam(hallucinationRaw, 'hallucination-fc.json'),
  parseTeam(deepLearningRoversRaw, 'deep-learning-rovers.json'),
  parseTeam(sportingTokensRaw, 'sporting-tokens.json'),
];

/** The team with this id (such as "brazil" or "prompt-united"), or undefined. The two test teams are found too. */
export function teamById(id: string): Team | undefined {
  return TEAMS.find((t) => t.id === id) ?? [HOME_TEST, AWAY_TEST].find((t) => t.id === id);
}
