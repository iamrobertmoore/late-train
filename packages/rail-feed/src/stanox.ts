// Network Rail location codes (STANOX) for the stations markets are opened at.
//
// Worked out on 22 Dec 2026 by lining up 1,123 arrivals from the staff board with two hours
// of TRUST movements: same headcode, same public arrival time, actual times within three
// minutes. Every station had one clear match, seen on most of its trains.
export const STANOX: Record<string, string> = {
  BHM: '65630', BRI: '81700', CDF: '77301', CLJ: '87219', CRE: '42140', DBY: '57403', DON: '23421',
  ECR: '87701', EDB: '04303', GTW: '87911', LBG: '87601', LDS: '17132', LEI: '59241', MAN: '32000',
  MKC: '70261', NCL: '12931', PBO: '45106', PRE: '30120', RDG: '74237', SHF: '25701', SOU: '86520',
  SRA: '52226', STP: '63629', WFJ: '71040', WVH: '65043', YRK: '16416',
};
