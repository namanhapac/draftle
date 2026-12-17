// Sample squads from the GPT League playtest (Culers United vs Namia Rovers).
//
// PLACEHOLDER DATA: attributes, form, splits and club/national-team spells are
// hand estimates for testing the engine. They will be replaced by the
// FotMob/Sofascore import (see the concept doc, Layer 1).

import type { Player, Role, Spell, TeamSheet, CompetitionSplit, Competition } from '../types.ts';

type Attr6 = [number, number, number, number, number, number?]; // att, cre, def, phy, men, gk

const KIT: Record<string, number> = {"oblak": 13, "szczesny": 25, "dorgu": 3, "ake": 4, "gerardmartin": 18, "burn": 33, "senesi": 5, "carvajal": 2, "frimpong": 12, "casemiro": 6, "pedri": 8, "messi": 10, "muller": 7, "drofernandez": 16, "lookman": 11, "bardghji": 14, "yamal": 19, "osimhen": 9, "courtois": 1, "degea": 13, "vandijk": 4, "marquinhos": 5, "lacroix": 15, "theo": 3, "hakimi": 2, "dumfries": 22, "zubimendi": 6, "valverde": 8, "leekangin": 17, "dele": 20, "kudus": 14, "greenwood": 11, "sterling": 7, "kane": 9, "braithwaite": 19};

function P(
  id: string,
  name: string,
  nation: string,
  roles: Role[],
  a: Attr6,
  form: number,
  spells: [string, number, number][],
  splits?: Partial<Record<Competition, [number, number]>>,
): Player {
  const shortName = name.split(' ').length > 1 && !['Lamine Yamal', 'Dele Alli'].includes(name) ? name.split(' ').slice(-1)[0] : name.split(' ')[0];
  return {
    id,
    number: KIT[id],
    name,
    shortName: id === 'yamal' ? 'Yamal' : id === 'vandijk' ? 'Van Dijk' : id === 'degea' ? 'De Gea' : id === 'leekangin' ? 'Lee Kang-in' : id === 'gerardmartin' ? 'Gerard Martín' : id === 'drofernandez' ? 'Dro' : id === 'theo' ? 'Theo' : shortName,
    nation,
    roles,
    attrs: { attacking: a[0], creativity: a[1], defending: a[2], physical: a[3], mental: a[4], goalkeeping: a[5] ?? 1 },
    form,
    spells: spells.map(([team, from, to]): Spell => ({ team, from, to })),
    splits: splits
      ? (Object.fromEntries(Object.entries(splits).map(([k, v]) => [k, { delta: v![0], matches: v![1] } as CompetitionSplit])) as Player['splits'])
      : undefined,
  };
}

