import { FieldHistoryScope } from "../../../../../components/FieldHistory/FieldHistoryProvider";
import { FieldHistoryLabel } from "../../../../../components/FieldHistory/FieldHistoryLabel";

/**
 * One displayed value bound to the resource path it was read from, so field history can mark it
 * and "no changes to the fields shown here" is only said once every shown value is accounted for.
 * Without an id there is nothing to read history from, and the text renders as it always did.
 */
export const BoundValue = ({
    resourceType,
    id,
    path,
    label,
    tone = "inherit",
}: {
    resourceType: string;
    id?: string;
    path: string;
    label: string;
    tone?: "muted" | "inherit";
}) =>
    id ? (
        <FieldHistoryScope resourceType={resourceType} id={id}>
            <FieldHistoryLabel label={label} path={path} tone={tone} />
        </FieldHistoryScope>
    ) : (
        <span>{label}</span>
    );
