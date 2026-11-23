import { v4 as uuidv4 } from 'uuid';
import { TextareaControl } from "../../../../components/ui/textarea-control";
import { CustomSelectControl } from "../../../../components/ui/custom-select-control";
import { RadioControl } from "../../../../components/ui/radio-control";
import { Panel, PanelBody } from "../../../../components/ui/panel";
import { SelectControl } from "../../../../components/ui/select-control";
import FieldTypeSelect from "./FieldTypeSelect";
import { Scrollable } from "../../../../components/ui/scrollable";
import type { CustomSelectOption } from "../../../../components/ui/custom-select-control";
import { Card, CardBody } from '../../../../components/ui/wp-card';
import DiscardChangesDialog from '../../../../components/DiscardChangesDialog/DiscardChangesDialog';
import { InputControl } from '../../../../components/ui/input-control';
import { Divider } from '../../../../components/ui/divider';
import { DismissibleAlert } from '../../../../components/ui/dismissible-alert';
import { Heading } from '../../../../components/ui/heading';
import { Flex, FlexItem, FlexBlock } from '../../../../components/ui/flex';
import { Spacer } from '../../../../components/ui/spacer';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
    ContactPoint,
    Organization,
    Questionnaire,
    QuestionnaireItem,
    QuestionnaireItemAnswerOption,
    QuestionnaireItemEnableWhen,
    Coding
} from 'fhir/r4';
import {
    ExtendedQuestionnaireItem,
    ExtendedQuestionnaireItemAnswerOption,
    ExtendedQuestionnaireItemEnableWhen,
    ExtendedQuestionnaireItemInitial,
    IValueSet,
    useAuthServiceContext,
    useQuestionnaireServiceContext,
    useValueSetServiceContext
} from '../../../../services';
import {
    AppSpinner,
    FhirCode,
    FhirCodeableConcept,
    FhirCodeDisplay,
    FhirPeriod
} from '../../../../components';
import { Controller, FormProvider, useFieldArray, useForm, useWatch } from 'react-hook-form';
import QuestionnairePreview from './QuestionnairePreview/QuestionnairePreview.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../../../components/ui/tabs';
import FieldTypeAssist from '../../../../components/FieldTypeAssist/FieldTypeAssist';
import BooleanInitialControl from './BooleanInitialControl';
import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, MoreHorizontal, PlusCircle } from 'lucide-react';
import UcumUnitSearch from '../../../../components/UcumUnitSearch/UcumUnitSearch.tsx';
import { useState, useEffect, useMemo, useRef } from 'react';
import { Trash2 } from 'lucide-react';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle
} from '../../../../components/ui/dialog.tsx';
import { Button as UiButton } from '../../../../components/ui/button.tsx';
import {
    Accordion,
    AccordionContent,
    AccordionItem,
    AccordionTrigger
} from '../../../../components/ui/accordion.tsx';
import { Info } from 'lucide-react';
import { buildPublicFormSnapshot } from '../../../../utils/publicFormSnapshot.ts';
import { isPublicFormDraft } from '../../../../utils/publicFormKind.ts';
import { isHiddenTextField, isUrlParameterName } from '../../../../utils/publicFormUrlField';
import { publicFormAsksForEmail } from '../../../../utils/publicFormAsksForEmail';
import { usePublicFormService } from '../../../../services/PublicFormService.tsx';
import FieldWidthControl from './FieldWidthControl.tsx';
import { PublishedFormUpdateReview } from './PublishedFormUpdateReview.tsx';
import { PublishHeaderAction, publishIsOffered } from './PublishHeaderAction';
import AddFieldDialog from './AddFieldDialog.tsx';
import MoveFieldDialog from './MoveFieldDialog.tsx';
import FieldPalette from './FieldPalette';
import { DropdownMenu, DropdownMenuItem } from '../../../../components/ui/dropdown-menu';
import {
    AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
    AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '../../../../components/ui/alert-dialog';
import './FormEditor.css';
import {
    ANSWER_TYPE_LABELS,
    CONDITION_OPERATOR_LABELS,
    DISPLAY_AS_LABELS,
    ENABLE_BEHAVIOR_LABELS,
    fieldName,
    fieldTypeKeyOf,
    fieldTypePatch,
    listFields,
    namedFieldType,
    withPlainLabels
} from './builderFields.ts';
import { moveItemInTree, moveWithinList } from '../../../../utils/questionnaireReorder';
import { useIsPhoneWidth } from '../../../../hooks/useIsPhoneWidth';
import { describePublicFormChanges, PublicFormSnapshot } from '../../../../utils/publicFormChanges.ts';
import { savePublicForm, getPublicForms } from '../../../../utils/wpAdminApi.ts';
import { invalidatePaginatorContext } from '../../../../services/PaginatorService.tsx';
import { isWpAdminMount } from '../../../../utils/mountContext.ts';
import { isHostedMount, PUBLIC_FORMS_NEED_WORDPRESS } from '../../../../utils/hostedMount.ts';
import { AKASHIC_ANSWER_CODE_SYSTEM, deriveAnswerOptionCode, isLoincOwnedOption } from '../../../../utils/questionnaireAnswerCode';
// - WordPress's ToggleControl, swapped for the ui/* adapter. Same props, same JSX;
// only `__nextHasNoMarginBottom` is dropped, which means nothing outside WordPress.
import { ToggleControl } from '../../../../components/ui/toggle-control';
import { describeWriteFailure } from '../../../../utils/fetchFailureMessage';
import { resolveUnansweredPublish, UNANSWERED_PUBLISH_COPY, wasUnanswered } from '../../../../utils/unansweredPublish.ts';

// The FHIR validator answers in its own notation ("ERROR: ... at Questionnaire.item[1]..."); name the
// question it pointed at and say what the owner can do instead.
export const formSaveFailure = (error: unknown, sent?: Questionnaire): string => {
    const message = String((error as { message?: unknown } | null | undefined)?.message ?? '');
    if (!/(^|\s)ERROR:/.test(message)) return describeWriteFailure(error, 'We could not save this form');
    const index = /Questionnaire\.item\[(\d+)\]/.exec(message)?.[1];
    const text = index === undefined ? undefined : sent?.item?.[Number(index)]?.text?.trim();
    const which = text ? `the question "${text}"` : 'one of its questions';
    return `We could not save this form because of ${which}. Check its answer choices, or delete the question and add it again.`;
};

const QuestionnaireEditor = () => {
    const { templateId, id, loincId } = useParams<{ templateId: string; id: string; loincId: string; }>();
    const navigate = useNavigate();
    const location = useLocation();
    const { state } = location;
    // Created from the Public forms tab; the saved form then carries its public tag instead.
    const createdAsPublicForm = !!(state as { publicForm?: boolean } | null)?.publicForm;
    const { wpOrganization, currentOrganization, getValidToken } = useAuthServiceContext();
    const {
        fetchQuestionnaire,
        transformToFhirQuestionnaire,
        transformFromFhirQuestionnaire,
        transformToFhirQuestionnaireItem,
        transformFromFhirQuestionnaireItem,
        createQuestionnaire,
        updateQuestionnaire,
        findItemByLinkId,
        setLastUpserted,
        setShouldReload,
        setUnsaved,
        setQuestionnaireList,
        convertFromLFormsToQuestionnaire,
        setTemplateList,
        fetchQuestionnaireTemplatesWithPolling,
        templateBundle
    } = useQuestionnaireServiceContext();
    const { fetchValueSet, valueSetUrls, fetchFromLoinc } = useValueSetServiceContext();
    const { publishPublicForm, listPublicForms, getPublishedSnapshot } = usePublicFormService();

    const [loading, setLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    // One dialog for the whole page: it explains what Score IS, not this option's value, so the copy is
    // identical for every option and a single boolean is enough.
    const [scoreInfoOpen, setScoreInfoOpen] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();
    const [questionnaire, setQuestionnaire] = useState<Questionnaire | undefined>(undefined);

    // THERE IS NO PER-FORM CAPTCHA STATE ANY MORE. It briefly existed as an option defaulted ON;
    // Spencer replaced that the same day - *"we should just force captcha in all public forms"* - because
    // the captcha became the deterministic bot FLOOR once the form-mint secret went away with the iframe,
    // and a floor a practice can switch off is not a floor. The server decides, and it always says yes.
    const [publishing, setPublishing] = useState(false);
    // A first publish moves the page to the saved form; its outcome comes along so it is still shown there.
    const [publishError, setPublishError] = useState<string | undefined>((state as { publishError?: string } | null)?.publishError);
    const lastPublishError = useRef<string | undefined>(undefined);
    const saveInFlight = useRef(false);
    useEffect(() => {
        // Shown once: cleared from the history entry so a reload does not repeat it.
        if ((state as { publishError?: string } | null)?.publishError) navigate(location.pathname + location.search, { replace: true, state: null });
        // Once, on arrival.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const [publishedFormHandle, setPublishedFormHandle] = useState<string | undefined>(undefined);
    const [unpublishedFormHandle, setUnpublishedFormHandle] = useState<{ questionnaireId: string; formHandle: string } | undefined>(undefined);
    // A public form keeps its public settings while unpublished; only its handle goes away.
    const [publicKind, setPublicKind] = useState(false);
    const isPublic = publicKind || !!publishedFormHandle || isPublicFormDraft(questionnaire) || (id === 'new' && createdAsPublicForm);
    const [previewOpen, setPreviewOpen] = useState(false);
    const [reviewingUpdate, setReviewingUpdate] = useState<PublicFormSnapshot | undefined>(undefined);
    const [liveSnapshot, setLiveSnapshot] = useState<PublicFormSnapshot | undefined>(undefined);
    const [selectedItem, setSelectedItem] = useState<ExtendedQuestionnaireItem | null>(null);
    const [segment, setSegment] = useState<'details' | 'items'>(id && id !== 'new' ? 'items' : 'details');
    // A save stopped for a missing status opens Form Settings; once it has rendered, the Status control takes focus.
    const [focusStatus, setFocusStatus] = useState(false);
    const [fieldTab, setFieldTab] = useState<'add' | 'settings'>('add');
    const [paletteOpen, setPaletteOpen] = useState(false);
    const [assistFieldPath, setAssistFieldPath] = useState<string | null>(null);
    // Undefined group adds at the end of the form; a group adds at the end of that group.
    const [addFieldTarget, setAddFieldTarget] = useState<{
        group?: ExtendedQuestionnaireItem; beforeLinkId?: string; initialType?: string;
    } | null>(null);
    const [movingField, setMovingField] = useState(false);
    const [deleteTarget, setDeleteTarget] = useState<ExtendedQuestionnaireItem | null>(null);
    // The design as last loaded or saved. Structural edits reset the form's own baseline, so isDirty
    // cannot say whether leaving would drop work; the FHIR shape of the values can.
    const savedDesign = useRef<string | null>(null);
    const [confirmingLeave, setConfirmingLeave] = useState(false);
    const leaveEditor = () => navigate(templateId ? '../../..' : loincId ? '../..' : '..', {
        relative: 'path',
        state: { returningFromDetail: true, formsTab: isPublic ? 'public' : 'clinical' },
    });
    const [settingsSheetOpen, setSettingsSheetOpen] = useState(false);
    const isPhone = useIsPhoneWidth();

    const spacerMargin = '24px';
    const isNew = id === 'new';
    const hostedLock = isHostedMount();
    // The form's kind decides which editor this is, so an existing form is read before the editor renders.
    const [kindCheck, setKindCheck] = useState<'checking' | 'known' | 'failed'>(
        !isNew && !templateId && !loincId ? 'checking' : 'known',
    );

    // Item fields are addressed by paths built at runtime, so the form is typed by path, not by shape.
    const methods = useForm<Record<string, any>>({
        defaultValues: {
            // A public form is never assignable, so until it is published it is a draft to FHIR as well.
            status: isNew && createdAsPublicForm ? 'draft' : '',
            title: '',
            url: '',
            name: '',
            experimental: false,
            subjectType: [],
            publisher: '',
            description: '',
            purpose: '',
            copyright: '',
            versionId: '',
            code: [],
            tags: [],
            contact: [],
            signatureRequired: false,
            signatureType: [],
            autoAssignTrigger: 'off',
            item: []
        }
    });

    const { control, handleSubmit, setValue, getValues, watch, reset } = methods;
    useEffect(() => {
        if (!focusStatus || segment !== 'details') return;
        setFocusStatus(false);
        methods.setFocus('status');
    }, [focusStatus, segment, methods]);
    // A new form's baseline is its empty defaults; a loaded one replaces this when it arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => { if (savedDesign.current === null) savedDesign.current = JSON.stringify(transformToFhirQuestionnaire(getValues(), true)); }, []);
    const previewMethods = useForm<Record<string, any>>({ defaultValues: {} });

    // react-hook-form only resolves watch() against a *literal* field path. Every questionnaire-item
    // path here is built at runtime from the item's own `path`, so the call falls through to the
    // readonly-array overload and the result is typed as an array of every possible field value.
    // Downstream that made `type === 'group'` and its ~25 siblings look like comparisons between an
    // array and a string, which is where 40 "no overlap" errors and 40 unmatched overloads came from.
    // None of it reflected runtime, where watch(name) returns that one field's value. Reading through
    // this helper keeps the runtime call identical and lets each site state the type it expects.
    const watchPath = <T,>(fieldPath: string): T =>
        (watch as unknown as (name: string) => unknown)(fieldPath) as T;

    // getValues has the same literal-path constraint as watch, and the same runtime behaviour.
    const getValuesPath = <T,>(fieldPath: string): T =>
        (getValues as unknown as (name: string) => unknown)(fieldPath) as T;

    const contactFieldArray = useFieldArray({ control, name: 'contact' })

    const items = useWatch({
        control,
        name: 'item',
        defaultValue: []
    });

    /**
     * THE THREE STATUSES A QUESTIONNAIRE LIBRARY HAS, and the fourth that FHIR has and it does not.
     *
     * `publication-status` is HL7's value set and it carries `unknown` - *the status of this resource
     * is not known* - which is a true thing to be able to say about a resource somebody else
     * published, and a meaningless thing to choose about a form this practice is authoring in front
     * of you. MEASURED walking B8: the picker offered it as a fourth peer of Draft, Active and
     * Retired, with nothing to say it means something different in kind.
     *
     * Narrowed here rather than in `ValueSetService`: the value set is FHIR's and correct, and other
     * readers of it may legitimately want all four. What is wrong is offering all four HERE.
     */
    const LIBRARY_STATUSES = ['draft', 'active', 'retired'];

    // value sets
    const [signatureType, setSignatureType] = useState<IValueSet[]>([]);
    const [publicationStatus, setPublicationStatus] = useState<IValueSet[]>([]);
    const [resourceTypes, setResourceTypes] = useState<IValueSet[]>([]);
    const [itemType, setItemType] = useState<IValueSet[]>([]);
    const [questionnaireEnableOperator, setQuestionnaireEnableOperator] = useState<IValueSet[]>([]);
    const [questionnaireEnableBehavior, setQuestionnaireEnableBehavior] = useState<IValueSet[]>([]);
    const [questionnaireItemControl, setQuestionnaireItemControl] = useState<IValueSet[]>([]);
    const [, setChoiceListOrientation] = useState<IValueSet[]>([]);
    const [, setQuestionnaireUsageMode] = useState<IValueSet[]>([]);

    useEffect(() => {
        const loadValueSets = async () => {
            const [
                signatureTypeValueSet,
                publicationStatusValueSet,
                resourceTypesValueSet,
                itemTypeValueSet,
                questionnaireEnableOperatorValueSet,
                questionnaireEnableBehaviorValueSet,
                questionnaireItemControlValueSet,
                choiceListOrientationValueSet,
                questionnaireUsageModeValueSet,
            ] = await Promise.all([
                fetchValueSet(valueSetUrls.signatureType),
                fetchValueSet(valueSetUrls.publicationStatus),
                fetchValueSet(valueSetUrls.resourceTypes),
                fetchValueSet(valueSetUrls.itemType),
                fetchValueSet(valueSetUrls.questionnaireEnableOperator),
                fetchValueSet(valueSetUrls.questionnaireEnableBehavior),
                fetchValueSet(valueSetUrls.questionnaireItemControl, true),
                fetchValueSet(valueSetUrls.choiceListOrientation),
                fetchValueSet(valueSetUrls.questionnaireUsageMode),
            ]);

            setSignatureType(signatureTypeValueSet);
            // Narrowed on the way in, so every reader of `publicationStatus` on this page gets the
            // three rather than each site remembering to filter.
            setPublicationStatus(
                publicationStatusValueSet.filter((option: IValueSet) => LIBRARY_STATUSES.includes(option.code as string)),
            );
            setResourceTypes(resourceTypesValueSet);
            setItemType(itemTypeValueSet);
            setQuestionnaireEnableOperator(questionnaireEnableOperatorValueSet);
            setQuestionnaireEnableBehavior(questionnaireEnableBehaviorValueSet);
            setQuestionnaireItemControl(questionnaireItemControlValueSet);
            setChoiceListOrientation(choiceListOrientationValueSet);
            setQuestionnaireUsageMode(questionnaireUsageModeValueSet);
        };

        loadValueSets();
    }, [fetchValueSet, valueSetUrls]);

    useEffect(() => {
        const loadQuestionnaire = async () => {
            if ((isNew && !loincId && !templateId) || questionnaire) return;

            const { questionnaire: questionnaireState, template: templateState } = state ?? {};

            if (questionnaireState) {
                const formData = transformFromFhirQuestionnaire(questionnaireState);

                reset(formData);
                savedDesign.current = JSON.stringify(transformToFhirQuestionnaire(formData, true));
                setQuestionnaire(questionnaireState);
                return;
            }

            if (templateState) {
                const formData = transformFromFhirQuestionnaire(templateState);

                reset(formData);
                savedDesign.current = JSON.stringify(transformToFhirQuestionnaire(formData, true));
                setQuestionnaire(templateState);
                return;
            }

            setLoading(true);

            try {
                let loadedQuestionnaire: Questionnaire | undefined;

                if (isNew && loincId) {
                    const response = await fetchFromLoinc(loincId);

                    if ((response as { type?: string }).type === 'LOINC') {
                        loadedQuestionnaire = convertFromLFormsToQuestionnaire(response) as Questionnaire;
                    } else {
                        loadedQuestionnaire = response;
                    }
                } else if (isNew && templateId) {
                    loadedQuestionnaire = await fetchQuestionnaire(templateId);
                } else if (!isNew && id) {
                    loadedQuestionnaire = await fetchQuestionnaire(id);
                }

                if (!loadedQuestionnaire) throw new Error('No questionnaire to load');
                const transformedQuestionnaire = transformFromFhirQuestionnaire(loadedQuestionnaire);
                reset(transformedQuestionnaire);
                savedDesign.current = JSON.stringify(transformToFhirQuestionnaire(transformedQuestionnaire, true));
                setQuestionnaire(loadedQuestionnaire);
            } catch (error) {
                console.error('Failed to load questionnaire:', error);
                setError('Could not load questionnaire. Try again.');
            } finally {
                setLoading(false);
            }
        };

        loadQuestionnaire();
    }, [id, loincId, isNew, fetchFromLoinc]);

    /**
 * RE-HYDRATE THE PUBLISHED HANDLE FROM THE RECORD -, Spencer's ruling.
 *
 * A previously-published form has to read as published (and offer Update) on load. That
 * used to be read from a WordPress option, which is the duplicate the ruling deletes: it is unreadable
 * from akashic.health, it needed a wp-admin nonce, and it carried the org's mint secret beside it.
 * Dropping the `isWpAdminMount()` gate is the visible half of the fix - the standalone client can
 * now see its own published forms.
 *
 * THE WORDPRESS FALLBACK IS TRANSITIONAL AND HAS A STATED END. Registrations written before the
 * org index existed have no index item, so the API cannot list them until they are next published -
 * and without this an existing form would read as unpublished in the editor the moment
 * the endpoint deploys. Two orgs have one today.
 * It is a FALLBACK, never a source: the API answer wins whenever it has one, so a re-publish moves a
 * form onto the record permanently. Delete this branch after the pre-beta data wipe - by then every
 * form has been re-published and the option is dead.
 */
    useEffect(() => {
        const qid = questionnaire?.id;
        // The editor is reused across forms: nothing learned about the last form may carry to this one.
        setPublishedFormHandle(undefined);
        setUnpublishedFormHandle(undefined);
        setPublicKind(false);
        if (!qid) return;
        let cancelled = false;
        (async () => {
            let registryAnswered = false;
            try {
                const forms = await listPublicForms();
                const match = forms.find((form) => form.questionnaireId === qid && form.active);
                if (cancelled) return;
                registryAnswered = true;
                if (forms.some((form) => form.questionnaireId === qid)) {
                    setPublicKind(true);
                    const retired = forms.filter((form) => form.questionnaireId === qid && !form.active)
                        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]?.formHandle;
                    if (retired) setUnpublishedFormHandle({ questionnaireId: qid, formHandle: retired });
                    // The registry knows this form, so it decides: a WordPress record an unpublish left behind is not a publication.
                    if (match) setPublishedFormHandle(match.formHandle);
                    setKindCheck('known');
                    return;
                }
            } catch {
                // fall through to the transitional read below
            }

            if (cancelled) return;
            if (!isWpAdminMount()) {
                setKindCheck((current) => (current === 'checking' ? (registryAnswered ? 'known' : 'failed') : current));
                return;
            }
            // The kind is not known until the WordPress record has also answered.
            let legacyPublished = false;
            try {
                const { forms } = await getPublicForms({ getToken: getValidToken, organizationId: currentOrganization?.id });
                if (!cancelled && forms[qid]?.handle) {
                    legacyPublished = true;
                    setPublicKind(true);
                    setPublishedFormHandle(forms[qid].handle);
                }
            } catch {
                // the registry's answer stands; with no answer from either, the kind stays unknown
            }
            if (cancelled) return;
            setKindCheck((current) => (current === 'checking' ? (registryAnswered || legacyPublished ? 'known' : 'failed') : current));
        })();
        return () => { cancelled = true; };
    }, [questionnaire?.id, listPublicForms, getValidToken, currentOrganization?.id]);

    useEffect(() => {
        const loadTemplates = async () => {
            try {
                await fetchQuestionnaireTemplatesWithPolling();
            } catch (error) {
                console.error('Failed to load questionnaire templates:', error);
                setError(`Could not load questionnaire templates. Try again.`);
            }
        };

        if (!templateBundle) {
            loadTemplates();
        }
    }, [fetchQuestionnaireTemplatesWithPolling, templateBundle]);

    // A press that fails the form's own checks says what is missing instead of doing nothing.
    const onInvalid = (errors: Record<string, unknown>) => {
        setSuccess(undefined);
        if (errors.title) {
            setError(`Add a ${isPublic ? 'form' : 'questionnaire'} name first.`);
            setSegment('details');
        } else if (errors.status) {
            setError('Choose a status before you save the form.');
            setSegment('details');
            setFocusStatus(true);
        } else {
            setError('Every field needs its text. Fill in the empty ones first.');
        }
    };

    const validUrlParameters = (fields: ExtendedQuestionnaireItem[] = []): boolean => {
        if (!isPublic) return true;
        const pending = [...fields];
        while (pending.length) {
            const field = pending.pop()!;
            const parameter = field.urlParameter?.trim();
            if (isHiddenTextField(field) && parameter && !isUrlParameterName(parameter)) {
                setError('Check the URL parameter name in the hidden field settings.');
                return false;
            }
            pending.push(...((field.item ?? []) as ExtendedQuestionnaireItem[]));
        }
        return true;
    };

    const onSubmit = async (data: any, isTemplate: boolean = false, thenPublish = false) => {
        setSuccess(undefined);
        setError(undefined);
        if (!validUrlParameters(data.item)) return;

        if (segment === 'items' && !data.title) {
            setError('Add a title before you save the form.');
            setSegment('details');
            return;
        }

        if (segment === 'items' && !data.status) {
            setError('Choose a status before you save the form.');
            setSegment('details');
            setFocusStatus(true);
            return;
        }

        // A second press while the first save is still out would create a second form.
        if (saveInFlight.current) return;
        saveInFlight.current = true;
        setSubmitting(true);

        let sent: Questionnaire | undefined;
        try {
            let result: Questionnaire | undefined;
            const transformedQuestionnaire: Questionnaire = transformToFhirQuestionnaire(data, !isTemplate && isPublic);
            sent = transformedQuestionnaire;

            if (isNew) {
                const created = await createQuestionnaire(transformedQuestionnaire, wpOrganization.current as Organization, isTemplate, !isTemplate && isPublic);
                result = created;

                if (isTemplate) {
                    setTemplateList(prev => [...prev, created]);
                    navigate(loincId ? '../..' : '..', { relative: 'path' });
                } else {
                    setQuestionnaireList(prev => [...prev, created]);
                    invalidatePaginatorContext('questionnaires');
                    // Publish on a form never saved saves it first, then publishes the saved form.
                    if (thenPublish) await handlePublish(undefined, created);

                    if (templateId) {
                        navigate(`../../../${result.id}`, { relative: 'path', state: thenPublish ? { publishError: lastPublishError.current } : undefined });
                    } else {
                        navigate(loincId ? `../../${result.id}` : `../${result.id}`, { relative: 'path', state: thenPublish ? { publishError: lastPublishError.current } : undefined });
                    }
                }
            } else if (questionnaire?.id) {
                const updated = await updateQuestionnaire({
                    id: questionnaire.id,
                    ...transformedQuestionnaire
                });
                result = updated;
                setQuestionnaire(updated);

                setQuestionnaireList(prev => prev.map(p => p.id === updated.id ? updated : p));
            }

            if (result) {
                savedDesign.current = JSON.stringify(transformedQuestionnaire);
                setLastUpserted(result.id);
                setShouldReload(true);
                setUnsaved(false);

                // setForm(prev => ({
                //     ...prev,
                //     versionId: result?.meta?.versionId || 1
                // }));
            }

            setSuccess(`Questionnaire ${isNew ? 'created' : 'updated'} successfully.`);
            setTimeout(() => {
                setSuccess(undefined);
            }, 3_000);
        } catch (error: any) {
            console.error(`Error ${isNew ? 'creating' : 'updating'} questionnaire:`, error);
            setError(formSaveFailure(error, sent));
        } finally {
            saveInFlight.current = false;
            setSubmitting(false);
        }
    };

    useEffect(() => {
        setLiveSnapshot(undefined);
        if (!publishedFormHandle) return;
        let cancelled = false;
        getPublishedSnapshot(publishedFormHandle)
            .then((snapshot) => { if (!cancelled) setLiveSnapshot(snapshot); })
            .catch(() => { /* unknown is not "changed": the state line stays Published */ });
        return () => { cancelled = true; };
    }, [publishedFormHandle, getPublishedSnapshot]);

    // Measured against the saved draft, not unsaved edits: this says what Save draft left unpublished.
    const hasUnpublishedChanges = useMemo(
        () => !!publishedFormHandle && !!liveSnapshot && !!questionnaire
            && describePublicFormChanges(liveSnapshot, buildPublicFormSnapshot(questionnaire)).length > 0,
        [publishedFormHandle, liveSnapshot, questionnaire],
    );
    const publishOffered = publishIsOffered(isPublic, Boolean(publishedFormHandle), hasUnpublishedChanges, Boolean(publishError));
    const currentDesign = watch();
    const hasUnsavedChanges = savedDesign.current !== null
        && JSON.stringify(transformToFhirQuestionnaire(currentDesign, true)) !== savedDesign.current;

    const buildDraftSnapshot = (): PublicFormSnapshot | undefined => {
        // From the useWatch('item') value the editor renders, because whole-form getValues() can lag it.
        const formValues = getValues();
        const liveItems =
            items && items.length > 0
                ? items
                : ((formValues as { item?: ExtendedQuestionnaireItem[] }).item ?? []);
        if (!validUrlParameters(liveItems)) return undefined;
        return buildPublicFormSnapshot(transformToFhirQuestionnaire({ ...formValues, item: liveItems }, isPublic));
    };

    // An update publishes exactly the snapshot that was reviewed.
    const showPublishError = (message?: string) => {
        lastPublishError.current = message;
        setPublishError(message);
    };

    const handlePublish = async (reviewed?: PublicFormSnapshot, saved?: Questionnaire) => {
        if (!isPublic) return;
        const form = saved ?? questionnaire;
        if (!form?.id) {
            showPublishError('Save the form before publishing.');
            return;
        }

        const snapshot = reviewed ?? buildDraftSnapshot();
        if (!snapshot) return;
        setError(undefined);
        setPublishing(true);
        showPublishError(undefined);
        try {
            // NO CAPTCHA ARGUMENT - the server decides, and it decides "always". Spencer, 2026-08-20:
            // *"we should just force captcha in all public forms."* `utils/roomLocation`-style rules do
            // not apply here; there is simply nothing for a practice to choose.
            // The server mints the handle and keeps a republished form's, so its shortcode stays stable.
            const { formHandle, mintSecret } = await publishPublicForm(form.id, [window.location.host], snapshot);

            // The form is live from here; a failed WordPress record is said as that, not as a failed publish.
            setPublishedFormHandle(formHandle);
            setLiveSnapshot(snapshot);
            try {
                await savePublicForm(form.id, formHandle, mintSecret, '', form.title ?? '', {
                    getToken: getValidToken, organizationId: currentOrganization?.id,
                });
                if (reviewed) setReviewingUpdate(undefined);
                toast.success(reviewed ? 'Published form updated.' : 'Form published.');
            } catch (recordError) {
                console.error('Published, but WordPress did not record the form:', recordError);
                showPublishError('The form is published, but WordPress could not record it, so its shortcode may not work yet. Publish again to record it.');
            }
        } catch (error: any) {
            console.error('Error publishing public form:', error);
            if (!wasUnanswered(error)) {
                showPublishError(describeWriteFailure(error, 'Failed to publish form'));
                return;
            }
            // No answer is not a refusal: the request may have published, so the server says which first.
            const resolved = await resolveUnansweredPublish(form.id, snapshot, listPublicForms, getPublishedSnapshot);
            if (resolved.outcome === 'live') {
                setPublishedFormHandle(resolved.formHandle);
                setLiveSnapshot(snapshot);
                if (reviewed) setReviewingUpdate(undefined);
            }
            showPublishError(UNANSWERED_PUBLISH_COPY[resolved.outcome]);
        } finally {
            setPublishing(false);
        }
    };

    // THE `turnstileConfigured` GATE IS GONE. It read the org's own Turnstile keys and disabled this
    // toggle until a practice had pasted them in. Spencer, 2026-08-20: *"Turnstile is now an internal
    // Akashic thing, it's no longer something the orgs have to setup since the public forms are rendered in
    // an iframe."* The widget's hostname is ours now, so there is one platform key and nothing for a
    // practice to configure - which is what makes bot protection available to every org by default instead
    // of being an onboarding step nobody wanted.

    const scrollToSelected = (item: ExtendedQuestionnaireItem) => {
        document.getElementById(`item-${item.linkId}`)?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    };

    // Selecting from the canvas or Jump to field; on a phone this also opens the settings sheet.
    const selectField = (linkId: string, reveal: boolean, openSettings = true) => {
        const item = findItemByLinkId(getValues('item'), linkId) as ExtendedQuestionnaireItem | null;

        setSelectedItem(item);
        setFieldTab('settings');
        setSettingsSheetOpen(Boolean(item) && openSettings);

        if (item && reveal) {
            setTimeout(() => scrollToSelected(item), 0);
        }
    };

    // A reset rebuilds every item object and path, so the selection is re-read by its linkId.
    const reselect = (linkId: string) => {
        const fresh = findItemByLinkId(getValues('item'), linkId) as ExtendedQuestionnaireItem | null;

        setSelectedItem(fresh);

        if (fresh) {
            setTimeout(() => scrollToSelected(fresh), 200);
        }
    };

    // Moves change sibling indexes, so they go through the same transform and reset cycle as dragging.
    const moveSelectedWithinGroup = (delta: -1 | 1, item = selectedItem) => {
        if (!item) return;

        const listPath = item.parent ? `${item.parent.path}.item` : 'item';
        const siblings = getValuesPath<ExtendedQuestionnaireItem[]>(listPath) ?? [];
        const from = siblings.findIndex((sibling) => sibling.linkId === item.linkId);
        const to = from + delta;

        if (from === -1 || to < 0 || to >= siblings.length) return;

        setValue(listPath, moveWithinList(siblings, from, to));
        reset(transformFromFhirQuestionnaire(transformToFhirQuestionnaire(getValues(), isPublic)));
        reselect(item.linkId);
    };

    const moveSelectedTo = (targetParentLinkId: string | null, targetIndex: number) => {
        if (!selectedItem) return;

        const nextTree = moveItemInTree(getValues('item') ?? [], selectedItem.linkId, targetParentLinkId, targetIndex);

        if (!nextTree) return;

        setValue('item', nextTree);
        reset(transformFromFhirQuestionnaire(transformToFhirQuestionnaire(getValues(), isPublic)));
        reselect(selectedItem.linkId);
    };

    const addItem = (type: 'group' | 'display' | 'question', context?: ExtendedQuestionnaireItem, item?: ExtendedQuestionnaireItem, beforeLinkId?: string) => {
        const group = context ? findItemByLinkId(getValues('item'), context.linkId) as ExtendedQuestionnaireItem | undefined : undefined;
        if (context && !group) {
            setError('That group changed. Choose a place for this field again.');
            return false;
        }
        const listPath = group ? `${group.path}.item` : 'item';
        const itemArray = getValuesPath<ExtendedQuestionnaireItem[]>(listPath) ?? [];
        const index = beforeLinkId ? itemArray.findIndex(field => field.linkId === beforeLinkId) : itemArray.length;
        if (index < 0) {
            setError('That field changed. Choose a place for this field again.');
            return false;
        }
        const added = item ?? {
            linkId: uuidv4(),
            type: type === 'question' ? 'string' : type,
            text: 'New Item'
        } as ExtendedQuestionnaireItem;
        itemArray.splice(index, 0, added);
        setValue(listPath, itemArray);

        const q = transformToFhirQuestionnaire(getValues());
        const transformedQ = transformFromFhirQuestionnaire(q);

        reset(transformedQ);
        const selected = findItemByLinkId(getValues('item'), added.linkId) as ExtendedQuestionnaireItem | null;
        setSelectedItem(selected ?? null);
        setFieldTab('settings');
        setSettingsSheetOpen(Boolean(selected));
        setTimeout(() => {
            if (selected) scrollToSelected(selected);
        }, 200);
        return true;
    };

    const removeItem = (item: ExtendedQuestionnaireItem) => {
        const linkIdToRemove = item.linkId;

        const isReferencedInEnableWhen = (items: ExtendedQuestionnaireItem[]): boolean => {
            for (const item of items) {
                if (item.enableWhen && item.enableWhen.length > 0) {
                    for (const condition of item.enableWhen) {
                        // In form state the condition holds the referenced item itself, not its linkId.
                        if ((condition.question as unknown as ExtendedQuestionnaireItem | undefined)?.linkId === linkIdToRemove) {
                            return true;
                        }
                    }
                }

                if (item.item && item.item.length > 0) {
                    if (isReferencedInEnableWhen(item.item)) {
                        return true;
                    }
                }
            }
            return false;
        };

        if (isReferencedInEnableWhen(getValues('item'))) {
            setError(`"${item.text || 'This field'}" cannot be deleted because another field's "Show this field when" condition uses it. Remove that condition first.`);
            return;
        }

        const removeFromItemArray = (itemArray: QuestionnaireItem[]): QuestionnaireItem[] => {
            const items = itemArray;

            return items
                .filter((currentItem: QuestionnaireItem) => currentItem.linkId !== linkIdToRemove)
                .map((currentItem: QuestionnaireItem) => {
                    if (currentItem.type === 'group' && currentItem.item && currentItem.item.length > 0) {
                        return {
                            ...currentItem,
                            item: removeFromItemArray(currentItem.item)
                        };
                    }
                    return currentItem;
                });
        };

        const q = transformToFhirQuestionnaire(getValues());
        const filteredItems = removeFromItemArray(q.item ?? []);
        const transformedQ = transformFromFhirQuestionnaire({
            ...q,
            item: filteredItems
        });
        reset(transformedQ);

        if (selectedItem) {
            if (selectedItem.linkId === linkIdToRemove) {
                setSelectedItem(null);
            } else {
                const linkId = selectedItem.linkId;
                const selected = findItemByLinkId(getValues('item'), linkId) as ExtendedQuestionnaireItem | null;
                setSelectedItem(selected);

                if (selected) {
                    scrollToSelected(selected);
                }
            }
        }
    };

    const getItemControlOptions = () => {
        const type = selectedItem?.type;
        const repeats = selectedItem?.repeats;
        const choiceTypes = ['drop-down', 'radio-button'];
        const repeatingChoiceTypes = ['drop-down', 'check-box'];
        const numericTypes = ['text-box', 'slider'];
        const groupTypes = ['list', 'gtable'];

        if (questionnaireItemControl) {
            const allItems = Object.values(questionnaireItemControl as unknown as Record<string, IValueSet[]>).flat();
            return allItems.filter((itemType: IValueSet) => {
                if (type === 'choice' || type === 'open-choice') {
                    return repeats ? repeatingChoiceTypes.includes(itemType.code) : choiceTypes.includes(itemType.code);
                } else if (type === 'integer') {
                    return numericTypes.includes(itemType.code);
                } else if (type === 'group') {
                    return groupTypes.includes(itemType.code);
                }

                return true;
            });
        }

        return [];
    };

    // Every item control the value set offers, for building a new field of a named list type.
    const getItemControlCodings = (): IValueSet[] =>
        questionnaireItemControl ? Object.values(questionnaireItemControl as unknown as Record<string, IValueSet[]>).flat() : [];

    const findRootGroup = (item: ExtendedQuestionnaireItem): ExtendedQuestionnaireItem => {
        if (!item.parent) {
            return item;
        }

        return findRootGroup(item.parent);
    };

    const isDisabledByParent = (): boolean => {
        const parent = selectedItem?.parent;
        const isInGroup: boolean = parent?.type === 'group';

        if (!isInGroup) {
            return false;
        }

        const root = findRootGroup(selectedItem as ExtendedQuestionnaireItem);

        return Boolean(root?.readOnly);
    };

    const addEnableWhen = (path: string) => {
        const enableWhenArray: QuestionnaireItemEnableWhen[] = getValuesPath(`${path}.enableWhen`);

        setValue(`${path}.enableWhen`, [
            ...enableWhenArray,
            {
                question: null,
                operator: '',
                answer: '',
                unit: null
            }
        ]);
    };

    const removeEnableWhen = (path: string, index: number) => {
        const enableWhenArray: QuestionnaireItemEnableWhen[] = getValuesPath(`${path}.enableWhen`) ?? [];

        enableWhenArray.splice(index, 1);

        setValue(`${path}.enableWhen`, enableWhenArray);
    };

    const canAddInitial = (_path: string) => true;

    const addInitial = (path: string) => {
        const initial: ExtendedQuestionnaireItemAnswerOption[] = getValuesPath(`${path}.initial`);

        setValue(`${path}.initial`, [
            ...initial,
            { value: '' }
        ]);
    };

    const removeInitial = (path: string, index: number) => {
        const initial: ExtendedQuestionnaireItemAnswerOption[] = getValuesPath(`${path}.initial`) || [];

        initial.splice(index, 1);

        setValue(`${path}.initial`, initial);
    };

    const handleInitialInputChange = (value: string | boolean | null, index: number) => {
        const isInGroup: boolean = selectedItem?.parent?.type === 'group';

        const executeChange = (item: ExtendedQuestionnaireItem) => {
            const path = item.answerPath;
            const answerArray: { value: unknown }[] = getValuesPath(`${path}.answer`) ?? [];

            if (index >= 0 && index < answerArray.length) {
                answerArray[index].value = item.type === 'integer' || item.type === 'decimal' ? Number(value) : value;
                setValue(`${path}.answer`, answerArray);
            }
        };

        if (isInGroup) {
            const syncAnswers = (node: ExtendedQuestionnaireItem) => {
                const path = node.answerPath;
                const answers = getValuesPath<ExtendedQuestionnaireItem[][]>(`${path}.answer`) ?? [];

                for (let i = 0; i < answers.length; i++) {
                    const answerGroup = answers[i];

                    for (let j = 0; j < answerGroup.length; j++) {
                        const answerItem = answerGroup[j];

                        if (answerItem.linkId === selectedItem?.linkId) {
                            executeChange(answerItem);
                        } else if (answerItem.type === 'group') {
                            syncAnswers(answerItem);
                        }
                    }
                }
            };

            const root = findRootGroup(selectedItem as ExtendedQuestionnaireItem);
            syncAnswers(root);
        } else {
            executeChange(selectedItem as ExtendedQuestionnaireItem);
        }
    };

    const addAnswerOption = (path: string) => {
        const answerOption: ExtendedQuestionnaireItemAnswerOption[] = getValuesPath(`${path}.answerOption`);

        setValue(`${path}.answerOption`, [
            ...answerOption,
            {
                initialSelected: false,
                value: {
                    code: '',
                    display: '',
                    system: '',
                    score: null
                }
            }
        ]);
    };

    const removeAnswerOption = (path: string, index: number) => {
        const answerOption: ExtendedQuestionnaireItemAnswerOption[] = getValuesPath(`${path}.answerOption`) || [];

        answerOption.splice(index, 1);

        setValue(`${path}.answerOption`, answerOption);
    };

    // Derive a stable local code for a manually authored option, ONCE, on the label's blur.
    //
    // The `!option.value.code` gate is load-bearing: it means this can only ever fire once per option, so
    // relabelling never changes an existing code. A changed code orphans every QuestionnaireResponse that
    // referenced the old one. Do not remove the gate, and do not move this to onChange (which fires per
    // keystroke and would freeze the code to the first character typed).
    //
    // Deriving here rather than in the serializer is deliberate: on the update path, builder state does not
    // re-seed after a save (the load effect self-guards on `questionnaire`, and onSubmit's update path has no reset),
    // so a serialize-time derivation would re-run on every save and silently change the code. The create path does
    // re-seed by refetching, but that is harmless - the refetch reads the already-persisted code, so the gate still holds.
    const deriveAnswerOptionCodeIfEmpty = (path: string, index: number) => {
        const options: ExtendedQuestionnaireItemAnswerOption[] = getValuesPath(`${path}.answerOption`) ?? [];
        const option = options[index];

        if (!option) {
            return;
        }

        const display = (option.value.display ?? '').trim();

        if (display === '' || option.value.code) {
            return;
        }

        const takenCodes: string[] = options
            .filter((_: ExtendedQuestionnaireItemAnswerOption, i: number) => i !== index)
            .map((other: ExtendedQuestionnaireItemAnswerOption) => other.value.code)
            .filter((code: string) => Boolean(code));

        setValue(`${path}.answerOption.${index}.value.code`, deriveAnswerOptionCode(display, takenCodes), { shouldDirty: true });
        setValue(`${path}.answerOption.${index}.value.system`, AKASHIC_ANSWER_CODE_SYSTEM, { shouldDirty: true });
    };

    const addAnswer = (item: ExtendedQuestionnaireItem, original?: ExtendedQuestionnaireItem) => {
        const path = item.answerPath;
        const answerArray = getValuesPath<ExtendedQuestionnaireItem[]>(`${path}.answer`) ?? [];
        const questionnaireItem = transformToFhirQuestionnaireItem(item);
        const childItems = questionnaireItem.item ?? [];

        // item is a group
        if (item.type === 'group') {
            const newGroupAnswer = childItems
                .filter((childItem: QuestionnaireItem) => childItem.linkId !== `${item.linkId}_help`)
                .map((childItem: QuestionnaireItem, childIndex: number) =>
                    transformFromFhirQuestionnaireItem(childItem, getValues() as Questionnaire, childIndex, undefined, item, `${item.path}.item`, `${path}.answer[${item.answer.length}]`)
                );

            setValue(`${path}.answer`, [...answerArray, newGroupAnswer]);
            return;
        }

        let initialArray;

        // item is inside a group
        if (original) {
            if (original.type === 'group') {
                const itemIndex = original.item.findIndex((originalItem: ExtendedQuestionnaireItem) => originalItem.linkId === item.linkId);
                const question = original.item[itemIndex];
                initialArray = question.initial;
            } else {
                initialArray = original.initial;
            }
        } else {
            initialArray = getValuesPath<ExtendedQuestionnaireItemAnswerOption[]>(`${item.path}.initial`) ?? [];
        }

        const index = answerArray.length;
        const initialValue = (initialArray?.[index] as { value?: unknown } | undefined)?.value ?? '';

        setValue(`${path}.answer`, [...answerArray, { value: initialValue }]);
    };

    const handleMinOccursChange = (minOccurs: number) => {
        const parent: ExtendedQuestionnaireItem = selectedItem?.parent as ExtendedQuestionnaireItem;
        const isInGroup: boolean = parent?.type === 'group';

        const executeChange = (item: ExtendedQuestionnaireItem, original?: ExtendedQuestionnaireItem) => {
            const path = item.answerPath;
            const answerArray = getValuesPath<ExtendedQuestionnaireItem[]>(`${path}.answer`) ?? [];
            let i = answerArray.length;

            while (i++ < minOccurs) {
                addAnswer(item, original);
            }

            i = answerArray.length;
            while (i-- > minOccurs) {
                answerArray.pop();
                setValue(`${path}.answer`, answerArray);
            }
        };

        if (isInGroup) {
            const syncAnswers = (node: ExtendedQuestionnaireItem) => {
                const path = node.answerPath;
                const answers = getValuesPath<ExtendedQuestionnaireItem[][]>(`${path}.answer`) ?? [];

                for (let i = 0; i < answers.length; i++) {
                    const answerGroup = answers[i];

                    for (let j = 0; j < answerGroup.length; j++) {
                        const answerItem = answerGroup[j];

                        if (answerItem.linkId === selectedItem?.linkId) {
                            executeChange(answerItem);
                        } else if (answerItem.type === 'group') {
                            syncAnswers(answerItem);
                        }
                    }
                }
            };

            const root = findRootGroup(selectedItem as ExtendedQuestionnaireItem);
            syncAnswers(root);
        } else {
            executeChange(selectedItem as ExtendedQuestionnaireItem);
        }
    };

    const handleMaxOccursChange = (maxOccurs: number) => {
        const parent: ExtendedQuestionnaireItem = selectedItem?.parent as ExtendedQuestionnaireItem;
        const isInGroup: boolean = parent?.type === 'group';

        const executeChange = (item: ExtendedQuestionnaireItem) => {
            const path = item.answerPath;
            const answerArray = getValuesPath<ExtendedQuestionnaireItem[]>(`${path}.answer`) ?? [];
            let i = answerArray.length;

            while (i-- > maxOccurs) {
                answerArray.pop();
                setValue(`${path}.answer`, answerArray);
            }
        };

        if (isInGroup) {
            const syncAnswers = (node: ExtendedQuestionnaireItem) => {
                const path = node.answerPath;
                const answers = getValuesPath<ExtendedQuestionnaireItem[][]>(`${path}.answer`) ?? [];

                for (let i = 0; i < answers.length; i++) {
                    const answerGroup = answers[i];

                    for (let j = 0; j < answerGroup.length; j++) {
                        const answerItem = answerGroup[j];

                        if (answerItem.linkId === selectedItem?.linkId) {
                            executeChange(answerItem);
                        } else if (answerItem.type === 'group') {
                            syncAnswers(answerItem);
                        }
                    }
                }
            };

            const root = findRootGroup(selectedItem as ExtendedQuestionnaireItem);
            syncAnswers(root);
        } else {
            executeChange(selectedItem as ExtendedQuestionnaireItem);
        }
    };

    const handleRepeatsChange = (repeats: boolean) => {
        if (!selectedItem) return;
        const parent: ExtendedQuestionnaireItem = selectedItem?.parent as ExtendedQuestionnaireItem;
        const isInGroup: boolean = parent?.type === 'group';
        const initialArray = getValuesPath<ExtendedQuestionnaireItemAnswerOption[]>(`${selectedItem.path}.initial`) ?? [];
        const minOccurs = getValuesPath<number>(`${selectedItem.path}.minOccurs`) ?? 1;

        const executeChange = (item: ExtendedQuestionnaireItem, original?: ExtendedQuestionnaireItem) => {
            const path = item.answerPath;
            const answerArray = getValuesPath<ExtendedQuestionnaireItem[]>(`${path}.answer`) ?? [];

            // Rule: Can only have multiple initial values for repeating items
            if (!repeats) {
                if (initialArray) {
                    let i = initialArray.length;

                    while (i-- > 1) {
                        initialArray.pop();
                        setValue(`${selectedItem.path}.initial`, initialArray);
                    }
                }

                if (answerArray) {
                    let i = answerArray.length;

                    while (i-- > 1) {
                        answerArray.pop();
                        setValue(`${path}.answer`, answerArray);
                    }
                }
            } else {
                let i = answerArray.length;

                while (i++ < minOccurs) {
                    addAnswer(item, original);
                }
            }
        };

        if (isInGroup) {
            const syncAnswers = (node: ExtendedQuestionnaireItem) => {
                const path = node.answerPath;
                const answers = getValuesPath<ExtendedQuestionnaireItem[][]>(`${path}.answer`) ?? [];

                for (let i = 0; i < answers.length; i++) {
                    const answerGroup = answers[i];

                    for (let j = 0; j < answerGroup.length; j++) {
                        const answerItem = answerGroup[j];

                        if (answerItem.linkId === selectedItem?.linkId) {
                            executeChange(answerItem);
                        } else if (answerItem.type === 'group') {
                            syncAnswers(answerItem);
                        }
                    }
                }
            };

            const root = findRootGroup(selectedItem as ExtendedQuestionnaireItem);
            syncAnswers(root);
        } else {
            executeChange(selectedItem as ExtendedQuestionnaireItem);
        }

        const itemControl = getValuesPath<ExtendedQuestionnaireItem['itemControl']>(`${selectedItem?.path}.itemControl`);

        if (itemControl) {
            setValue(`${selectedItem?.path}.itemControl`, {});
        }
    };

    const handleAnswerOptionSelectionChange = (value: boolean, index: number) => {
        const path = selectedItem?.path;

        const answerOptionsArray: QuestionnaireItemAnswerOption[] = getValuesPath(`${path}.answerOption`) ?? [];

        answerOptionsArray.forEach((option: QuestionnaireItemAnswerOption, i: number) => option.initialSelected = value && i === index);

        setValue(`${path}.answerOption`, answerOptionsArray);
    };

    const getApplicableQuestionnaireEnableWhenOperators = (condition: ExtendedQuestionnaireItemEnableWhen): IValueSet[] => {
        const question = condition.question;
        const type = question?.type;

        if (['integer', 'decimal', 'quantity', 'date', 'dateTime', 'time'].includes(type)) {
            return questionnaireEnableOperator;
        }

        return questionnaireEnableOperator.filter((operator: IValueSet) => {
            return operator.code !== '<' && operator.code !== '<=' && operator.code !== '>' && operator.code !== '>=';
        });
    };

    const getQuestionPredicates = () => {
        const itemsArray = getValues('item');
        const selectedLinkId = selectedItem?.linkId;

        const extractQuestions = (array: ExtendedQuestionnaireItem[]): ExtendedQuestionnaireItem[] => {
            let questions: ExtendedQuestionnaireItem[] = [];

            array.forEach((item) => {
                const type = item.type;
                const linkId = item.linkId;

                if (type !== 'display' && type !== 'group' && linkId !== selectedLinkId) {
                    questions.push(item);
                }

                if (item.item && Array.isArray(item.item)) {
                    questions = questions.concat(extractQuestions(item.item));
                }
            });

            return questions;
        };

        return extractQuestions(itemsArray);
    };
    
    const descriptionField = (
        <Controller name="description"
                    control={control}
                    render={({ field }) => (isPublic ? (
                        <InputControl {...field}
                                      value={field.value ?? ''}
                                      label="Introduction · optional"
                                      disabled={submitting}/>
                    ) : (
                        <TextareaControl
                                         {...field}
                                         label="Introduction · optional"
                                         rows={3}
                                         disabled={submitting}/>
                    ))}/>
    );

    if (loading || (kindCheck === 'checking' && questionnaire)) {
        return (
            <AppSpinner/>
        );
    }

    if ((hostedLock && isPublic) || kindCheck === 'failed') {
        return (
            <div className="ak-page-body mb-4 flex flex-col gap-2">
                <button type="button"
                        className="back-link self-start"
                        onClick={() => navigate('..', { relative: 'path', state: { returningFromDetail: true } })}>
                    <ChevronLeft aria-hidden="true"/>
                    Back to forms
                </button>
                <h1 className="ak-page-title">{watch('title') || 'Untitled form'}</h1>
                <p className="ak-page-title__sub">{isPublic ? 'Public form' : 'Form'}</p>
                <DismissibleAlert status="info">
                    {isPublic
                        ? PUBLIC_FORMS_NEED_WORDPRESS
                        : 'We could not check whether this is a public form, so it cannot be edited here. Reload to try again.'}
                </DismissibleAlert>
            </div>
        );
    }

    return (
        <FormProvider {...methods}>
            <form className="ak-form-editor" style={{ height: '100%' }}>

                <div className="mb-4 flex flex-col gap-2">
                    <button type="button"
                            className="back-link self-start"
                            onClick={() => {
                                if (savedDesign.current !== null && JSON.stringify(transformToFhirQuestionnaire(getValues(), true)) !== savedDesign.current) setConfirmingLeave(true);
                                else leaveEditor();
                            }}>
                        <ChevronLeft aria-hidden="true"/>
                        {isPublic ? 'Back to public forms' : 'Back to clinical questionnaires'}
                    </button>
                    <div className="flex flex-col items-start gap-3 sm:flex-row sm:justify-between">
                        <div className="min-w-0 flex-1">
                            <h1 className="ak-page-title">{isPublic ? watch('title')?.trim() || 'Untitled form' : 'Questionnaire editor'}</h1>
                            {!isPublic && (
                                <InputControl aria-label="Questionnaire name" className="ak-editor-name" value={watch('title')}
                                              onChange={value => setValue('title', value ?? '', { shouldDirty: true })}
                                              disabled={submitting}/>
                            )}
                            <p className="ak-page-title__sub">
                                {isPublic ? `Public form · ${hasUnpublishedChanges ? 'Unpublished changes' : publishedFormHandle ? 'Published' : unpublishedFormHandle ? 'Unpublished' : 'Draft'}` : `Clinical questionnaire${CLINICAL_STATUS[watch('status')] ? ` · ${CLINICAL_STATUS[watch('status')]}` : ''}`}
                                {' · '}<span role="status">{submitting ? 'Saving…' : hasUnsavedChanges ? 'Unsaved changes' : 'No unsaved changes'}</span>
                            </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            {!templateId && isNew && !isPublic && (
                                <button type="button"
                                        className={`btn btn-green-ghost${submitting ? ' btn-busy' : ''}`}
                                        onClick={() => {
                                            handleSubmit((data: any) => onSubmit(data, true))();
                                        }}
                                        disabled={submitting}>
                                    Save as template
                                </button>
                            )}
                            <button type="button"
                                    className="btn btn-blue-ghost"
                                    onClick={() => {
                                        const values = getValues();
                                        previewMethods.reset({ ...values, item: items && items.length > 0 ? items : values.item });
                                        setPreviewOpen(true);
                                    }}>
                                Preview
                            </button>
                            {/* While Publish is offered it is the main act, so saving a draft steps back. */}
                            <button type="button"
                                    className={`btn ${publishOffered ? 'btn-blue-ghost' : 'btn-green'}${submitting ? ' btn-busy' : ''}`}
                                    onClick={() => {
                                        handleSubmit((data: any) => onSubmit(data, false), onInvalid)();
                                    }}
                                    disabled={submitting}>
                                {isPublic && !publishedFormHandle ? 'Save draft' : 'Save changes'}
                            </button>
                            <PublishHeaderAction isPublic={isPublic}
                                                 published={Boolean(publishedFormHandle)}
                                                 hasUnpublishedChanges={hasUnpublishedChanges}
                                                 publishing={publishing}
                                                 saving={submitting}
                                                 retryNeeded={Boolean(publishError)}
                                                 onPublish={() => (isNew
                                                     ? handleSubmit((data: any) => onSubmit(data, false, true), onInvalid)()
                                                     : handlePublish())}
                                                 onReviewUpdate={() => {
                                                     setReviewingUpdate(buildDraftSnapshot());
                                                 }}/>
                        </div>
                    </div>
                    <Tabs value={segment} onValueChange={value => setSegment(value as 'details' | 'items')}>
                        <TabsList variant="line">
                            <TabsTrigger value="items">Form editor</TabsTrigger>
                            <TabsTrigger value="details">Form options</TabsTrigger>
                        </TabsList>
                    </Tabs>
                    {isPublic && segment === 'items' && (
                        <DismissibleAlert status="warning">
                            Website visitors · submissions go to the front desk. {!publishedFormHandle
                                ? 'Saving a draft does not publish it.'
                                : hasUnpublishedChanges
                                    ? 'Your saved changes are not on your website yet. Choose Update published form to put them live.'
                                    : 'Your website shows this version. After you save a change, choose Update published form at the top to put it live.'}
                        </DismissibleAlert>
                    )}
                    {isPublic && segment === 'items' && !publicFormAsksForEmail(items) && (
                        <DismissibleAlert status="info">
                            No question asks for an email address, so you will not be able to reply to these submissions.
                            Choose the &ldquo;Email address&rdquo; field type and include &ldquo;Email&rdquo; in its label.
                        </DismissibleAlert>
                    )}
                    {!isPublic && segment === 'items' && (
                        <DismissibleAlert status="warning">
                            Patient portal · answers save to the patient record. Drafts cannot be assigned.
                        </DismissibleAlert>
                    )}
                </div>

                <div className="ak-page-body">
                {confirmingLeave && (
                    <DiscardChangesDialog description="Your changes to this form have not been saved."
                                          onKeepEditing={() => setConfirmingLeave(false)}
                                          onDiscard={leaveEditor}/>
                )}

                {deleteTarget && (
                    <AlertDialog open onOpenChange={open => { if (!open) setDeleteTarget(null); }}>
                        <AlertDialogContent>
                            <AlertDialogHeader>
                                <AlertDialogTitle>Delete field?</AlertDialogTitle>
                                <AlertDialogDescription>
                                    Remove “{fieldName(deleteTarget)}” from this draft?
                                    {deleteTarget.type === 'group' && ' This also removes the fields in this group.'}
                                    {' Save the form to keep the change.'}
                                </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                                <AlertDialogCancel>Keep field</AlertDialogCancel>
                                <AlertDialogAction variant="destructive" onClick={() => {
                                    const field = findItemByLinkId(getValues('item'), deleteTarget.linkId);
                                    if (field) removeItem(field as ExtendedQuestionnaireItem);
                                }}>Delete field</AlertDialogAction>
                            </AlertDialogFooter>
                        </AlertDialogContent>
                    </AlertDialog>
                )}

                <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
                    <DialogContent className="flex flex-col gap-0 p-0 w-full max-w-3xl">
                        <DialogHeader className="ak-overlay__header border-b border-border">
                            <DialogTitle>Preview</DialogTitle>
                        </DialogHeader>
                        <div className="ak-overlay__body">
                            <FormProvider {...previewMethods}>
                                <QuestionnairePreview/>
                            </FormProvider>
                        </div>
                    </DialogContent>
                </Dialog>

                {publishedFormHandle && reviewingUpdate && (
                    <PublishedFormUpdateReview formHandle={publishedFormHandle}
                                               draft={reviewingUpdate}
                                               publishing={publishing}
                                               error={publishError}
                                               onBack={() => setReviewingUpdate(undefined)}
                                               onClose={() => { if (!publishing) setReviewingUpdate(undefined); }}
                                               onConfirm={() => handlePublish(reviewingUpdate)}/>
                )}

                {/* Explains the Score field. Score is honest FHIR (the ordinalValue extension), but nothing in
                    Akashic computes with it yet, so its purpose is invisible without this. */}
                <Dialog open={scoreInfoOpen} onOpenChange={setScoreInfoOpen}>
                    <DialogContent>
                        <DialogHeader>
                            <DialogTitle>What is Score?</DialogTitle>
                        </DialogHeader>

                        <p>
                            Score is the number given to one answer option.
                        </p>

                        <p>
                            It is what turns a questionnaire into a <strong>scored instrument</strong>. A PHQ-9
                            depression screen, for example, uses the same four answers on every question:
                        </p>

                        <ul>
                            <li>Not at all &mdash; <strong>0</strong></li>
                            <li>Several days &mdash; <strong>1</strong></li>
                            <li>More than half the days &mdash; <strong>2</strong></li>
                            <li>Nearly every day &mdash; <strong>3</strong></li>
                        </ul>

                        <p>
                            The patient&rsquo;s total across all nine questions is what indicates severity. On an
                            instrument like that, the score is not a label &mdash; it is the instrument.
                        </p>

                        <p>
                            <strong>Akashic does not add up scores yet.</strong> We save the scores you enter with
                            the form.
                        </p>

                        <p>
                            It is still worth filling in. Other systems that receive the answers can add up the
                            score. Questionnaires imported from LOINC come with their official scores set. Keep
                            them, so the instrument stays valid for whoever receives it.
                        </p>

                        <p>
                            Leave it blank for ordinary forms. A contact form has nothing to score.
                        </p>
                    </DialogContent>
                </Dialog>

                {success && (
                    <>
                        <DismissibleAlert status="success" onDismiss={() => setSuccess(undefined)}>
                            {success}
                        </DismissibleAlert>

                        <Spacer margin={spacerMargin}/>
                    </>
                )}

                {error && (
                    <>
                        <DismissibleAlert status="error" onDismiss={() => setError(undefined)}>
                            <div style={{ whiteSpace: 'pre-line' }}>{error}</div>
                        </DismissibleAlert>

                        <Spacer margin={spacerMargin}/>
                    </>
                )}

                {/* The form settings show publishing problems beside their own Publish button; anywhere else they show here. */}
                {publishError && !(segment === 'details' && !isNew && isWpAdminMount() && isPublic) && (
                    <>
                        <DismissibleAlert status="error" onDismiss={() => setPublishError(undefined)}>
                            <div style={{ whiteSpace: 'pre-line' }}>{publishError}</div>
                        </DismissibleAlert>

                        <Spacer margin={spacerMargin}/>
                    </>
                )}

                {/* No fixed height: inside the page body's auto-height grid a percentage clipped the settings card. */}
                <div>
                    {/* details segment */}
                    {segment === 'details' && (
                        <Scrollable scrollDirection="y"
                                    style={{ padding: '2px 0' }}>
                            <div style={{ maxWidth: 720, paddingBottom: 16 }}>
                                <Card>
                                    <CardBody>
                                        {/* title */}
                                        <Controller name="title"
                                                    control={control}
                                                    rules={{ required: true }}
                                                    render={({ field, fieldState }) => (
                                                        <>
                                                            <InputControl
                                                                          {...field}
                                                                          label={isPublic ? 'Form name *' : 'Questionnaire name *'}
                                                                          disabled={submitting}/>

                                                            {fieldState.error && (
                                                                <DismissibleAlert status="error">
                                                                    Title is required
                                                                </DismissibleAlert>
                                                            )}
                                                        </>
                                                    )}/>

                                        {isPublic && (
                                            <>
                                                <Spacer margin={spacerMargin}/>
                                                {descriptionField}
                                            </>
                                        )}

                                        {/* publishing, where the deck draws it: in the form settings, not a dialog */}
                                        {!isNew && isWpAdminMount() && isPublic && (
                                            <div className="mt-4 flex flex-col gap-3">
                                                {publishError && (
                                                    <DismissibleAlert status="error">
                                                        <div style={{ whiteSpace: 'pre-line' }}>{publishError}</div>
                                                    </DismissibleAlert>
                                                )}

                                                {publishedFormHandle && (hasUnpublishedChanges || publishError) ? (
                                                    <div className="flex flex-col gap-3">
                                                        {hasUnpublishedChanges && <p className="ak-field-help">
                                                            Published version remains live. Your newer draft is saved but not published.
                                                        </p>}
                                                        <div>
                                                            <button type="button"
                                                                    className="btn btn-green"
                                                                    onClick={() => {
                                                                        setReviewingUpdate(buildDraftSnapshot());
                                                                    }}
                                                                    disabled={publishing}>
                                                                Update published form
                                                            </button>
                                                        </div>
                                                    </div>
                                                ) : null}

                                                {!publishedFormHandle && (
                                                    <>
                                                        <p className="ak-field-help">
                                                            Draft · not accepting submissions. Saving does not publish or place a form on a
                                                            WordPress page.
                                                        </p>
                                                        <div>
                                                            <button type="button"
                                                                      className="btn btn-green"
                                                                      onClick={() => handlePublish()}
                                                                      disabled={publishing}>
                                                                {publishing ? 'Publishing...' : 'Publish public form'}
                                                            </button>
                                                        </div>
                                                    </>
                                                )}
                                                <p className="ak-field-help">
                                                    Bot protection is provided by Akashic. Submissions are handled by the
                                                    front desk, which may associate one with a patient when appropriate.
                                                </p>
                                            </div>
                                        )}

                                        {!isPublic && (
                                            <>
                                                <Spacer margin={spacerMargin}/>

                                                {descriptionField}

                                                <Spacer margin={spacerMargin}/>

                                                {/* status */}
                                                <FhirCode label="Status"
                                                          context="status"
                                                          required={true}
                                                          options={publicationStatus}/>
                                                {!publishedFormHandle && (
                                                    <p className="ak-field-help">
                                                        Drafts cannot be assigned. Active questionnaires can be assigned to
                                                        patients; retired ones are no longer offered for new assignments.
                                                    </p>
                                                )}

                                                <Spacer margin={spacerMargin}/>

                                                {/* signatureRequired */}
                                                <Controller name="signatureRequired"
                                                            control={control}
                                                            render={({ field }) => (
                                                                <ToggleControl 
                                                                               label="Require a signature"
                                                                               checked={field.value}
                                                                               onChange={field.onChange}
                                                                               disabled={submitting}/>
                                                            )}/>

                                                <Spacer margin={spacerMargin}/>

                                                {/* signatureType */}
                                                {watch('signatureRequired') && (
                                                    <>
                                                        <FhirCodeableConcept label="Signature Type"
                                                                             context="signatureType"
                                                                             options={signatureType}
                                                                             disabled={submitting}/>

                                                        <Spacer margin={spacerMargin}/>
                                                    </>
                                                )}

                                                {/* autoAssignTrigger */}
                                                <Controller name="autoAssignTrigger"
                                                            control={control}
                                                            render={({ field }) => (
                                                                <SelectControl label="Assign automatically"
                                                                               className="w-full"
                                                                               help="Automatically create this questionnaire as a task when an appointment is booked."
                                                                               value={field.value}
                                                                               onChange={field.onChange}
                                                                               disabled={submitting}
                                                                               options={[
                                                                                   { label: 'Off', value: 'off' },
                                                                                   { label: 'All appointments', value: 'all-appointments' },
                                                                                   { label: 'New patient appointments', value: 'new-patient-appointments' },
                                                                               ]}/>
                                                            )}/>

                                                <Spacer margin={spacerMargin}/>

                                                {/* The FHIR metadata an imported standard form carries. A practice rarely changes it, so it waits here. */}
                                                <details>
                                                    <summary className="ak-disclosure__trigger cursor-pointer">Advanced<ChevronDown className="ak-chev" aria-hidden="true"/></summary>
                                                    <div className="ak-disclosure__content">
                                                        {/* versionId */}
                                                        {!isNew && (
                                                            <Controller name="versionId"
                                                                        control={control}
                                                                        render={({ field }) => (
                                                                            <InputControl
                                                                                          {...field}
                                                                                          label="Version"
                                                                                          disabled={true}/>
                                                                        )}/>
                                                        )}

                                                        <Spacer margin={spacerMargin}/>

                                                        {/* code */}
                                                        <FhirCodeDisplay path={`code`}/>

                                                        <Spacer margin={spacerMargin}/>

                                                        {/* subjectType */}
                                                        <FhirCode label="Who the form is about"
                                                                  context="subjectType"
                                                                  options={resourceTypes}
                                                                  multiple={true}/>

                                                        <Spacer margin={spacerMargin}/>

                                                        {/* publisher */}
                                                        <Controller name="publisher"
                                                                    control={control}
                                                                    render={({ field }) => (
                                                                        <InputControl
                                                                                      {...field}
                                                                                      label="Publisher"
                                                                                      disabled={true}/>
                                                                    )}/>

                                                        <Spacer margin={spacerMargin}/>

                                                        {/* url */}
                                                        <Controller name="url"
                                                                    control={control}
                                                                    render={({ field }) => (
                                                                        <InputControl
                                                                                      {...field}
                                                                                      label="URL"
                                                                                      type="url"
                                                                                      disabled={true}/>
                                                                    )}/>

                                                        <Spacer margin={spacerMargin}/>

                                                        {contactFieldArray.fields.length !== 0 && (
                                                            <>
                                                                <Heading level={5}>Contact</Heading>
                                                                <Divider margin="2"/>
                                                                <Spacer margin={spacerMargin}/>

                                                                {(contactFieldArray.fields as any[]).map((contact: { name: string, telecom: ContactPoint[]}, index: number) => (
                                                                    <>
                                                                        {/* name */}
                                                                        <Controller key={`contact[${index}].name`}
                                                                                    name={`contact[${index}].name`}
                                                                                    control={control}
                                                                                    render={({ field }) => (
                                                                                        <InputControl
                                                                                                      {...field}
                                                                                                      label="Name"
                                                                                                      disabled={true}/>
                                                                                    )}/>

                                                                        <Spacer margin={spacerMargin}/>

                                                                        {contact.telecom.map((_telecom: ContactPoint, telecomIndex: number) => (
                                                                            <>
                                                                                <Flex>
                                                                                    <FlexBlock>
                                                                                        {/* system */}
                                                                                        <Controller key={`contact[${index}].telecom[${telecomIndex}].system`}
                                                                                                    name={`contact[${index}].telecom[${telecomIndex}].system`}
                                                                                                    control={control}
                                                                                                    render={({ field }) => (
                                                                                                        <InputControl
                                                                                                                      {...field}
                                                                                                                      label="Type"
                                                                                                                      disabled={true}/>
                                                                                                    )}/>
                                                                                    </FlexBlock>

                                                                                    <FlexBlock>
                                                                                        {/* value */}
                                                                                        <Controller key={`contact[${index}].telecom[${telecomIndex}].value`}
                                                                                                    name={`contact[${index}].telecom[${telecomIndex}].value`}
                                                                                                    control={control}
                                                                                                    render={({ field }) => (
                                                                                                        <InputControl
                                                                                                                      {...field}
                                                                                                                      label="Value"
                                                                                                                      disabled={true}/>
                                                                                                    )}/>
                                                                                    </FlexBlock>
                                                                                </Flex>

                                                                                <Spacer margin={spacerMargin}/>
                                                                            </>
                                                                        ))}
                                                                    </>
                                                                ))}
                                                            </>
                                                        )}

                                                        {/* purpose */}
                                                        <Controller name="purpose"
                                                                    control={control}
                                                                    render={({ field }) => (
                                                                        <TextareaControl
                                                                                         {...field}
                                                                                         label="Purpose"
                                                                                         placeholder="Why this questionnaire is defined"
                                                                                         rows={5}
                                                                                         disabled={submitting}/>
                                                                    )}/>

                                                        <Spacer margin={spacerMargin}/>

                                                        {/* copyright */}
                                                        <Controller name="copyright"
                                                                    control={control}
                                                                    render={({ field }) => (
                                                                        <TextareaControl
                                                                                         {...field}
                                                                                         label="Copyright"
                                                                                         placeholder="Use and/or publishing restrictions"
                                                                                         rows={10}
                                                                                         disabled={submitting}/>
                                                                    )}/>

                                                        <Spacer margin={spacerMargin}/>

                                                        {/* experimental */}
                                                        <Controller name="experimental"
                                                                    control={control}
                                                                    render={({ field }) => (
                                                                        <ToggleControl 
                                                                                       label="Test form only"
                                                                                       checked={field.value}
                                                                                       onChange={field.onChange}
                                                                                       disabled={submitting}/>
                                                                    )}/>

                                                        <Spacer margin={spacerMargin}/>

                                                        {/* period */}
                                                        <FhirPeriod label="When the questionnaire is expected to be used"
                                                                    context="period"
                                                                    disabled={submitting}/>
                                                    </div>
                                                </details>

                                                {/* No Task priority control: an automation author may not work for the practice, and urgency
                                                   on something that reaches a patient is not theirs to set. The extension is always `routine`. */}
                                            </>
                                        )}
                                    </CardBody>
                                </Card>
                            </div>
                        </Scrollable>
                    )}

                    {/* items segment */}
                    {segment === 'items' && (() => {
                        const path = selectedItem?.path ?? '';
                        const type = watchPath<ExtendedQuestionnaireItem['type']>(`${path}.type`);
                        const isGroup = type === 'group';
                        const isDisplay = type === 'display';
                        const isChoice = type === 'choice' || type === 'open-choice';
                        const repeats = watchPath<boolean>(`${path}.repeats`);
                        const isRequired = watchPath<boolean>(`${path}.required`);
                        const itemControl = watchPath<ExtendedQuestionnaireItem['itemControl']>(`${path}.itemControl`);
                        const isSlider = type === 'integer' && itemControl?.code === 'slider';
                        const answerOptionArray = watchPath<ExtendedQuestionnaireItemAnswerOption[]>(`${path}.answerOption`);
                        const initialArray = watchPath<ExtendedQuestionnaireItemInitial[]>(`${path}.initial`);
                        const enableWhenArray = watchPath<ExtendedQuestionnaireItemEnableWhen[]>(`${path}.enableWhen`);
                        const fieldEntries = listFields(items ?? []);
                        const addTarget = selectedItem?.type === 'group' ? selectedItem : undefined;
                        const siblings: ExtendedQuestionnaireItem[] = selectedItem
                            ? getValuesPath<ExtendedQuestionnaireItem[]>(selectedItem.parent ? `${selectedItem.parent.path}.item` : 'item') ?? []
                            : [];
                        const siblingIndex = selectedItem ? siblings.findIndex((sibling) => sibling.linkId === selectedItem.linkId) : -1;

                        const inspector = selectedItem ? (
                            <div>
                                <p className="ak-field-help">{isGroup ? 'Selected group' : isDisplay ? 'Selected instructions' : 'Selected field'}</p>
                                <Spacer margin="12px"/>
                                {/* text */}
                                <Controller key={`${path}.text`}
                                            name={`${path}.text`}
                                            control={control}
                                            rules={{ required: 'Text is required' }}
                                            render={({ field }) => (
                                                <TextareaControl
                                                                 value={field.value}
                                                                 onChange={field.onChange}
                                                                 label={isGroup ? 'Group title' : isDisplay ? 'Instructions' : 'Question'}
                                                                 rows={3}
                                                                 disabled={submitting}/>
                                            )}/>

                                <Spacer margin={spacerMargin}/>
                                {!isDisplay && !isGroup && (
                                    <>
                                        <FieldTypeSelect path={path ?? ''}
                                                         options={withPlainLabels(itemType.filter((t: IValueSet) => !['group', 'display', 'reference'].includes(t.code)), ANSWER_TYPE_LABELS)}/>
                                        {watchPath<string>(`${path}.text`)?.trim() && (
                                            <button type="button" className="btn btn-blue-ghost" onClick={() => setAssistFieldPath(path ?? null)}>
                                                Suggest a type and question
                                            </button>
                                        )}

                                        {assistFieldPath === path && (
                                            <FieldTypeAssist
                                                fieldLabel={watchPath<string>(`${path}.text`) ?? ''}
                                                typeChange={match => {
                                                    const from = fieldTypeKeyOf(type, watchPath<string>(`${path}.regex`));
                                                    const to = match.answerType;
                                                    if (!to || to === from) return;
                                                    return {
                                                        from: namedFieldType(from)?.label ?? ANSWER_TYPE_LABELS[from] ?? 'current type',
                                                        to: namedFieldType(to)?.label ?? ANSWER_TYPE_LABELS[to] ?? to,
                                                    };
                                                }}
                                                onAccept={(match) => {
                                                    const fromKey = fieldTypeKeyOf(type, watchPath<string>(`${path}.regex`));
                                                    if (match.answerType && match.answerType !== fromKey) {
                                                        for (const [field, value] of Object.entries(fieldTypePatch(match.answerType, fromKey))) {
                                                            setValue(`${path}.${field}` as Parameters<typeof setValue>[0], value as never, { shouldDirty: true });
                                                        }
                                                    }
                                                    // RHF PathValue has no literal for nested item.code; the array value collapses to never here.
                                                    setValue(`${path}.code` as Parameters<typeof setValue>[0], [{ system: 'http://loinc.org', code: match.code, display: match.display }] as never, { shouldDirty: true });
                                                    if (match.unit) {
                                                        const unitCoding = { system: 'http://unitsofmeasure.org', code: match.unit, display: match.unit };
                                                        const resolvedType = match.answerType ?? type;
                                                        if (["integer", "decimal"].includes(resolvedType)) {
                                                            setValue(`${path}.unit` as Parameters<typeof setValue>[0], unitCoding as never, { shouldDirty: true });
                                                        } else if (resolvedType === 'quantity') {
                                                            setValue(`${path}.unitOption` as Parameters<typeof setValue>[0], [unitCoding] as never, { shouldDirty: true });
                                                        }
                                                    }

                                                    setAssistFieldPath(null);
                                                }}
                                                onClose={() => setAssistFieldPath(null)}/>
                                        )}
                                        <Spacer margin={spacerMargin}/>
                                    </>
                                )}
                                {['quantity', 'integer', 'decimal'].includes(type) && (
                                    <>
                                        <UcumUnitSearch label="Units"
                                                        context={`${path}.${type === 'quantity' ? 'unitOption' : 'unit'}`}
                                                        multiple={type === 'quantity'}
                                                        disabled={submitting}/>

                                        <Spacer margin={spacerMargin}/>
                                    </>
                                )}
                                {!isDisplay && (
                                    <>
                                        <Controller key={`${path}.required`}
                                                    name={`${path}.required`}
                                                    control={control}
                                                    render={({ field }) => (
                                                        <ToggleControl 
                                                                       checked={field.value}
                                                                       onChange={field.onChange}
                                                                       label="Required"
                                                                       disabled={submitting}/>
                                                    )}/>

                                        <Spacer margin={spacerMargin}/>
                                    </>
                                )}

                                {(isChoice || ['group', 'integer'].includes(type)) && (
                                    <details open={isChoice}>
                                        <summary className="ak-disclosure__trigger cursor-pointer">{isChoice ? 'Answer choices' : 'Display'}<ChevronDown className="ak-chev" aria-hidden="true"/></summary>
                                        <div className="ak-disclosure__content">
                                            {questionnaireItemControl && (['group', 'choice', 'open-choice', 'integer'].includes(type)) && (
                                                <>
                                                    {/* itemControl */}
                                                    <Controller key={`${path}.itemControl`}
                                                                name={`${path}.itemControl`}
                                                                control={control}
                                                                render={({ field }) => {
                                                                    const options: IValueSet[] = withPlainLabels(getItemControlOptions(), DISPLAY_AS_LABELS);
                                                                    const selectedOption = options.find((option: IValueSet) => option.code === field.value.code);
                                                                    const customSelectValue: CustomSelectOption | undefined = selectedOption ? {
                                                                        key: selectedOption.code ?? '',
                                                                        name: selectedOption.display ?? ''
                                                                    } : undefined;

                                                                    return (
                                                                        <CustomSelectControl  label="Display as"
                                                                                              options={[
                                                                                                  ...options.map((option: IValueSet) => ({
                                                                                                      key: option.code,
                                                                                                      name: option.display
                                                                                                  }))
                                                                                              ] as CustomSelectOption[]}
                                                                                              value={customSelectValue}
                                                                                              onChange={(newValue: { selectedItem: CustomSelectOption }) => {
                                                                                                  const selectedValueSet = getItemControlOptions().find((option: IValueSet) => option.code === newValue.selectedItem.key);
                                                                                                  field.onChange(selectedValueSet);
                                                                                              }}/>
                                                                    );
                                                                }}/>

                                                    <Spacer margin={spacerMargin}/>

                                                    {isSlider && (
                                                        <>
                                                            {/* sliderStepValue */}
                                                            <Controller key={`${path}.sliderStepValue`}
                                                                        name={`${path}.sliderStepValue`}
                                                                        control={control}
                                                                        render={({ field }) => (
                                                                            <InputControl
                                                                                          {...field}
                                                                                          label="Slider step"
                                                                                          type="number"
                                                                                          min={1}
                                                                                          disabled={submitting}/>
                                                                        )}/>

                                                            <Spacer margin={spacerMargin} />
                                                        </>
                                                    )}

                                                    {/* hide temporarily */}
                                                    {false && isChoice && (
                                                        <>
                                                            {/* choiceOrientation */}
                                                            <Controller key={`${path}.choiceOrientation`}
                                                                        name={`${path}.choiceOrientation`}
                                                                        control={control}
                                                                        render={({ field }) => (
                                                                            <RadioControl label="Choice Orientation"
                                                                                          {...field}
                                                                                          help="Desired orientation when rendering a list of choices"
                                                                                          options={[
                                                                                              { label: 'Horizontal', value: 'horizontal' },
                                                                                              { label: 'Vertical', value: 'vertical' }
                                                                                          ]}
                                                                                          disabled={submitting}/>
                                                                        )}/>

                                                            <Spacer margin={spacerMargin}/>
                                                        </>
                                                    )}
                                                </>
                                            )}
                                            {/* answerOptions */}
                                            {isChoice && (
                                                <>
                                                    {answerOptionArray.length === 0 ? (
                                                        <DismissibleAlert status="info">
                                                            No choices yet. Add at least one choice.
                                                            
                                                        </DismissibleAlert>
                                                    ) : (
                                                        <Panel header="Choices">
                                                            {answerOptionArray.map((answer: ExtendedQuestionnaireItemAnswerOption, index: number) => (
                                                                <PanelBody key={`${path}.answerOption.${index}`}
                                                                           title={answer.value.display || `Choice ${index + 1}`}
                                                                           initialOpen={false}>
                                                                    <Flex justify="end">
                                                                        <FlexItem>
                                                                            <button type="button"
                                                                                    className="btn btn-red-ghost"
                                                                                    title="Remove choice"
                                                                                    aria-label="Remove choice"
                                                                                    onClick={() => removeAnswerOption(path, index)}>
                                                                                <Trash2 />
                                                                            </button>
                                                                        </FlexItem>
                                                                    </Flex>

                                                                    {/* initialSelected */}
                                                                    <Controller key={`${path}.answerOption.${index}.initialSelected`}
                                                                                name={`${path}.answerOption.${index}.initialSelected`}
                                                                                control={control}
                                                                                render={({ field: { value, onChange } }) => (
                                                                                    <ToggleControl 
                                                                                                   label="Selected by default"
                                                                                                   checked={value}
                                                                                                   onChange={(value) => {
                                                                                                       handleAnswerOptionSelectionChange(value, index);
                                                                                                       handleInitialInputChange(answer.value, 0);
                                                                                                       onChange(value);
                                                                                                   }}
                                                                                                   disabled={submitting}/>
                                                                                )}/>

                                                                    <Spacer margin={spacerMargin}/>

                                                                    {/* display */}
                                                                    <Controller key={`${path}.answerOption.${index}.value.display`}
                                                                                name={`${path}.answerOption.${index}.value.display`}
                                                                                control={control}
                                                                                render={({ field }) => (
                                                                                    <InputControl
                                                                                                  {...field}
                                                                                                  label="Option label"
                                                                                                  help="What the patient sees for this answer choice."
                                                                                                  disabled={submitting || isLoincOwnedOption(answer.value.system)}
                                                                                                  onBlur={() => {
                                                                                                      field.onBlur();
                                                                                                      deriveAnswerOptionCodeIfEmpty(path, index);
                                                                                                  }}/>
                                                                                )}/>

                                                                    <Spacer margin={spacerMargin}/>

                                                                    {/* Radix, not WordPress: this whole surface ports to the
                                                                        standalone web client, so new markup stays WP-free. */}
                                                                    <Accordion type="single" collapsible>
                                                                        <AccordionItem value={`${path}.answerOption.${index}.advanced`}>
                                                                            <AccordionTrigger>Codes &amp; score</AccordionTrigger>
                                                                            <AccordionContent>
                                                                            {/* code */}
                                                                            <Controller key={`${path}.answerOption.${index}.value.code`}
                                                                                        name={`${path}.answerOption.${index}.value.code`}
                                                                                        control={control}
                                                                                        render={({ field }) => (
                                                                                            <InputControl
                                                                                                          {...field}
                                                                                                          label="Code"
                                                                                                          help="Set automatically from the option label or imported LOINC code. It cannot be edited because saved answers use it."
                                                                                                          disabled={true}/>
                                                                                        )}/>

                                                                            <Spacer margin={spacerMargin}/>

                                                                            {/* system */}
                                                                            <Controller key={`${path}.answerOption.${index}.value.system`}
                                                                                        name={`${path}.answerOption.${index}.value.system`}
                                                                                        control={control}
                                                                                        render={({ field }) => (
                                                                                            <InputControl
                                                                                                          {...field}
                                                                                                          label="System"
                                                                                                          disabled={true}/>
                                                                                        )}/>

                                                                            <Spacer margin={spacerMargin}/>

                                                                            {/* score */}
                                                                            <div className="flex items-end gap-2">
                                                                                <div className="flex-1">
                                                                                    <Controller key={`${path}.answerOption.${index}.value.score`}
                                                                                                name={`${path}.answerOption.${index}.value.score`}
                                                                                                control={control}
                                                                                                render={({ field }) => (
                                                                                                    <InputControl
                                                                                                                  {...field}
                                                                                                                  label="Score"
                                                                                                                  type="number"
                                                                                                                  disabled={submitting}/>
                                                                                                )}/>
                                                                                </div>

                                                                                <UiButton type="button"
                                                                                          variant="ghost"
                                                                                          size="icon-sm"
                                                                                          aria-label="What is Score?"
                                                                                          onClick={() => setScoreInfoOpen(true)}>
                                                                                    <Info/>
                                                                                </UiButton>
                                                                            </div>

                                                                            <Spacer margin={spacerMargin}/>
                                                                            </AccordionContent>
                                                                        </AccordionItem>
                                                                    </Accordion>
                                                                </PanelBody>
                                                            ))}
                                                        </Panel>
                                                    )}

                                                    <Spacer margin={spacerMargin}/>

                                                    <button type="button"
                                                            className="btn btn-blue"
                                                            onClick={() => addAnswerOption(path)}
                                                            disabled={submitting}>
                                                        <PlusCircle />
                                                        Add choice
                                                    </button>

                                                    <Spacer margin={spacerMargin}/>
                                                </>
                                            )}
                                        </div>
                                    </details>
                                )}

                                <details open>
                                    <summary className="ak-disclosure__trigger cursor-pointer">Layout &amp; ordering<ChevronDown className="ak-chev" aria-hidden="true"/></summary>
                                    <div className="ak-disclosure__content flex flex-col gap-3">
                                        <button type="button" className="btn btn-blue-ghost self-start" onClick={() => setMovingField(true)} disabled={submitting}>
                                            Move to&hellip;
                                        </button>
                                        <Controller key={`${path}.columnSpan`}
                                                    name={`${path}.columnSpan`}
                                                    control={control}
                                                    render={({ field }) => (
                                                        <FieldWidthControl value={field.value} onChange={field.onChange} disabled={submitting}/>
                                                    )}/>
                                        <div className="flex flex-wrap gap-2">
                                            <button type="button"
                                                    className="btn btn-blue-ghost"
                                                    onClick={() => moveSelectedWithinGroup(-1)}
                                                    disabled={submitting || siblingIndex <= 0}>
                                                <ArrowUp aria-hidden="true"/>
                                                Move up
                                            </button>
                                            <button type="button"
                                                    className="btn btn-blue-ghost"
                                                    onClick={() => moveSelectedWithinGroup(1)}
                                                    disabled={submitting || siblingIndex === -1 || siblingIndex >= siblings.length - 1}>
                                                <ArrowDown aria-hidden="true"/>
                                                Move down
                                            </button>
                                        </div>
                                        <p className="ak-field-help">Widths apply on larger screens. Fields stack on phones.</p>
                                    </div>
                                </details>

                                <details>
                                    <summary className="ak-disclosure__trigger cursor-pointer">Help &amp; validation<ChevronDown className="ak-chev" aria-hidden="true"/></summary>
                                    <div className="ak-disclosure__content">
                                        {!isDisplay && (
                                            <>
                                                {['string', 'text'].includes(type) && (
                                                    <>
                                                        {/* entryFormat */}
                                                        <Controller key={`${path}.entryFormat`}
                                                                    name={`${path}.entryFormat`}
                                                                    control={control}
                                                                    render={({ field }) => (
                                                                        <InputControl
                                                                                      {...field}
                                                                                      label="Format hint"
                                                                                      disabled={submitting}/>
                                                                    )}/>

                                                        <Spacer margin={spacerMargin}/>
                                                    </>
                                                )}

                                                {/* help */}
                                                <Controller key={`${path}.help`}
                                                            name={`${path}.help`}
                                                            control={control}
                                                            render={({ field }) => (
                                                                <TextareaControl
                                                                                 {...field}
                                                                                 label="Help text"
                                                                                 disabled={submitting}/>
                                                            )}/>

                                                <Spacer margin={spacerMargin}/>
                                            </>
                                        )}
                                        <Controller key={`${path}.supportLink`}
                                                    name={`${path}.supportLink`}
                                                    control={control}
                                                    render={({ field }) => (
                                                        <InputControl
                                                                      {...field}
                                                                      label="Support link"
                                                                      type="url"
                                                                      disabled={submitting}/>
                                                    )}/>

                                        <Spacer margin={spacerMargin}/>
                                        {!isDisplay && !isGroup && (
                                            <>
                                                {['string', 'text'].includes(type) && (
                                                    <>
                                                        {/* minLength */}
                                                        <Controller key={`${path}.minLength`}
                                                                    name={`${path}.minLength`}
                                                                    control={control}
                                                                    render={({ field }) => (
                                                                        <InputControl
                                                                                      {...field}
                                                                                      label="Minimum length"
                                                                                      type="number"
                                                                                      disabled={submitting}/>
                                                                    )}/>

                                                        <Spacer margin={spacerMargin}/>

                                                        {/* maxLength */}
                                                        <Controller key={`${path}.maxLength`}
                                                                    name={`${path}.maxLength`}
                                                                    control={control}
                                                                    render={({ field }) => (
                                                                        <InputControl
                                                                                      {...field}
                                                                                      label="Maximum length"
                                                                                      type="number"
                                                                                      disabled={submitting}/>
                                                                    )}/>

                                                        <Spacer margin={spacerMargin}/>
                                                    </>
                                                )}
                                                {['integer', 'decimal', 'quantity', 'date', 'dateTime', 'time'].includes(type) && (
                                                    <>
                                                        {/* minValue */}
                                                        <Controller key={`${path}.minValue`}
                                                                    name={`${path}.minValue`}
                                                                    control={control}
                                                                    render={({ field }) => (
                                                                        <InputControl
                                                                                      {...field}
                                                                                      label="Minimum"
                                                                                      type={type === 'integer' || type === 'decimal' ? 'number' : type === 'date' || type === 'dateTime' ? 'date' : type === 'time' ? 'time' : 'text'}
                                                                                      disabled={submitting}/>
                                                                    )}/>

                                                        <Spacer margin={spacerMargin}/>

                                                        {/* maxValue */}
                                                        <Controller key={`${path}.maxValue`}
                                                                    name={`${path}.maxValue`}
                                                                    control={control}
                                                                    render={({ field }) => (
                                                                        <InputControl
                                                                                      {...field}
                                                                                      label="Maximum"
                                                                                      type={type === 'integer' || type === 'decimal' ? 'number' : type === 'date' || type === 'dateTime' ? 'date' : type === 'time' ? 'time' : 'text'}
                                                                                      disabled={submitting}/>
                                                                    )}/>

                                                        <Spacer margin={spacerMargin}/>
                                                    </>
                                                )}
                                                <p className="ak-field-help">Validation follows the answer type you choose.</p>
                                            </>
                                        )}
                                    </div>
                                </details>

                                <details open={enableWhenArray.length > 0}>
                                    <summary className="ak-disclosure__trigger cursor-pointer">Show this field when&hellip;<ChevronDown className="ak-chev" aria-hidden="true"/></summary>
                                    <div className="ak-disclosure__content">
                                        {enableWhenArray.length === 0 ? (
                                            <DismissibleAlert status="info">
                                                Always shown. Add conditions using another question&rsquo;s answer; with more than one, choose All or Any.
                                            </DismissibleAlert>
                                        ) : (
                                            <Panel>
                                                {enableWhenArray.map((condition: ExtendedQuestionnaireItemEnableWhen, index: number) => (
                                                    <PanelBody title={condition.question?.text ?? 'Choose a question'}
                                                               key={condition.question?.linkId}
                                                               initialOpen={false}>
                                                        <Flex justify="end">
                                                            <FlexItem>
                                                                <button type="button"
                                                                        className="btn btn-red-ghost"
                                                                        title="Remove condition"
                                                                        aria-label="Remove condition"
                                                                        onClick={() => removeEnableWhen(path, index)}>
                                                                    <Trash2 />
                                                                </button>
                                                            </FlexItem>
                                                        </Flex>

                                                        {/* question */}
                                                        <Controller key={`${path}.enableWhen.${index}.question`}
                                                                    name={`${path}.enableWhen.${index}.question`}
                                                                    control={control}
                                                                    render={({ field }) => {
                                                                        const options = getQuestionPredicates();
                                                                        const selectedOption = options.find((q: ExtendedQuestionnaireItem) => q.linkId === field.value?.linkId);
                                                                        const customSelectValue: CustomSelectOption | undefined = selectedOption ? {
                                                                            key: selectedOption.linkId,
                                                                            name: selectedOption.text ?? ''
                                                                        } : undefined;

                                                                        return (
                                                                            <CustomSelectControl
                                                                                                 label="Question"
                                                                                                 options={[
                                                                                                     ...options.map((q: ExtendedQuestionnaireItem) => ({
                                                                                                         key: q.linkId,
                                                                                                         name: q.text
                                                                                                     }))
                                                                                                 ] as CustomSelectOption[]}
                                                                                                 value={customSelectValue}
                                                                                                 onChange={(newValue: { selectedItem: CustomSelectOption }) => {
                                                                                                     const selectedQuestion = options.find((q: ExtendedQuestionnaireItem) => q.linkId === newValue.selectedItem.key);
                                                                                                     field.onChange(selectedQuestion);
                                                                                                 }}/>
                                                                        );
                                                                    }}/>

                                                        <Spacer margin={spacerMargin}/>

                                                        {enableWhenArray[index].question && (
                                                            <>
                                                                {/* operator */}
                                                                <FhirCode label="Condition"
                                                                          context={`${path}.enableWhen.${index}.operator`}
                                                                          options={withPlainLabels(getApplicableQuestionnaireEnableWhenOperators(condition), CONDITION_OPERATOR_LABELS)}/>

                                                                <Spacer margin={spacerMargin}/>
                                                            </>
                                                        )}

                                                        {enableWhenArray[index].question && enableWhenArray[index].operator && (
                                                            <>
                                                                <Controller key={`${path}.enableWhen.${index}.answer`}
                                                                            name={`${path}.enableWhen.${index}.answer`}
                                                                            control={control}
                                                                            render={({ field }) => {
                                                                                const operator = watchPath<ExtendedQuestionnaireItemEnableWhen['operator']>(`${path}.enableWhen.${index}.operator`);
                                                                                const questionType = watchPath<ExtendedQuestionnaireItem['type']>(`${path}.enableWhen.${index}.question.type`);

                                                                                // 'empty' is not a FHIR enableWhen operator (the union is
                                                                                // exists | = | != | > | < | >= | <=) and nothing here ever
                                                                                // produces one, so that half of the test never matched.
                                                                                if (operator === 'exists') {
                                                                                    return <></>;
                                                                                }

                                                                                if (questionType === 'choice' || questionType === 'open-choice') {
                                                                                    const options: Coding[] = (enableWhenArray[index].question.answerOption ?? []).map((answerOption) => (answerOption as ExtendedQuestionnaireItemAnswerOption).value);
                                                                                    const selectedOption = options.find((answer) => answer.code === field.value?.code);
                                                                                    const customSelectValue: CustomSelectOption | undefined = selectedOption ? {
                                                                                        key: selectedOption.code ?? '',
                                                                                        name: selectedOption.display ?? ''
                                                                                    } : undefined;

                                                                                    return (
                                                                                        <CustomSelectControl
                                                                                                             label="Answer"
                                                                                                             options={[
                                                                                                                 ...options.map((option) => ({
                                                                                                                     key: option.code,
                                                                                                                     name: option.display
                                                                                                                 }))
                                                                                                             ] as CustomSelectOption[]}
                                                                                                             value={customSelectValue}
                                                                                                             onChange={(newValue: { selectedItem: CustomSelectOption }) => {
                                                                                                                 const selectedAnswer = options.find((answer) => answer.code === newValue.selectedItem.key);
                                                                                                                 field.onChange(selectedAnswer);
                                                                                                             }}/>
                                                                                    );
                                                                                }

                                                                                if (questionType === 'boolean') {
                                                                                    return (
                                                                                        <ToggleControl 
                                                                                                       label="Answer is yes"
                                                                                                       checked={field.value}
                                                                                                       onChange={field.onChange}/>
                                                                                    );
                                                                                }

                                                                                return (
                                                                                    <InputControl
                                                                                                  {...field}
                                                                                                  label="Answer"
                                                                                                  type={
                                                                                                      questionType === 'integer' || questionType === 'decimal' ? 'number' :
                                                                                                          questionType === 'date' ? 'date' :
                                                                                                              questionType === 'dateTime' ? 'datetime-local' :
                                                                                                                  questionType === 'time' ? 'time' : 'text'
                                                                                                  }
                                                                                                  disabled={submitting}/>
                                                                                );
                                                                            }}/>

                                                                <Spacer margin={spacerMargin}/>
                                                            </>
                                                        )}
                                                    </PanelBody>
                                                ))}
                                            </Panel>
                                        )}

                                        <Spacer margin={spacerMargin}/>

                                        <button type="button"
                                                style={{ display: 'block', width: '100%' }}
                                                className="btn btn-blue"
                                                onClick={() => addEnableWhen(path)}
                                                disabled={submitting}>
                                            <PlusCircle />
                                            Add condition
                                        </button>

                                        <Spacer margin={spacerMargin}/>

                                        {enableWhenArray.length > 1 && (
                                            <>
                                                {/* enableBehavior */}
                                                <Controller key={`${path}.enableBehavior`}
                                                            name={`${path}.enableBehavior`}
                                                            control={control}
                                                            render={({ field }) => (
                                                                <RadioControl label="Show this field when"
                                                                              options={questionnaireEnableBehavior.map((option: IValueSet) => (
                                                                                  {
                                                                                      value: option.code,
                                                                                      label: ENABLE_BEHAVIOR_LABELS[option.code] ?? option.display
                                                                                  }
                                                                              ))}
                                                                              selected={field.value}
                                                                              onChange={field.onChange}/>
                                                            )}/>

                                                <Spacer margin={spacerMargin}/>
                                            </>
                                        )}
                                    </div>
                                </details>

                                <details>
                                    <summary className="ak-disclosure__trigger cursor-pointer">Coding &amp; advanced<ChevronDown className="ak-chev" aria-hidden="true"/></summary>
                                    <div className="ak-disclosure__content">
                                        {/* code */}
                                        {/* Rule: Display items cannot have a "code" asserted */}
                                        {!isDisplay && (
                                            <>
                                                <FhirCodeDisplay path={`${path}.code`}/>

                                                <Spacer margin={spacerMargin}/>
                                            </>
                                        )}
                                        {!isDisplay && (
                                            <>
                                                {selectedItem.parent?.itemControl?.code !== 'gtable' && type !== 'boolean' && (
                                                    <>
                                                        {/* repeats */}
                                                        <Controller key={`${path}.repeats`}
                                                                    name={`${path}.repeats`}
                                                                    control={control}
                                                                    render={({ field }) => (
                                                                        <ToggleControl 
                                                                                       checked={field.value}
                                                                                       onChange={(value: boolean) => {
                                                                                           handleRepeatsChange(value);
                                                                                           field.onChange(value);
                                                                                       }}
                                                                                       label="Allow repeated answers"
                                                                                       disabled={submitting}/>
                                                                    )}/>

                                                        <Spacer margin={spacerMargin}/>
                                                    </>
                                                )}

                                                {repeats && (
                                                    <>
                                                        {isRequired && (
                                                            <>
                                                                {/* minOccurs */}
                                                                <Controller key={`${path}.minOccurs`}
                                                                            name={`${path}.minOccurs`}
                                                                            control={control}
                                                                            render={({ field }) => (
                                                                                <InputControl
                                                                                              value={field.value}
                                                                                              onChange={(value?: string) => {
                                                                                                  handleMinOccursChange(Number(value));
                                                                                                  field.onChange(value);
                                                                                              }}
                                                                                              label="Minimum answers"
                                                                                              type="number"
                                                                                              min={1}
                                                                                              disabled={submitting}/>
                                                                            )}/>

                                                                <Spacer margin={spacerMargin}/>
                                                            </>
                                                        )}

                                                        {/* maxOccurs */}
                                                        <Controller key={`${path}.maxOccurs`}
                                                                    name={`${path}.maxOccurs`}
                                                                    control={control}
                                                                    render={({ field }) => (
                                                                        <InputControl
                                                                                      value={field.value}
                                                                                      onChange={(value?: string) => {
                                                                                          handleMaxOccursChange(Number(value));
                                                                                          field.onChange(value);
                                                                                      }}
                                                                                      label="Maximum answers"
                                                                                      type="number"
                                                                                      min={2}
                                                                                      disabled={submitting}/>
                                                                    )}/>

                                                        <Spacer margin={spacerMargin}/>
                                                    </>
                                                )}

                                                {!isDisabledByParent() && (
                                                    <>
                                                        {/* readOnly */}
                                                        <Controller key={`${path}.readOnly`}
                                                                    name={`${path}.readOnly`}
                                                                    control={control}
                                                                    render={({ field }) => (
                                                                        <ToggleControl 
                                                                                       checked={field.value}
                                                                                       onChange={field.onChange}
                                                                                       label="Read-only answer"
                                                                                       disabled={submitting}/>
                                                                    )}/>

                                                        <Spacer margin={spacerMargin}/>
                                                    </>
                                                )}
                                            </>
                                        )}
                                        <Controller key={`${path}.hidden`}
                                                    name={`${path}.hidden`}
                                                    control={control}
                                                    render={({ field }) => (
                                                        <ToggleControl 
                                                                       checked={field.value}
                                                                       onChange={field.onChange}
                                                                       label="Hidden field"
                                                                       disabled={submitting}/>
                                                    )}/>
                                        {isPublic && isHiddenTextField({
                                            type, repeats, answerOption: answerOptionArray, hidden: watchPath<boolean>(`${path}.hidden`),
                                        }) && (
                                            <Controller
                                                key={`${path}.urlParameter`}
                                                name={`${path}.urlParameter`}
                                                defaultValue=""
                                                control={control}
                                                render={({ field }) => (
                                                    <div className="mt-2">
                                                        <InputControl
                                                            {...field}
                                                            value={field.value ?? ''}
                                                            label="Fill from a URL parameter"
                                                            disabled={submitting}
                                                            help="Enter source to use a link like ?source=mail. If the value is missing, blank or too long, the form uses the Initial answer."
                                                        />
                                                        {field.value?.trim() && !isUrlParameterName(field.value.trim()) && (
                                                            <p role="alert">Use up to 64 letters, numbers, dots, dashes or underscores.</p>
                                                        )}
                                                    </div>
                                                )}
                                            />
                                        )}

                                        <Spacer margin={spacerMargin}/>
                                        {/* prefix */}
                                        <Controller key={`${path}.prefix`}
                                                    name={`${path}.prefix`}
                                                    control={control}
                                                    render={({ field }) => (
                                                        <InputControl
                                                                      value={field.value}
                                                                      onChange={field.onChange}
                                                                      label="Question number"
                                                                      disabled={submitting}/>
                                                    )}/>

                                        <Spacer margin={spacerMargin}/>
                                        {!isDisplay && !isGroup && (
                                            <>
                                                {/* Rule: If one or more answerOption is present, initial[x] must be missing */}
                                                {type !== 'choice' && type !== 'open-choice' && answerOptionArray.length === 0 && (
                                                    <>
                                                        {initialArray.map((_initial: ExtendedQuestionnaireItemInitial, index: number) => {
                                                            return (
                                                                <>
                                                                    <Flex key={`${path}.initial.${index}`}>
                                                                        <FlexBlock>
                                                                            {type === 'boolean' && (
                                                                                <>
                                                                                    <Controller key={`${path}.initial.${index}.value`}
                                                                                                name={`${path}.initial.${index}.value`}
                                                                                                control={control}
                                                                                                render={({ field }) => (
                                                                                                    <BooleanInitialControl
                                                                                                                   value={field.value}
                                                                                                                   onChange={(value: boolean | null) => {
                                                                                                                       field.onChange(value);
                                                                                                                       handleInitialInputChange(value ?? null, index);
                                                                                                                   }}
                                                                                                                   disabled={submitting}/>
                                                                                                )}/>
                                                                                </>
                                                                            )}

                                                                            {type !== 'boolean' && (
                                                                                <>
                                                                                    <Controller key={`${path}.initial.${index}.value`}
                                                                                                name={`${path}.initial.${index}.value`}
                                                                                                control={control}
                                                                                                render={({ field }) => (
                                                                                                    <InputControl
                                                                                                                  value={field.value}
                                                                                                                  onChange={(value?: string) => {
                                                                                                                      field.onChange(value);
                                                                                                                      handleInitialInputChange(value ?? null, index);
                                                                                                                  }}
                                                                                                                  label="Initial answer (optional)"
                                                                                                                  type={
                                                                                                                      type === 'integer' || type === 'decimal' ? 'number' :
                                                                                                                          type === 'date' ? 'date' :
                                                                                                                              type === 'dateTime' ? 'datetime-local' :
                                                                                                                                  type === 'time' ? 'time' : 'text'
                                                                                                                  }
                                                                                                                  disabled={submitting}/>
                                                                                                )}/>
                                                                                </>
                                                                            )}
                                                                        </FlexBlock>

                                                                        {initialArray.length > 1 && (
                                                                            <FlexItem style={{ marginTop: '24px' }}>
                                                                                <button type="button"
                                                                                        className="btn btn-red-ghost"
                                                                                        title="Remove initial value"
                                                                                        aria-label="Remove initial value"
                                                                                        onClick={() => removeInitial(path, index)}>
                                                                                    <Trash2 />
                                                                                </button>
                                                                            </FlexItem>
                                                                        )}
                                                                    </Flex>

                                                                    <Spacer margin={spacerMargin}/>
                                                                </>
                                                            )
                                                        })}

                                                        <Spacer margin={spacerMargin}/>

                                                        {/* Rule: Can only have multiple initial values for repeating items */}
                                                        {repeats && (
                                                            <>
                                                                <button type="button"
                                                                        style={{ display: 'block', width: '100%' }}
                                                                        className="btn btn-blue"
                                                                        onClick={() => addInitial(path)}
                                                                        disabled={submitting || !canAddInitial(path)}>
                                                                    <PlusCircle />
                                                                    Add initial answer
                                                                </button>

                                                                <Spacer margin={spacerMargin}/>
                                                            </>
                                                        )}
                                                    </>
                                                )}
                                            </>
                                        )}
                                    </div>
                                </details>

                                <Spacer margin={spacerMargin}/>
                                <button type="button" className="btn btn-red-ghost" onClick={() => setDeleteTarget(selectedItem)} disabled={submitting}>
                                    <Trash2 aria-hidden="true"/>
                                    Delete field
                                </button>
                            </div>
                        ) : null;

                        const palette = <FieldPalette disabled={submitting} draggable={!isPhone}
                                                      destination={addTarget ? fieldName(addTarget) : undefined}
                                                      onAdd={initialType => {
                                                          setPaletteOpen(false);
                                                          setAddFieldTarget({ group: addTarget, initialType });
                                                      }}/>;
                        const sidebar = (
                            <aside className="ak-editor-sidebar" aria-label="Form fields">
                                <Tabs value={fieldTab} onValueChange={value => setFieldTab(value as 'add' | 'settings')}>
                                    <TabsList variant="line" aria-label="Field tools">
                                        <TabsTrigger value="add">Add fields</TabsTrigger>
                                        <TabsTrigger value="settings">Field settings</TabsTrigger>
                                    </TabsList>
                                    <TabsContent value="add" className="ak-editor-sidebar-body">{palette}</TabsContent>
                                    <TabsContent value="settings" className="ak-editor-sidebar-body">
                                        {inspector ?? <p className="ak-field-help">Select a field on the form to edit its settings.</p>}
                                    </TabsContent>
                                </Tabs>
                            </aside>
                        );

                        return (
                            <div className="flex flex-col gap-4">
                                <div className="ak-toolbar">
                                    <button type="button" className="btn btn-blue-ghost" onClick={() => {
                                        setFieldTab('add');
                                        if (isPhone) setPaletteOpen(true);
                                    }} disabled={submitting}>
                                        <PlusCircle aria-hidden="true"/> Add fields
                                    </button>
                                    {fieldEntries.length > 0 && (
                                        <details>
                                            <summary className="ak-disclosure__trigger cursor-pointer">Jump to field<ChevronDown className="ak-chev" aria-hidden="true"/></summary>
                                            <ul className="ak-disclosure__content ak-menu" aria-label="Fields in this form">
                                                {fieldEntries.map((entry) => (
                                                    <li key={entry.linkId} style={{ paddingInlineStart: entry.depth * 16 }}>
                                                        <button type="button"
                                                                className="ak-menu__item"
                                                                aria-current={selectedItem?.linkId === entry.linkId ? 'true' : undefined}
                                                                onClick={() => selectField(entry.linkId, true)}>
                                                            {entry.name}
                                                        </button>
                                                    </li>
                                                ))}
                                            </ul>
                                        </details>
                                    )}
                                </div>
                                <p className="ak-field-help">Use the grip to move a field. Drag its right edge to resize. Select it to edit.</p>
                                <QuestionnairePreview selectedItem={selectedItem}
                                                      ignoreValidation layoutEditable
                                                      onSelectItem={setSelectedItem}
                                                      onFieldClick={(linkId, moving) => selectField(linkId, false, !moving)}
                                                      renderFieldActions={item => {
                                                          const siblings = getValuesPath<ExtendedQuestionnaireItem[]>(item.parent ? `${item.parent.path}.item` : 'item') ?? [];
                                                          return (
                                                          <DropdownMenu label={`Field actions for ${fieldName(item)}`}
                                                                        icon={<MoreHorizontal aria-hidden="true"/>}
                                                                        className="ak-editor-field-menu" disabled={submitting}>
                                                              <DropdownMenuItem onSelect={() => selectField(item.linkId, false)}>Field settings</DropdownMenuItem>
                                                              <DropdownMenuItem disabled={siblings[0]?.linkId === item.linkId}
                                                                                onSelect={() => moveSelectedWithinGroup(-1, item)}>Move up</DropdownMenuItem>
                                                              <DropdownMenuItem disabled={siblings.at(-1)?.linkId === item.linkId}
                                                                                onSelect={() => moveSelectedWithinGroup(1, item)}>Move down</DropdownMenuItem>
                                                              <DropdownMenuItem onSelect={() => {
                                                                  setSelectedItem(item);
                                                                  setSettingsSheetOpen(false);
                                                                  setMovingField(true);
                                                              }}>Move to…</DropdownMenuItem>
                                                              <DropdownMenuItem destructive onSelect={() => setDeleteTarget(item)}>Delete field</DropdownMenuItem>
                                                          </DropdownMenu>
                                                          );
                                                      }}
                                                      onInsertField={(initialType, parentLinkId, beforeLinkId) => {
                                                          const group = parentLinkId
                                                              ? findItemByLinkId(getValues('item'), parentLinkId) as ExtendedQuestionnaireItem | undefined
                                                              : undefined;
                                                          if (parentLinkId && !group) return;
                                                          setAddFieldTarget({ initialType, group, beforeLinkId });
                                                      }}
                                                      renderEditorLayout={canvas => (
                                                          <div className="ak-editor-layout">
                                                              <div className="ak-editor-canvas">{canvas}</div>
                                                              {!isPhone && sidebar}
                                                              {isPhone && (
                                                                  <Dialog open={paletteOpen || Boolean(selectedItem && settingsSheetOpen)}
                                                                          onOpenChange={open => { if (!open) { setPaletteOpen(false); setSettingsSheetOpen(false); } }}>
                                                                      <DialogContent className="ak-editor-sheet flex flex-col gap-0 p-0 w-full max-w-lg">
                                                                          <DialogHeader className="ak-overlay__header border-b border-border">
                                                                              <DialogTitle>{paletteOpen ? 'Add fields' : 'Field settings'}</DialogTitle>
                                                                          </DialogHeader>
                                                                          <div className="ak-overlay__body">{paletteOpen ? palette : inspector}</div>
                                                                      </DialogContent>
                                                                  </Dialog>
                                                              )}
                                                          </div>
                                                      )}/>

                                {movingField && selectedItem && (
                                    <MoveFieldDialog tree={items ?? []}
                                                     field={selectedItem}
                                                     isDraft={watch('status') === 'draft'}
                                                     onMove={(parentLinkId, index) => {
                                                         moveSelectedTo(parentLinkId, index);
                                                         setMovingField(false);
                                                     }}
                                                     onClose={() => setMovingField(false)}/>
                                )}

                                {addFieldTarget && (
                                    <AddFieldDialog formTitle={watch('title') || (isPublic ? 'Untitled form' : 'Untitled questionnaire')}
                                                    clinical={!isPublic}
                                                    initialType={addFieldTarget.initialType}
                                                    destination={addFieldTarget.group ? fieldName(addFieldTarget.group) : undefined}
                                                    itemControls={getItemControlCodings()}
                                                    onAdd={(field) => {
                                                        if (!addItem(field.type === 'group' || field.type === 'display' ? field.type : 'question', addFieldTarget.group, field, addFieldTarget.beforeLinkId)) return;
                                                        setAddFieldTarget(null);
                                                        setSuccess('Field added. Preview it, then save the form to keep it.');
                                                    }}
                                                    onImport={(selection, intoDestination) => {
                                                        if (!addItem(selection.type, intoDestination ? addFieldTarget.group : undefined, selection.item,
                                                            intoDestination ? addFieldTarget.beforeLinkId : undefined)) return;
                                                        setAddFieldTarget(null);
                                                    }}
                                                    onClose={() => setAddFieldTarget(null)}/>
                                )}
                            </div>
                        );
                    })()}
                </div>
                </div>
            </form>
        </FormProvider>
    );
};

// The editor holds one form's state, so opening another form, even from the address bar, mounts a fresh editor.
/** The questionnaire's status as its header names it; an unknown status is left unnamed. */
const CLINICAL_STATUS: Record<string, string> = { draft: 'Draft', active: 'Active', retired: 'Retired' };

const QuestionnairePage = () => {
    const { templateId, id, loincId } = useParams<{ templateId: string; id: string; loincId: string; }>();
    return <QuestionnaireEditor key={`${templateId ?? ''}/${id ?? ''}/${loincId ?? ''}`}/>;
};

export default QuestionnairePage;