const culersPlayers: Player[] = [
  P('oblak', 'Jan Oblak', 'Slovenia', ['GK'], [3, 8, 4, 12, 16, 17], 0, [['Atlético Madrid', 2014, 2026]]),
  P('szczesny', 'Wojciech Szczęsny', 'Poland', ['GK'], [3, 7, 4, 11, 14, 14], 0, [['Barcelona', 2024, 2026], ['Juventus', 2017, 2024]]),
  P('dorgu', 'Patrick Dorgu', 'Denmark', ['LB', 'LW'], [10, 10, 12, 16, 12], 1, [['Manchester United', 2025, 2026], ['Lecce', 2023, 2025]]),
  P('ake', 'Nathan Aké', 'Netherlands', ['CB', 'LB', 'DM'], [6, 11, 14, 13, 15], 0, [['Manchester City', 2020, 2026], ['NT:Netherlands', 2017, 2026]]),
  P('gerardmartin', 'Gerard Martín', 'Spain', ['CB', 'LB'], [5, 11, 13, 13, 12], 1, [['Barcelona', 2024, 2026]]),
  P('burn', 'Dan Burn', 'England', ['CB'], [5, 7, 14, 15, 13], 0, [['Newcastle', 2022, 2026]]),
  P('senesi', 'Marcos Senesi', 'Argentina', ['CB'], [6, 10, 14, 14, 13], 0, [['Bournemouth', 2022, 2026]]),
  P('carvajal', 'Dani Carvajal', 'Spain', ['RB'], [8, 12, 14, 12, 16], -1, [['Real Madrid', 2013, 2026], ['NT:Spain', 2014, 2024]], { europe: [0.3, 90] }),
  P('frimpong', 'Jeremie Frimpong', 'Netherlands', ['RB', 'RW'], [12, 12, 10, 17, 12], 0, [['Liverpool', 2025, 2026], ['Leverkusen', 2021, 2025], ['NT:Netherlands', 2023, 2026]]),
  P('casemiro', 'Casemiro', 'Brazil', ['DM', 'CM'], [9, 12, 15, 12, 16], 0, [['Manchester United', 2022, 2026], ['Real Madrid', 2013, 2022], ['NT:Brazil', 2011, 2023]], { europe: [0.3, 100] }),
  P('pedri', 'Pedri', 'Spain', ['CM', 'AM'], [11, 18, 12, 13, 17], 1, [['Barcelona', 2020, 2026], ['NT:Spain', 2021, 2026]], { international: [0.2, 30] }),
  P('messi', 'Lionel Messi', 'Argentina', ['AM', 'CM', 'RW', 'ST'], [16, 19, 4, 8, 18], 0, [['Inter Miami', 2023, 2026], ['PSG', 2021, 2023], ['Barcelona', 2004, 2021], ['NT:Argentina', 2005, 2026]], { international: [0.4, 60] }),
  P('muller', 'Thomas Müller', 'Germany', ['AM', 'ST'], [13, 14, 7, 9, 17], 0, [['Vancouver', 2025, 2026], ['Bayern Munich', 2008, 2025]], { europe: [0.2, 150] }),
  P('drofernandez', 'Dro Fernández', 'Spain', ['AM', 'CM'], [10, 14, 8, 11, 13], 1, [['Barcelona', 2025, 2026]]),
  P('lookman', 'Ademola Lookman', 'Nigeria', ['LW', 'ST'], [15, 13, 6, 14, 13], 0, [['Atalanta', 2022, 2026], ['NT:Nigeria', 2022, 2026]], { europe: [0.3, 25] }),
  P('bardghji', 'Roony Bardghji', 'Sweden', ['LW', 'RW'], [13, 13, 5, 13, 12], 0, [['Barcelona', 2025, 2026], ['Copenhagen', 2021, 2025]]),
  P('yamal', 'Lamine Yamal', 'Spain', ['RW'], [15, 19, 6, 15, 16], 1, [['Barcelona', 2023, 2026], ['NT:Spain', 2023, 2026]], { international: [0.3, 20] }),
  P('osimhen', 'Victor Osimhen', 'Nigeria', ['ST'], [17, 10, 5, 17, 14], 1, [['Galatasaray', 2024, 2026], ['Napoli', 2020, 2024], ['NT:Nigeria', 2017, 2026]]),
];

