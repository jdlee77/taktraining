/**
 * The public safety Actors and markers, in groups for the symbol picker. Every entry
 * is a MIL-STD-2525C symbol that TAK Clients draw from its CoT type (see ADR-0004),
 * under the name a public safety Author would look for. The Emergency Management
 * symbols (fire apparatus, EOC, triage, incidents) aren't in 2525C's CoT types, so TAK
 * Clients can't draw them; until iconsets, the fire group uses the closest standard
 * symbols as stand-ins, and its callsigns (ENGINE-1, CREW-2) say what each one is.
 */
export interface PublicSafetyEntry {
  dimension: string;
  fn: string;
  /** The name shown in the picker, e.g. "Police unit" for "Civilian Law Enforcement". */
  label: string;
}

export interface PublicSafetyGroup {
  id: string;
  name: string;
  /** Shown under the group's heading in the picker. */
  note?: string;
  entries: PublicSafetyEntry[];
}

const e = (dimension: string, fn: string, label: string): PublicSafetyEntry => ({ dimension, fn, label });

export const PUBLIC_SAFETY: PublicSafetyGroup[] = [
  {
    id: "fire",
    name: "Fire and wildland",
    note: "Stand-ins: TAK Clients have no fire symbols, so these use the closest standard ones. Give them callsigns like ENGINE-1 or CREW-2. Real fire icons will come with iconsets.",
    entries: [
      e("G", "EVU", "Fire engine (utility vehicle)"),
      e("G", "EVCOL", "Brush engine (pickup truck)"),
      e("G", "EVCUH", "Ladder truck (large truck)"),
      e("G", "EVUX", "Water tender (cross-country truck)"),
      e("G", "EVCUL", "Chief / command vehicle (SUV)"),
      e("G", "UCE", "Hand crew (engineer unit)"),
      e("G", "UCEN", "Fuels / line crew (construction unit)"),
      e("G", "EVED", "Dozer"),
      e("G", "EVEE", "Grader / earthmover"),
      e("G", "USSW", "Water supply / tender unit"),
      e("A", "CH", "Helitack / water-drop helicopter"),
      e("A", "MFK", "Air tanker"),
      e("A", "CF", "Air attack / lead plane"),
      e("A", "MFQ", "Fire drone"),
    ],
  },
  {
    id: "law",
    name: "Law enforcement",
    entries: [
      e("G", "UULC", "Police unit"),
      e("G", "UUL", "Law enforcement unit"),
      e("G", "UULD", "Criminal investigation (CID)"),
      e("G", "UULM", "Military police"),
      e("G", "UULF", "Security police"),
      e("G", "UULS", "Shore patrol"),
      e("G", "UCS", "Security forces"),
      e("G", "UCSGD", "Security forces, on foot"),
      e("G", "UCSGM", "Security forces, in vehicles"),
      e("G", "UCSGA", "Security forces, armoured"),
      e("G", "UCSW", "Security forces, river"),
      e("G", "UCSR", "Security forces, railway"),
      e("G", "UCSA", "Security forces, aviation"),
    ],
  },
  {
    id: "tactical",
    name: "Tactical and special response",
    entries: [
      e("G", "UCI", "Tactical team (infantry)"),
      e("G", "UCR", "Surveillance team (reconnaissance)"),
      e("G", "UUE", "Bomb squad (EOD)"),
      e("G", "EXI", "Improvised explosive device"),
      e("G", "UCEC", "Breaching team (combat engineer)"),
      e("G", "UUMRS", "Surveillance sensor team"),
      e("G", "ES", "Sensor"),
      e("G", "ESE", "Emplaced sensor"),
      e("G", "ESR", "Radar"),
    ],
  },
  {
    id: "ems",
    name: "EMS and medical",
    entries: [
      e("G", "EVUA", "Ambulance"),
      e("G", "EVUAA", "Armoured ambulance"),
      e("G", "USM", "Medical unit"),
      e("G", "USMM", "Medical treatment facility"),
      e("G", "USMP", "Behavioural health"),
      e("G", "USMV", "Veterinary"),
      e("G", "USAM", "Mortuary (coroner)"),
      e("G", "IX", "Medical facility"),
      e("G", "IXH", "Hospital"),
      e("A", "MHO", "Medevac helicopter"),
      e("A", "MFO", "Medevac airplane"),
      e("A", "MFQO", "Medevac drone"),
      e("G", "UCVRUE", "Medevac helicopter unit"),
      e("S", "NM", "Hospital ship"),
    ],
  },
  {
    id: "sar",
    name: "Search and rescue",
    entries: [
      e("G", "UCVS", "Search and rescue unit"),
      e("A", "MHH", "Search and rescue helicopter"),
      e("A", "MFH", "Search and rescue airplane"),
      e("A", "MFQH", "Search and rescue drone"),
      e("S", "XAR", "Rescue boat (RHIB)"),
      e("S", "XL", "Coast Guard vessel"),
    ],
  },
  {
    id: "hazmat",
    name: "Hazmat and CBRN",
    entries: [
      e("G", "UUA", "CBRN unit"),
      e("G", "UUAC", "Chemical unit"),
      e("G", "UUACR", "Chemical survey team"),
      e("G", "UUAB", "Biological unit"),
      e("G", "UUAN", "Nuclear / radiological unit"),
      e("G", "UUAD", "Decontamination unit"),
      e("G", "IPD", "Decontamination site"),
      e("G", "IRNC", "Chemical site"),
      e("G", "IRNB", "Biological site"),
      e("G", "IRNN", "Nuclear site"),
      e("S", "XMH", "Hazmat vessel"),
    ],
  },
  {
    id: "works",
    name: "Public works and recovery",
    entries: [
      e("G", "UCE", "Engineer unit"),
      e("G", "UCEN", "Construction unit"),
      e("G", "EVE", "Engineer vehicle"),
      e("G", "EVED", "Dozer"),
      e("G", "EVEH", "Backhoe"),
      e("G", "EVEE", "Earthmover"),
      e("G", "EVEC", "Construction vehicle"),
      e("G", "EVUT", "Tow truck"),
      e("G", "EVUTH", "Heavy tow truck"),
      e("G", "USSW", "Water supply unit"),
      e("G", "USSWP", "Water purification unit"),
    ],
  },
  {
    id: "air",
    name: "Air support",
    entries: [
      e("A", "CH", "Helicopter (civil)"),
      e("A", "CF", "Airplane (civil)"),
      e("A", "CL", "Balloon or airship"),
      e("A", "C", "Civil aircraft"),
      e("A", "MFQ", "Drone"),
      e("A", "MHQ", "Drone, rotary wing"),
      e("A", "MFQR", "Surveillance drone"),
      e("G", "UCVUF", "Drone team"),
      e("G", "UCVUR", "Drone team, rotary wing"),
      e("A", "MHU", "Utility helicopter"),
      e("A", "MFU", "Utility airplane"),
      e("A", "MFR", "Surveillance airplane"),
      e("A", "MHR", "Surveillance helicopter"),
    ],
  },
  {
    id: "marine",
    name: "Marine",
    entries: [
      e("S", "CP", "Patrol boat"),
      e("S", "XAS", "Speed boat"),
      e("S", "XP", "Personal watercraft"),
      e("S", "XMF", "Ferry"),
      e("S", "XMP", "Passenger vessel"),
      e("S", "XMTU", "Tug"),
      e("S", "XF", "Fishing vessel"),
      e("S", "XM", "Merchant vessel"),
      e("S", "XMC", "Cargo vessel"),
    ],
  },
  {
    id: "vehicles",
    name: "Civilian vehicles",
    entries: [
      e("G", "EVC", "Civilian vehicle"),
      e("G", "EVCA", "Car"),
      e("G", "EVCAL", "Compact car"),
      e("G", "EVCAH", "Sedan"),
      e("G", "EVCUL", "SUV"),
      e("G", "EVCOL", "Pickup truck"),
      e("G", "EVCJ", "Jeep"),
      e("G", "EVCML", "Van"),
      e("G", "EVCMM", "Small bus"),
      e("G", "EVCMH", "Large bus"),
      e("G", "EVCUM", "Small box truck"),
      e("G", "EVCUH", "Large box truck"),
      e("G", "EVCT", "Tractor trailer"),
      e("G", "EVCF", "Flatbed truck"),
      e("G", "EVCOH", "Large open-bed truck"),
    ],
  },
  {
    id: "facilities",
    name: "Facilities and critical infrastructure",
    entries: [
      e("G", "IG", "Government building"),
      e("G", "IBA", "Airport"),
      e("G", "IBN", "Seaport"),
      e("G", "IT", "Transportation infrastructure"),
      e("G", "IUT", "Telecommunications facility"),
      e("G", "IUE", "Power plant"),
      e("G", "IUEN", "Nuclear power plant"),
      e("G", "IUED", "Dam"),
      e("G", "IUP", "Water supply"),
      e("G", "IRP", "Petroleum facility"),
      e("G", "IUR", "Research facility"),
      e("G", "IB", "Military base"),
    ],
  },
];

