import { useState, useEffect } from 'react';
import { SelectControl } from "../../../../components/ui/select-control";
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { InputControl } from '../../../../components/ui/input-control';
import { DismissibleAlert } from '../../../../components/ui/dismissible-alert';
import { Heading } from '../../../../components/ui/heading';
import { Flex, FlexBlock } from '../../../../components/ui/flex';
import { Spacer } from '../../../../components/ui/spacer';
import { Check } from 'lucide-react';
import type { Coverage } from 'fhir/r4';
import './CoveragePage.css';
import StediPayerSearch from './StediPayerSearch';
import { AppHeader, AppSpinner } from '../../../../components';
import { Card, CardContent, CardHeader } from '../../../../components/ui/card.tsx';
import {
    useCoverageServiceContext,
    usePatientServiceContext,
    isUninsuredCoverage,
    type CoverageFormData,
    COVERAGE_TYPE_OPTIONS,
    RELATIONSHIP_OPTIONS,
} from '../../../../services';
import {
    COVERAGE_STATUS_OPTIONS,
    fhirStatusFor,
    statusChoiceOf,
    statusDateConflict,
    type CoverageStatusChoice,
} from '../coverageStatusChoice';
import { patientCacheGuard } from '../../../../utils/cacheOwner';
import { relayServerFailure } from '../../../../utils/fetchFailureMessage';
import { isStediPayerId, matchingSavedStediPayers, normalizeStediPayerId, STEDI_PAYER_NETWORK, withoutStediIdentifier } from '../../../../utils/stediPayerId';
import { hasMixedPayerType, isNoPayerType } from '../../../../utils/coverageKind';
import { STEDI_TEST_PAYER } from '../../../../utils/stediTestFixture';
import { isClaimMdPayerId, readClaimMdPayerId, writeClaimMdPayerId } from '../../../../utils/claimMdPayerId';

const EMPTY_FORM: CoverageFormData = {
    status: 'active',
    type: null,
    subscriberId: '',
    relationship: null,
    periodStart: '',
    periodEnd: '',
    payorName: '',
    stediPayerId: '',
    groupNumber: '',
    planName: '',
    order: '1',
    network: '',
};

const spacerMargin = '24px';

interface CoveragePageProps {
    // Embedded-in-modal: the coverage id ('new' to add) + a back-to-list handler. Absent = routed (useParams/navigate).
    coverageId?: string;
    onExit?: () => void;
    // Drawn inside the list's overlay: Cancel and Save sit at the foot, and the overlay carries the title.
    overlay?: boolean;
    // Replaces the exit after a save, so a host that stays mounted can refresh its list.
    onSaved?: (coverageId?: string) => void;
    editStediPayer?: boolean;
    editClaimMdPayer?: boolean;
    suggestTestPayer?: boolean;
    payerSearchPractice?: string;
}