const namiaPlayers: Player[] = [
  P('courtois', 'Thibaut Courtois', 'Belgium', ['GK'], [3, 8, 4, 13, 17, 18], 1, [['Real Madrid', 2018, 2026]], { europe: [0.3, 80] }),
  P('degea', 'David de Gea', 'Spain', ['GK'], [3, 7, 4, 11, 15, 15], 0, [['Fiorentina', 2024, 2026], ['Manchester United', 2011, 2023], ['NT:Spain', 2014, 2020]]),
  P('vandijk', 'Virgil van Dijk', 'Netherlands', ['CB'], [8, 12, 17, 16, 18], 0, [['Liverpool', 2018, 2026], ['NT:Netherlands', 2015, 2026]]),
  P('marquinhos', 'Marquinhos', 'Brazil', ['CB'], [7, 12, 16, 13, 17], 0, [['PSG', 2013, 2026], ['NT:Brazil', 2013, 2026]]),
  P('lacroix', 'Maxence Lacroix', 'France', ['CB'], [6, 9, 14, 16, 13], 0, [['Crystal Palace', 2024, 2026], ['Wolfsburg', 2020, 2024]]),
  P('theo', 'Theo Hernández', 'France', ['LB'], [13, 12, 12, 18, 13], 0, [['Al Hilal', 2025, 2026], ['AC Milan', 2019, 2025], ['NT:France', 2021, 2025]]),
  P('hakimi', 'Achraf Hakimi', 'Morocco', ['RB', 'LB'], [13, 14, 12, 18, 15], 1, [['PSG', 2021, 2026], ['Inter', 2020, 2021], ['Real Madrid', 2017, 2018]], { europe: [0.2, 60] }),
  P('dumfries', 'Denzel Dumfries', 'Netherlands', ['RB'], [12, 11, 12, 17, 13], 0, [['Inter', 2021, 2026], ['NT:Netherlands', 2018, 2026]]),
  P('zubimendi', 'Martín Zubimendi', 'Spain', ['DM'], [8, 15, 16, 13, 17], 1, [['Arsenal', 2025, 2026], ['Real Sociedad', 2019, 2025], ['NT:Spain', 2021, 2026]]),
  P('valverde', 'Federico Valverde', 'Uruguay', ['CM', 'RW'], [14, 15, 14, 19, 17], 1, [['Real Madrid', 2018, 2026]], { europe: [0.3, 40] }),
  P('leekangin', 'Lee Kang-in', 'South Korea', ['AM', 'CM', 'RW'], [12, 16, 7, 11, 14], 0, [['PSG', 2023, 2026]]),
  P('dele', 'Dele Alli', 'England', ['AM'], [11, 11, 8, 12, 10], -1, [['Como', 2024, 2026], ['Tottenham', 2015, 2022]]),
  P('kudus', 'Mohammed Kudus', 'Ghana', ['RW', 'AM'], [14, 14, 8, 16, 13], 0, [['Tottenham', 2025, 2026], ['West Ham', 2023, 2025]]),
  P('greenwood', 'Mason Greenwood', 'England', ['LW', 'RW', 'ST'], [16, 13, 5, 14, 12], 1, [['Marseille', 2024, 2026], ['Manchester United', 2019, 2022]]),
  P('sterling', 'Raheem Sterling', 'England', ['LW', 'RW'], [13, 12, 6, 13, 12], -1, [['Chelsea', 2022, 2026], ['Manchester City', 2015, 2022]]),
  P('kane', 'Harry Kane', 'England', ['ST'], [19, 16, 7, 14, 18], 2, [['Bayern Munich', 2023, 2026], ['Tottenham', 2013, 2023], ['NT:England', 2015, 2026]], { europe: [0.2, 50], international: [-0.1, 40] }),
  P('braithwaite', 'Martin Braithwaite', 'Denmark', ['ST'], [12, 9, 6, 13, 12], 0, [['Grêmio', 2024, 2026], ['Barcelona', 2020, 2022]]),
];

// Known partnership: Kane and Dele (playtest favourite). Example of a hand-set link.
namiaPlayers.find((p) => p.id === 'kane')!.manualLinks = { dele: 0.5 };

export const culers: TeamSheet = {
  name: 'Culers United',
  short: 'CUL',
  players: culersPlayers,
  formation: '4-3-3',
  // GK, LB, CB, CB, RB, DM, CM(L), CM(R), LW, ST, RW
  startingXI: ['oblak', 'dorgu', 'gerardmartin', 'senesi', 'carvajal', 'casemiro', 'pedri', 'messi', 'bardghji', 'osimhen', 'yamal'],
  bench: ['frimpong', 'burn', 'ake', 'szczesny', 'lookman', 'muller', 'drofernandez'],
  mentality: 'balanced',
  setPieceTaker: 'messi',
  penaltyTaker: 'messi',
};

export const namia: TeamSheet = {
  name: 'Namia Rovers',
  short: 'NAM',
  players: namiaPlayers,
  formation: '4-2-3-1',
  // GK, LB, CB, CB, RB, DM, CM, AM, LW, RW, ST
  startingXI: ['courtois', 'theo', 'vandijk', 'marquinhos', 'dumfries', 'zubimendi', 'valverde', 'dele', 'greenwood', 'kudus', 'kane'],
  bench: ['degea', 'sterling', 'hakimi', 'lacroix', 'braithwaite', 'leekangin'],
  mentality: 'balanced',
  setPieceTaker: 'kudus',
  penaltyTaker: 'kane',
};
