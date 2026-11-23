import { IValueSet } from "../../services";

export interface RelationValueSetList {
  label: string;
  items: IValueSet[];
}
export const relationshipType = [
  {
    label: "Partner",
    items: [
      {
        code: "HUSB",
        display: "Husband",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "WIFE",
        display: "Wife",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "FMRSPS",
        display: "Former Spouse",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
        code: "DOMPART",
        display: "Domestic partner",
      },
    ],
  },
  {
    label: "Mother",
    items: [
      {
        code: "MTH",
        display: "Mother",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "ADOPTM",
        display: "Adoptive mother",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "STPMTH",
        display: "Stepmother",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "MTHFOST",
        display: "Foster mother",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "GESTM",
        display: "Gestational mother",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
    ],
  },
  {
    label: "Father",
    items: [
      {
        code: "FTH",
        display: "Father",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "ADOPTF",
        display: "Adoptive father",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "STPFTH",
        display: "Stepfather",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "FTHFOST",
        display: "Foster father",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
    ],
  },
  {
    label: "Daughter",
    items: [
      {
        code: "DAU",
        display: "Daughter",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "DAUADOPT",
        display: "Adopted Daughter",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "STPDAU",
        display: "Stepdaughter",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "DAUFOST",
        display: "Foster daughter",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
    ],
  },
  {
    label: "Son",
    items: [
      {
        code: "SON",
        display: "Son",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "SONADOPT",
        display: "Adopted Son",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },

      {
        code: "STPSON",
        display: "Stepson",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "SONFOST",
        display: "Foster son",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
    ],
  },
  {
    label: "Sister",
    items: [
      {
        code: "NSIS",
        display: "Sister",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "HSIS",
        display: "Half-sister",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },

      {
        code: "STPSIS",
        display: "Stepsister",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },

      {
        code: "FTWINSIS",
        display: "Fraternal twin sister",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "ITWINSIS",
        display: "Identical twin sister",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
    ],
  },
  {
    label: "Brother",
    items: [
      {
        code: "BRO",
        display: "Brother",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "HBRO",
        display: "Half-brother",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },

      {
        code: "STPBRO",
        display: "Stepbrother",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "FTWINBRO",
        display: "Fraternal twin brother",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "ITWINBRO",
        display: "Identical twin brother",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
    ],
  },
  {
    label: "Grand Parents",
    items: [
      {
        code: "MGRFTH",
        display: "Maternal grandfather",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "PGRFTH",
        display: "Paternal grandfather",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "MGRMTH",
        display: "Maternal grandmother",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "PGRMTH",
        display: "Paternal grandmother",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "MGGRFTH",
        display: "Maternal great-grandfather",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "PGGRFTH",
        display: "Paternal great-grandfather",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "MGGRMTH",
        display: "Maternal great-grandmother",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "PGGRMTH",
        display: "Paternal great-grandmother",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
    ],
  },
  {
    label: "Grand Children",
    items: [
      {
        code: "GRNDDAU",
        display: "Granddaughter",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "GRNDSON",
        display: "Grandson",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
    ],
  },
  {
    label: "In Laws",
    items: [
      {
        code: "DAUINLAW",
        display: "Daughter in-law",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "SONINLAW",
        display: "Son in-law",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "FTHINLAW",
        display: "Father-in-law",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "MTHINLAW",
        display: "Mother-in-law",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "BROINLAW",
        display: "Brother-in-law",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "SISINLAW",
        display: "Sister-in-law",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
    ],
  },
  {
    label: "Extended Family",
    items: [
      {
        code: "NEPHEW",
        display: "Nephew",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "NIECE",
        display: "Niece",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "MAUNT",
        display: "Maternal aunt",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "PAUNT",
        display: "Paternal aunt",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "MCOUSN",
        display: "Maternal cousin",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "PCOUSN",
        display: "Paternal cousin",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },

      {
        code: "MUNCLE",
        display: "Maternal uncle",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "PUNCLE",
        display: "Paternal uncle",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
    ],
  },
  {
    label: "Unrelated",
    items: [
      {
        code: "FRND",
        display: "Friend",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "C",
        display: "Emergency Contact",
        system: "http://terminology.hl7.org/CodeSystem/v2-0131",
      },
      {
        code: "NBOR",
        display: "Neighbor",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "ROOM",
        display: "Roommate",
        system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
      },
      {
        code: "O",
        display: "Other",
        system: "http://terminology.hl7.org/CodeSystem/v2-0131",
      },
    ],
  },
];
