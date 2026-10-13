// src/pages/DashboardPage/BillingPage/BillingExportPage.tsx
// (Billing-Aware Export), Task 10 - the CLIENT surface a biller uses to pull a date-ranged
// export of completed visits and charges (CSV or JSON) for their own billing/claims workflow. This page
// owns no fetch/query logic of its own: filters + validation + the browser-download step only. The
// actual GET + blob fetch lives in Task 9's BillingExportService (useBillingExportServiceContext),
// mounted by Task 11. Radix ui/* + Tailwind + lucide only - no @wordpress/components.
import { useMemo, useState } from 'react';
import type { Practitioner } from 'fhir/r4';
import { Download, Loader2 } from 'lucide-react';
import { Input } from '../../../components/ui/input';
import { Label } from '../../../components/ui/label';
import { Alert, AlertDescription } from '../../../components/ui/alert';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '../../../components/ui/select';
import SearchSelect, { type SearchSelectOption } from '../../../components/SearchSelect/SearchSelect';
import { useFhirPractitioners } from '../../../hooks';
import { useBillingExportServiceContext } from '../../../services/BillingExportService.tsx';
import { formatFhirHumanName } from '../../../utils/fhirHumanName.tsx';
import { downloadBlob } from '../../../utils/downloadBlob';
import { appointmentTypes } from '../../../config/appointmentTypes';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import './BillingExportPage.css';

// Sentinel for the encounter-type Select's "no filter" state. Radix forbids an empty-string
// SelectItem value (that's reserved to mean "cleared / show placeholder"), so "all" stands in and is
// translated back to `undefined` before it reaches BillingExportFilters - same convention UsersPage
// already uses for its status filter.
const ALL_ENCOUNTER_TYPES = 'all';

