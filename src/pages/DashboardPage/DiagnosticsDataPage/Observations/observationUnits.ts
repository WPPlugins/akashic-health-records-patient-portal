import { plainUnit } from "../../../../utils/plainUnit";

// The units a staff-entered result can carry. Values are the UCUM codes saved on the record; labels are
// the forms people read. The first group keeps the codes this form has always saved.
const unit = (value: string, label = plainUnit(value)) => ({ value, label });

export const OBSERVATION_UNIT_GROUPS: ReadonlyArray<{ label: string; units: ReadonlyArray<{ value: string; label: string }> }> = [
    {
        label: "Vital signs and body",
        units: [unit("mm[Hg]"), unit("bpm", "beats/min"), unit("kg"), unit("[lb_av]"), unit("cm"), unit("Cel"), unit("%")],
    },
    {
        label: "Lab results",
        units: [
            unit("mg/dL"), unit("mmol/L"), unit("g/dL"), unit("g/L"), unit("mg/L"), unit("umol/L"),
            unit("ng/mL"), unit("pg/mL"), unit("U/L"), unit("[IU]/L"), unit("meq/L"),
            unit("10*3/uL"), unit("10*6/uL"), unit("fL"), unit("mL/min/{1.73_m2}"),
        ],
    },
];

/** The unit list for a test, with the unit LOINC gives as usual for it shown first and not repeated below. */
export const unitGroupsFor = (usual: string | undefined) => {
    const wanted = usual?.trim();
    if (!wanted) return OBSERVATION_UNIT_GROUPS;
    return [
        { label: "Usual for this test", units: [unit(wanted)] },
        ...OBSERVATION_UNIT_GROUPS.map((group) => ({ ...group, units: group.units.filter((choice) => choice.value !== wanted) })),
    ];
};
