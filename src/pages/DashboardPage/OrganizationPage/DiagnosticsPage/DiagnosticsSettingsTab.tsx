import { useEffect, useState } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { useAuthServiceContext } from "../../../../services/AuthService.tsx";
import { useOrganizationServiceContext } from "../../../../services/OrganizationService.tsx";
import { Checkbox } from "../../../../components/ui/checkbox.tsx";
import { Label } from "../../../../components/ui/label.tsx";
import { relayServerFailure } from "../../../../utils/fetchFailureMessage";
import {
    DIAGNOSTICS_FIELDS,
    DIAGNOSTICS_SETTINGS_EXTENSION_URL,
    type DiagnosticsDeclaration,
    type DiagnosticsField,
    diagnosticsExtension,
    hasDeclaredDiagnostics,
    readDiagnosticsDeclaration,
} from "../../../../utils/organizationDiagnostics";
import "./DiagnosticsPage.css";

// How the practice handles laboratory work, which is what the other two tabs need before they can
// offer anything.
//
// Seeded on the org ID rather than the object, the guard every settings section here carries: a save
// hands back a new object reference, so keying on the object re-seeds and clobbers what was saved.

type Answers = Record<DiagnosticsField, boolean>;

const seed = (declaration: DiagnosticsDeclaration): Answers =>
    Object.fromEntries(DIAGNOSTICS_FIELDS.map((field) => [field, declaration[field] === true])) as Answers;

const DiagnosticsSettingsTab = ({ onSaved, onManage }: {
    onSaved?: () => void;
    onManage?: (tab: "laboratories" | "catalogue") => void;
}) => {
    const { currentOrganization, setWpOrganization } = useAuthServiceContext();
    const { updateDiagnosticsSettings } = useOrganizationServiceContext();

    const declaration = readDiagnosticsDeclaration(currentOrganization ?? undefined);
    const neverAsked = !hasDeclaredDiagnostics(declaration);

    const [answers, setAnswers] = useState<Answers>(() => seed(declaration));
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);
    const [error, setError] = useState<string>();

    useEffect(() => {
        setAnswers(seed(readDiagnosticsDeclaration(currentOrganization ?? undefined)));
        setError(undefined);
        setSaved(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentOrganization?.id]);

    const choice = (field: DiagnosticsField, label: string) => (
        <div className="diagnostics-choice">
            <Checkbox
                id={"diagnostics-" + field}
                checked={answers[field]}
                onCheckedChange={(checked) => {
                    setAnswers((current) => ({ ...current, [field]: checked === true }));
                    setSaved(false);
                }}
            />
            <Label htmlFor={"diagnostics-" + field}>{label}</Label>
        </div>
    );

    const save = async () => {
        // Who the laboratory accepts orders from only means something while it performs tests, so
        // those two are left as they were rather than answered by turning the laboratory off.
        const { acceptsOwnOrders, acceptsOutsideOrders, ...rest } = answers;
        const sent: DiagnosticsDeclaration = answers.laboratory ? { ...rest, acceptsOwnOrders, acceptsOutsideOrders } : rest;
        setSaving(true);
        setError(undefined);
        try {
            await updateDiagnosticsSettings(sent);
            // The declaration rides on the Organization, so the copy held in context is now stale and
            // every other tab reads its answer from there.
            if (currentOrganization) {
                setWpOrganization({
                    ...currentOrganization,
                    extension: [
                        ...(currentOrganization.extension ?? []).filter(
                            (e) => e.url !== DIAGNOSTICS_SETTINGS_EXTENSION_URL,
                        ),
                        diagnosticsExtension({ ...declaration, ...sent }),
                    ],
                });
            }
            setSaved(true);
            onSaved?.();
        } catch (err) {
            console.error("Error saving diagnostics settings:", err);
            setError(relayServerFailure(err, "Could not save that. Please try again."));
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="diagnostics-setup">
            <section className="ak-card ak-card--panel">
                <h2 className="ak-section-title">How does your practice handle laboratory work?</h2>
                <div className="diagnostics-setup__lede">
                    <p className="ak-body">
                        Choose everything your practice does. Collecting a specimen and performing the test are
                        separate.
                    </p>
                </div>
                {neverAsked ? (
                    <p className="ak-field-help">
                        Nothing can be added to the test catalogue until the practice performs tests or has
                        imaging on site.
                    </p>
                ) : null}

                {error ? (
                    <div className="ak-notice ak-notice--error" role="alert">
                        <AlertCircle className="h-4 w-4" aria-hidden="true" />
                        <span>{error}</span>
                    </div>
                ) : null}

                {choice("ordersExternal", "We order tests from external laboratories")}
                {choice("collectsSpecimens", "We collect specimens at our practice")}
                {choice("laboratory", "We perform tests in our own laboratory")}

                {answers.laboratory ? (
                    <div className="diagnostics-setup__inset">
                        <div className="diagnostics-setup__inset-head">
                            <h3 className="ak-section-title">Orders our laboratory accepts</h3>
                        </div>
                        {choice("acceptsOwnOrders", "From our own practitioners")}
                        {choice("acceptsOutsideOrders", "From other practices")}
                        <div className="diagnostics-setup__inset-note">
                            <p className="ak-field-help">
                                Outside practices do not need an Akashic account to send a requisition.
                            </p>
                        </div>
                    </div>
                ) : null}

                <hr className="ak-rule"/>
                <div>
                    <h3 className="ak-section-title">Imaging</h3>
                    {choice("imaging", "We have imaging equipment on site")}
                </div>

                <div className="diagnostics-setup__footer">
                    <button type="button" className="btn btn-green" disabled={saving} onClick={() => void save()}>
                        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                        Save practice setup
                    </button>
                </div>
                <p className="ak-status-line" role="status">{saved ? "Practice setup saved." : ""}</p>
            </section>

            <section className="ak-card ak-card--panel">
                <h2 className="ak-section-title">Next, configure the work you do</h2>
                <div className="diagnostics-setup__row">
                    <div>
                        <p className="ak-card__title">External laboratories</p>
                        <p className="ak-body">Connections, practice accounts and each laboratory&rsquo;s order codes.</p>
                    </div>
                    <button type="button" className="btn btn-blue-ghost" onClick={() => onManage?.("laboratories")}>
                        Manage laboratories
                    </button>
                </div>
                <hr className="ak-rule"/>
                <div className="diagnostics-setup__row">
                    <div>
                        <p className="ak-card__title">Our test catalogue</p>
                        <p className="ak-body">
                            Tests we perform, specimen requirements, entry questions and expected results.
                        </p>
                    </div>
                    <button type="button" className="btn btn-blue-ghost" onClick={() => onManage?.("catalogue")}>
                        Manage tests
                    </button>
                </div>
                <hr className="ak-rule"/>
            </section>
        </div>
    );
};

export default DiagnosticsSettingsTab;