const BillingExportPage = () => {
    const { practitionersList } = useFhirPractitioners();
    const { downloadBillingExport } = useBillingExportServiceContext();

    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');

    // Provider filter: once a practitioner is picked, the SearchSelect swaps for a chip (mirrors
    // InvoiceEditor's selected-patient pattern) with a "All providers" action that clears it - that IS
    // the "All providers option that clears the filter" the surface needs, adapted to how SearchSelect
    // actually behaves (a type-ahead that only shows results once the box has text, not a static
    // dropdown - see the Task 10 report for why a literal in-list "All providers" row doesn't fit it).
    const [provider, setProvider] = useState('');
    const [providerLabel, setProviderLabel] = useState('');
    const [providerQuery, setProviderQuery] = useState('');

    const [encounterType, setEncounterType] = useState(ALL_ENCOUNTER_TYPES);

    const [downloadingCsv, setDownloadingCsv] = useState(false);
    const [downloadingJson, setDownloadingJson] = useState(false);
    const [error, setError] = useState<string>();

    // Provider options - a local filter over the already-loaded org roster (useFhirPractitioners
    // autoloads on mount), mirroring AppointmentsPage's practitioner SearchSelect: only populated once
    // the biller types something, multi-term substring match against the display name, capped to 10.
    const practitionerOptions: SearchSelectOption[] = practitionersList
        .map((entry) => entry.practitioner)
        .filter((practitioner): practitioner is Practitioner & { id: string } => Boolean(practitioner.id))
        .map((practitioner) => ({
            value: practitioner.id,
            label: formatFhirHumanName(practitioner.name, { emptyText: 'Unnamed practitioner' }),
        }));

    const normalizedProviderSearchTerms = useMemo(
        () => providerQuery.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean),
        [providerQuery],
    );

    const providerSearchOptions = normalizedProviderSearchTerms.length === 0
        ? []
        : practitionerOptions
            .filter((option) => {
                const normalizedLabel = option.label.toLocaleLowerCase();
                return normalizedProviderSearchTerms.every((term) => normalizedLabel.includes(term));
            })
            .sort((left, right) => left.label.localeCompare(right.label))
            .slice(0, 10);

    const clearProvider = () => {
        setProvider('');
        setProviderLabel('');
        setProviderQuery('');
    };

    const bothDatesSet = from !== '' && to !== '';
    const rangeInvalid = bothDatesSet && from > to;
    const busy = downloadingCsv || downloadingJson;
    const canDownload = bothDatesSet && !rangeInvalid && !busy;

    const handleDownload = async (format: 'csv' | 'json') => {
        if (!canDownload) return;
        const setDownloading = format === 'csv' ? setDownloadingCsv : setDownloadingJson;
        setDownloading(true);
        setError(undefined);
        try {
            const result = await downloadBillingExport({
                start: from,
                end: to,
                provider: provider || undefined,
                encounterType: encounterType === ALL_ENCOUNTER_TYPES ? undefined : encounterType,
                format,
            });
            downloadBlob(result.blob, result.filename);
        } catch (err) {
            console.error(`Error downloading billing export (${format}):`, err);
            setError(relayServerFailure(err, 'Failed to download the export. Please try again.'));
        } finally {
            setDownloading(false);
        }
    };

    return (
        <div>
            <div className="flex items-center justify-between">
                <h1 className="ak-page-title">Export</h1>
            </div>

            <div className="ak-page-body">
            <section className="ak-card ak-card--panel billing-export space-y-3">
                <div className="ak-card__header border-b">
                    <h2 className="ak-section-title">Billing export</h2>
                    <p className="ak-card__description max-w-md">
                        Exports completed visits and charges in the range for your biller. No claims are
                        generated.
                    </p>
                </div>
                {error && (
                    <Alert variant="destructive">
                        <AlertDescription>{error}</AlertDescription>
                    </Alert>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                        <Label htmlFor="billing-export-from">From</Label>
                        <Input
                            id="billing-export-from"
                            type="date"
                            value={from}
                            max={to || undefined}
                            onChange={(event) => setFrom(event.target.value)}
                            required
                        />
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="billing-export-to">To</Label>
                        <Input
                            id="billing-export-to"
                            type="date"
                            value={to}
                            min={from || undefined}
                            onChange={(event) => setTo(event.target.value)}
                            required
                        />
                    </div>
                </div>
                {rangeInvalid && (
                    <p className="ak-field-error">
                        End date must be on or after the start date.
                    </p>
                )}

                <div className="grid gap-3">
                    <div className="space-y-1">
                        <Label>Provider (optional)</Label>
                        {provider ? (
                            <div className="ak-field-shell flex items-center justify-between gap-2">
                                <span>{providerLabel}</span>
                                <button
                                    type="button"
                                    className="btn btn-blue-ghost-sm"
                                    onClick={clearProvider}
                                >
                                    All providers
                                </button>
                            </div>
                        ) : (
                            <SearchSelect
                                value={providerQuery}
                                options={providerSearchOptions}
                                placeholder="Search providers by name… (blank = all providers)"
                                ariaLabel="Search providers"
                                noResultsText="No matching providers found."
                                onValueChange={setProviderQuery}
                                onSelect={(option) => {
                                    setProvider(option.value);
                                    setProviderLabel(option.label);
                                    setProviderQuery('');
                                }}
                            />
                        )}
                    </div>

                    <div className="space-y-1">
                        <Label htmlFor="billing-export-encounter-type">Encounter type (optional)</Label>
                        <Select value={encounterType} onValueChange={setEncounterType}>
                            <SelectTrigger id="billing-export-encounter-type" className="w-full">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value={ALL_ENCOUNTER_TYPES}>All types</SelectItem>
                                {appointmentTypes.map((item) => (
                                    <SelectItem key={item.code} value={item.code}>
                                        {item.display}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                </div>

                <div className="flex justify-end gap-[9px] pt-2">
                    <button type="button" className="btn btn-blue-ghost-sm" onClick={() => handleDownload('csv')} disabled={!canDownload}>
                        {downloadingCsv ? <Loader2 className="animate-spin" /> : <Download />}
                        Download CSV
                    </button>
                    <button
                        type="button"
                        className="btn btn-blue-ghost"
                        onClick={() => handleDownload('json')}
                        disabled={!canDownload}
                    >
                        {downloadingJson ? <Loader2 className="animate-spin" /> : <Download />}
                        Download JSON
                    </button>
                </div>
            </section>
            </div>
        </div>
    );
};

export default BillingExportPage;