/** Other words people use for these, matched against the labels and group names. */
const ALIASES: Record<string, string[]> = {
  cop: ["police"], cops: ["police"], sheriff: ["police", "law"], deputy: ["police", "law"], trooper: ["police", "law"],
  officer: ["police"], swat: ["tactical"], sert: ["tactical"], k9: ["police"], bomb: ["bomb squad", "explosive"],
  eod: ["bomb squad"], ied: ["explosive"], ems: ["ambulance", "medical", "medevac"], paramedic: ["ambulance", "medical"],
  medic: ["medical", "ambulance"], coroner: ["mortuary"], morgue: ["mortuary"], hazmat: ["hazmat", "cbrn", "decontamination"],
  decon: ["decontamination"], radiological: ["nuclear"], dpw: ["public works"], plow: ["construction", "dozer"],
  wrecker: ["tow"], uav: ["drone"], uas: ["drone"], helo: ["helicopter"], chopper: ["helicopter"], plane: ["airplane"],
  boat: ["boat", "vessel"], ship: ["vessel"], car: ["car", "sedan", "vehicle"], truck: ["truck"], suv: ["suv"],
  sar: ["search and rescue"], rescue: ["rescue"], uscg: ["coast guard"],
  fire: ["fire"], firefighter: ["fire"], wildfire: ["fire", "wildland"], wildland: ["wildland"], brush: ["brush"],
  tender: ["tender"], tanker: ["tanker"], helitack: ["helitack"], ladder: ["ladder"], crew: ["crew"], hotshot: ["crew"],
  engine: ["engine"], chief: ["chief"], bulldozer: ["dozer"], dozer: ["dozer"],
};

/** Public safety entries whose label or group matches every word of `query`. */
export function searchPublicSafety(query: string): { group: PublicSafetyGroup; entry: PublicSafetyEntry }[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return PUBLIC_SAFETY.flatMap((group) => group.entries.map((entry) => ({ group, entry }))).filter(({ group, entry }) => {
    const hay = `${entry.label} ${group.name}`.toLowerCase();
    return words.every((w) => hay.includes(w) || (ALIASES[w] ?? []).some((a) => hay.includes(a)));
  });
}

/** Words for things that will come from iconsets, so search can say so. */
export const NOT_YET = /\b(fire|firefight|wildfire|wildland|engine|ladder|hydrant|station|eoc|command post|icp|triage|shelter|staging|fbi|atf|dea|border|customs|tsa|marshal|incident)/i;