const CoveragePage = ({
    coverageId: propCoverageId, onExit, overlay = false, onSaved, editStediPayer = false,
    editClaimMdPayer = false, suggestTestPayer = false, payerSearchPractice,
}: CoveragePageProps = {}) => {
    const { coverageId: routeCoverageId } = useParams<{ coverageId: string }>();
    const coverageId = propCoverageId ?? routeCoverageId;
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const isNew = !coverageId || coverageId === 'new';

    // Back-to-list when embedded in a modal; navigate up when routed.
    const exit = () => {
        if (onExit) onExit();
        else navigate('..', { relative: 'path' });
    };

    const { patientState } = usePatientServiceContext();
    const {
        cachedForPatientId: coverageOwner,
        coverageList: rawCoverageList,
        fetchCoverage,
        createCoverage,
        updateCoverage,
        archiveCoverage,
        transformToFhirCoverage,
        transformFromFhirCoverage,
        setLastUpserted,
        setShouldReload,
        isCoverageExpired,
    } = useCoverageServiceContext();
    // The cache outlives a change of patient: read only the patient on screen.
    const coverageGuard = patientCacheGuard(coverageOwner, patientState?.id);
    const coverageList = coverageGuard.list(rawCoverageList);
    // Only a plan in force holds a priority. A cancelled or lapsed Primary used to block adding a new
    // Primary - the overlay opened already warning "a coverage with this priority order already exists"
    // for a patient whose every plan had ended, and Save refused until they picked a lower slot.
    const holdsPriority = (c: Coverage) => c.status === 'active' && !isCoverageExpired?.(c);
    const [formData, setFormData] = useState<CoverageFormData>(() => {
        const preselectedCode = searchParams.get('type');
        const preselectedIsNoPayer = preselectedCode === 'UNINSURED' || preselectedCode === 'SELF';

        let order = EMPTY_FORM.order;
        if (isNew && !preselectedIsNoPayer) {
            const usedOrders = new Set(coverageList.filter(holdsPriority).map(c => c.order ?? 0));
            for (let i = 1; i <= 4; i++) {
                if (!usedOrders.has(i)) { order = String(i); break; }
            }
        }

        if (isNew && preselectedCode) {
            const preselectedType = COVERAGE_TYPE_OPTIONS.find(o => o.code === preselectedCode) ?? null;
            if (preselectedType) return { ...EMPTY_FORM, order, type: preselectedType };
        }
        return { ...EMPTY_FORM, order };
    });
    const [loading, setLoading] = useState(!isNew);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | undefined>();
    const [duplicateOrderWarning, setDuplicateOrderWarning] = useState(false);
    const [claimMdPayerEdit, setClaimMdPayerEdit] = useState<string>();
    const [selectedPayer, setSelectedPayer] = useState<{ stediId: string; name: string }>();

    useEffect(() => {
        if (isNew || !coverageId || !patientState) return;

        const load = async () => {
            setLoading(true);
            try {
                const coverage = await fetchCoverage(coverageId);
                const loaded = transformFromFhirCoverage(coverage);
                setFormData({ ...loaded, status: statusChoiceOf(coverage.status, coverage.period?.end) });
            } catch (err) {
                console.error('Failed to load coverage:', err);
                setError('Could not load coverage. Try again.');
            } finally {
                setLoading(false);
            }
        };

        load();
    }, [coverageId, isNew]);

    useEffect(() => {
        const typeCode = formData.type?.code;
        if (!formData.order || typeCode === 'UNINSURED' || typeCode === 'SELF') {
            setDuplicateOrderWarning(false);
            return;
        }
        const orderNum = parseInt(formData.order, 10);
        const isDuplicate = coverageList.some(c => {
            if (!isNew && c.id === coverageId) return false;
            return holdsPriority(c) && c.order === orderNum;
        });
        setDuplicateOrderWarning(isDuplicate);
    }, [formData.order, formData.type?.code, coverageList, isNew, coverageId]);

    const set = (field: keyof CoverageFormData) => (value: string) =>
        setFormData(prev => ({ ...prev, [field]: value }));

    const coverageTypeConflict = hasMixedPayerType(formData.storedType);
    const matchingPayers = matchingSavedStediPayers(formData.savedPayors, normalizeStediPayerId(formData.stediPayerId));
    const matchedPayer = matchingPayers.length === 1 ? matchingPayers[0] : undefined;
    const isNoPayer = isNoPayerType(formData.type?.code);
    const priorPayors = formData.savedPayors;
    const savedClaimMdId = readClaimMdPayerId({ payor: priorPayors, type: formData.storedType });
    const claimMdPayerId = (claimMdPayerEdit ?? savedClaimMdId).trim();
    const sameInsurer = Boolean(priorPayors?.length)
        && formData.payorName.trim() === (priorPayors?.[0]?.display?.trim() ?? '')
        && (!editStediPayer || !matchedPayer || matchedPayer === priorPayors?.[0]);
    const preservePayors = !editStediPayer && !isNoPayer && sameInsurer;

    const setStediPayerId = (value: string) => {
        setFormData(previous => {
            const matches = matchingSavedStediPayers(previous.savedPayors, normalizeStediPayerId(value));
            return {
                ...previous, stediPayerId: value,
                ...(matches.length === 1 && { payorName: matches[0].display?.trim() ?? '' }),
            };
        });
    };

    const handleSubmit = async () => {
        if (!patientState) {
            setError('Patient information is not loaded.');
            return;
        }

        if (duplicateOrderWarning) {
            setError('A coverage with this priority order already exists. Please select a different priority order.');
            return;
        }

        if (coverageTypeConflict && !formData.typeSelected) {
            setError('Choose the correct coverage type before saving.');
            return;
        }
        const payerId = editStediPayer ? normalizeStediPayerId(formData.stediPayerId) : '';
        if (!isNoPayer && selectedPayer && payerId === selectedPayer.stediId && formData.payorName.trim() !== selectedPayer.name) {
            setError('Choose the insurer that matches this Stedi payer ID. Clear the ID first to choose a different insurer.');
            return;
        }
        if (editStediPayer && !isNoPayer && matchingPayers.length > 1) {
            setError('This payer ID belongs to more than one saved insurer. Clear the saved IDs and enter the verified pair.');
            return;
        }
        if (editStediPayer && !isNoPayer && matchedPayer && formData.payorName.trim() !== (matchedPayer.display?.trim() ?? '')) {
            setError('Use the insurer that matches the saved payer ID, or clear the ID before changing insurers.');
            return;
        }
        if (!isNoPayer && !formData.payorName.trim() && !(editStediPayer && matchedPayer) && !preservePayors) {
            setError('Please enter the insurance company.');
            return;
        }
        if (editStediPayer && !isNoPayer && formData.stediPayerConflict && !payerId) {
            setError('This plan has conflicting saved payer IDs. Enter one, or clear them, before saving.');
            return;
        }
        if (!isNoPayer && payerId && !isStediPayerId(payerId)) {
            setError('Enter the five-letter Stedi payer ID.');
            return;
        }
        if (editClaimMdPayer && !isNoPayer && claimMdPayerId) {
            if (!isClaimMdPayerId(claimMdPayerId)) {
                setError('Enter a Claim.MD payer ID with 1 to 15 letters or numbers.');
                return;
            }
            if (claimMdPayerId === savedClaimMdId && !sameInsurer) {
                setError('Use the insurance company that matches this Claim.MD payer ID, or change the ID.');
                return;
            }
        }

        const resolvePayerTypeVersion = coverageTypeConflict && !isNoPayer ? formData.storedTypeVersion : undefined;
        if (coverageTypeConflict && !isNoPayer && !resolvePayerTypeVersion) {
            setError('Reload the coverage before resolving its type.');
            return;
        }
        const statusChoice = formData.status as CoverageStatusChoice;
        const conflict = isNoPayer ? undefined : statusDateConflict(statusChoice, formData.periodEnd);
        if (conflict) {
            setError(conflict);
            return;
        }

        setSubmitting(true);
        setError(undefined);

        try {
            const fhirCoverage = transformToFhirCoverage({
                ...formData, status: fhirStatusFor(statusChoice),
                ...(!editStediPayer && { stediPayerId: '', stediPayerConflict: false }),
            }, patientState);
            if (preservePayors && priorPayors) fhirCoverage.payor = priorPayors;
            if (editClaimMdPayer && !isNoPayer && claimMdPayerEdit !== undefined) {
                fhirCoverage.payor = writeClaimMdPayerId(fhirCoverage.payor, claimMdPayerId);
            }
            let result;
            if (isNew) {
                // COVERAGE HAS EXACTLY TWO ANSWERS, SO RECORDING A PLAN RETIRES "NONE RIGHT NOW".
                // Marking uninsured already archives every active plan; the reverse did not. With Add
                // Insurance now reachable from an uninsured record, the two could otherwise stand at
                // once and the record would say both things. The direction that was missing is this one.
                //
                // Only for a real payer: saving a no-payer record IS the uninsured answer and must not
                // archive itself.
                if (!isNoPayer) {
                    await Promise.all(
                        coverageList
                            .filter(c => c.status === 'active' && isUninsuredCoverage(c))
                            .map(c => archiveCoverage(c, 'no-longer-applies')),
                    );
                }
                result = await createCoverage(fhirCoverage);
            } else {
                result = await updateCoverage({ ...fhirCoverage, id: coverageId }, resolvePayerTypeVersion);
            }
            setLastUpserted(result.id);
            setShouldReload(true);
            if (onSaved) onSaved(result.id);
            else exit();
        } catch (err) {
            console.error('Failed to save coverage:', err);
            setError(relayServerFailure(err, 'We could not save the insurance. Try again.'));
        } finally {
            setSubmitting(false);
        }
    };

    if (loading) return <AppSpinner />;

    const typeOptions = [
        { label: 'Select type', value: '' },
        ...COVERAGE_TYPE_OPTIONS
            .filter(o => isNoPayer || coverageTypeConflict || !isNoPayerType(o.code))
            .map(o => ({ label: o.display, value: o.code })),
    ];

    const relationshipOptions = [
        { label: 'Select relationship', value: '' },
        ...RELATIONSHIP_OPTIONS.map(o => ({ label: o.display, value: o.code })),
    ];

    const orderOptions = [
        { label: 'Primary', value: '1' },
        { label: 'Secondary', value: '2' },
        { label: 'Tertiary', value: '3' },
        { label: 'Other', value: '4' },
    ];

    return (
        <div>
            {!overlay && (
            <AppHeader showBackButton={!onExit} onBack={onExit}>
                <button
                    type="button"
                    className={`btn btn-green${submitting ? ' btn-busy' : ''}`}
                    disabled={submitting}
                    onClick={handleSubmit}
                >
                    <Check />
                    Save
                </button>
            </AppHeader>
            )}

            {error && !overlay && (
                <>
                    <DismissibleAlert status="error" onDismiss={() => setError(undefined)}>
                        {error}
                    </DismissibleAlert>
                    <Spacer margin={spacerMargin} />
                </>
            )}

            {duplicateOrderWarning && (
                <>
                    <DismissibleAlert status="error">
                        A coverage with this priority order already exists. Please select a different priority order before saving.
                    </DismissibleAlert>
                    <Spacer margin="4" />
                </>
            )}

            {/* Insurance Company card */}
            <Card>
                <CardHeader>
                    <Heading level={5}>Insurer</Heading>
                </CardHeader>
                <CardContent>
                    <SelectControl
                        label="Coverage Type"
                        value={coverageTypeConflict && !formData.typeSelected ? '' : formData.type?.code ?? ''}
                        options={typeOptions}
                        onChange={code => {
                            const opt = COVERAGE_TYPE_OPTIONS.find(o => o.code === code);
                            if (isNoPayerType(opt?.code)) setClaimMdPayerEdit(undefined);
                            setFormData(prev => ({
                                ...prev,
                                type: opt ?? null,
                                typeSelected: Boolean(opt),
                                ...(isNoPayerType(opt?.code) && { payorName: '', stediPayerId: '', stediPayerConflict: false, savedPayors: [] }),
                            }));
                        }}
                    />
                    {coverageTypeConflict && !formData.typeSelected && (
                        <p role="status" className="mt-2">This record has both insurance and self-pay or uninsured codes. Choose the correct coverage type before saving.</p>
                    )}

                    <Spacer margin={spacerMargin} />

                    {/* 🗣️ Spencer, 2026-08-15: *"I don't want patients selecting a list of insurers from a
                        list an org creates. The patient should just have regular fields where they can add
                        any insurance company along with their ID number. No different than any other new
                        patient intake form, or a receptionist looking at their insurance ID card."*

                        🔻 THIS WAS A DROPDOWN OF ORGANIZATIONS ONE PRACTICE HAD CREATED, and it broke the
                        org-agnostic model at its foundation. A patient belongs to no organization and
                        attends several — so their insurer was unenterable the moment it was not on that
                        practice's list ("No Insurance Providers available. Contact Admin"), and the same
                        human's insurer became a different resource at every practice they attend.
                        ⭐ A plain field is what the paper form asks and what the card in their hand says. */}
                    {!isNoPayer && (
                        <>
                            {editStediPayer && payerSearchPractice && (
                                <StediPayerSearch organizationId={payerSearchPractice} onChoose={payer => {
                                    setSelectedPayer(payer);
                                    setError(undefined);
                                    setFormData(previous => ({ ...previous, payorName: payer.name, stediPayerId: payer.stediId }));
                                }} />
                            )}
                            <InputControl
                                label={<>Insurance Company <span className="required-asterisk">*</span></>}
                                help="As it appears on the insurance card."
                                value={formData.payorName}
                                onChange={value => set('payorName')(value ?? '')}
                            />
                            {editStediPayer && <>
                            <Spacer margin={spacerMargin} />
                            <InputControl
                                label="Stedi payer ID (optional)"
                                help={<>Look up the insurer’s payer ID in the <a className="underline" href={STEDI_PAYER_NETWORK} target="_blank" rel="noopener noreferrer">Stedi Payer Network</a>.</>}
                                value={formData.stediPayerId}
                                onChange={value => setStediPayerId(value ?? '')}
                                autoCapitalize="characters"
                                spellCheck={false}
                            />
                            {suggestTestPayer && <button type="button" className="btn btn-blue-ghost-sm" onClick={() => setFormData(previous => ({
                                ...previous,
                                stediPayerId: STEDI_TEST_PAYER,
                                payorName: matchingSavedStediPayers(previous.savedPayors, STEDI_TEST_PAYER)[0]?.display?.trim() || 'Humana',
                            }))}>Use Humana test payer</button>}
                            {(formData.stediPayerConflict || matchedPayer) && (
                                <div role="status" className="mt-2">
                                    {formData.stediPayerConflict && (
                                        <p>Enter a saved payer ID to show its insurer. Verify the insurer name and ID if you enter a new pair.</p>
                                    )}
                                    <button type="button" className="btn btn-blue-ghost" onClick={() => setFormData(prev => ({
                                        ...prev, stediPayerId: '', stediPayerConflict: false,
                                        savedPayors: prev.savedPayors?.map(withoutStediIdentifier),
                                    }))}>
                                        Clear saved Stedi payer IDs
                                    </button>
                                </div>
                            )}
                            </>}
                            {editClaimMdPayer && <>
                                <Spacer margin={spacerMargin} />
                                <InputControl
                                    label="Claim.MD payer ID (optional)"
                                    help="Enter the payer ID listed in Claim.MD."
                                    value={claimMdPayerEdit ?? savedClaimMdId}
                                    onChange={value => setClaimMdPayerEdit(value ?? '')}
                                    spellCheck={false}
                                />
                            </>}
                        </>
                    )}
                </CardContent>
            </Card>

            <Spacer margin={spacerMargin} />

            {!isNoPayer && (
                <Card>
                    <CardHeader>
                        <Heading level={5}>Coverage Details</Heading>
                    </CardHeader>
                    <CardContent>
                        <InputControl
                            label="Member / Subscriber ID"
                            value={formData.subscriberId}
                            onChange={(val: string | undefined) => set('subscriberId')(val ?? '')}
                            placeholder="e.g. XYZ123456789"
                        />

                        <Spacer margin={spacerMargin} />

                        <SelectControl
                            label="Relationship to Subscriber"
                            value={formData.relationship?.code ?? ''}
                            options={relationshipOptions}
                            onChange={code => {
                                const opt = RELATIONSHIP_OPTIONS.find(o => o.code === code);
                                setFormData(prev => ({ ...prev, relationship: opt ?? null }));
                            }}
                        />

                        <Spacer margin={spacerMargin} />

                        <SelectControl
                            label="Priority Order"
                            value={formData.order}
                            options={orderOptions}
                            onChange={set('order')}
                        />

                        <Spacer margin={spacerMargin} />

                        <Flex gap={4}>
                            <FlexBlock>
                                <InputControl
                                    type="date"
                                    label="Effective From"
                                    value={formData.periodStart}
                                    onChange={(val: string | undefined) => set('periodStart')(val ?? '')}
                                />
                            </FlexBlock>
                            <FlexBlock>
                                <InputControl
                                    type="date"
                                    label="Effective To"
                                    value={formData.periodEnd}
                                    onChange={(val: string | undefined) => set('periodEnd')(val ?? '')}
                                />
                            </FlexBlock>
                        </Flex>

                        <Spacer margin={spacerMargin} />

                        <SelectControl
                            label="Status"
                            value={formData.status}
                            options={COVERAGE_STATUS_OPTIONS}
                            onChange={set('status')}
                        />
                    </CardContent>
                </Card>
            )}

            {!isNoPayer && (
                <>
                <Spacer margin={spacerMargin} />
                <Card>
                    <CardHeader>
                        <Heading level={5}>Plan Information</Heading>
                    </CardHeader>
                    <CardContent>
                        <InputControl
                            label="Group Number"
                            value={formData.groupNumber}
                            onChange={(val: string | undefined) => set('groupNumber')(val ?? '')}
                            placeholder="e.g. 98765"
                        />

                        <Spacer margin={spacerMargin} />

                        <InputControl
                            label="Plan Name"
                            value={formData.planName}
                            onChange={(val: string | undefined) => set('planName')(val ?? '')}
                            placeholder="e.g. Blue PPO 2500"
                        />

                        <Spacer margin={spacerMargin} />

                        <InputControl
                            label="Network"
                            value={formData.network}
                            onChange={(val: string | undefined) => set('network')(val ?? '')}
                            placeholder="e.g. Blue PPO"
                        />
                    </CardContent>
                </Card>
                </>
            )}

            <Spacer margin={spacerMargin} />

            {/* In the overlay the refusal sits beside Save, where the press was made. */}
            {overlay && error && (
                <>
                    <DismissibleAlert status="error" onDismiss={() => setError(undefined)}>
                        {error}
                    </DismissibleAlert>
                    <Spacer margin="4" />
                </>
            )}

            {overlay && (
                <div className="coverage-form__actions">
                    <button type="button" className="btn btn-red" disabled={submitting} onClick={exit}>
                        Cancel
                    </button>
                    <button
                        type="button"
                        className={`btn btn-green${submitting ? ' btn-busy' : ''}`}
                        disabled={submitting}
                        onClick={handleSubmit}
                    >
                        <Check />
                        Save
                    </button>
                </div>
            )}
        </div>
    );
};

export default CoveragePage;
