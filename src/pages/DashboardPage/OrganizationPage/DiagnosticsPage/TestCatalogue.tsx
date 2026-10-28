import { useState } from "react";
import { AlertCircle, Loader2, Pencil, Plus } from "lucide-react";
import { Button } from "../../../../components/ui/button.tsx";
import { Badge } from "../../../../components/ui/badge.tsx";
import { Alert, AlertDescription } from "../../../../components/ui/alert.tsx";
import { EmptyState } from "../../../../components/ui/empty-state.tsx";
import { FlaskConical } from "lucide-react";
import {
    useDiagnosticCatalogue,
    type OrderableRow,
} from "../../../../hooks/useDiagnosticCatalogue.ts";
import type { DiagnosticsDeclaration } from "../../../../utils/organizationDiagnostics";
import { declaredKinds } from "../../../../utils/organizationDiagnostics";
import TestEditor, { type EditorTarget } from "./TestEditor.tsx";
import "./DiagnosticsPage.css";

// The tests this practice offers.
//
// A retired test stays listed rather than disappearing: results already filed against it still name
// it, and turning it back on is one press. So there is no delete here and none on the server.
//
// What can be ADDED is governed by what the practice declared. Neither declared means nothing to add
// - not everything - which is why the empty state points at the Settings tab rather than at a button.

const tubeOf = (row: OrderableRow) => [row.container, row.volume].filter(Boolean).join(" · ");

const TestCatalogue = ({ declaration }: { declaration: DiagnosticsDeclaration }) => {
    const { orderables, loading, error, reload, addTest, saveTest, latestRow } = useDiagnosticCatalogue();
    const [target, setTarget] = useState<EditorTarget>();

    const kinds = declaredKinds(declaration);

    if (loading) {
        return (
            <p className="diagnostics-note diagnostics-loading">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading the test catalogue…
            </p>
        );
    }

    return (
        <div className="diagnostics-catalogue">
            {error ? (
                <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription>{error}</AlertDescription>
                    <Button className="btn btn-blue-ghost diagnostics-retry" onClick={() => void reload()}>
                        Try again
                    </Button>
                </Alert>
            ) : null}

            <section className="ak-card ak-card--panel diagnostics-panel">
                <h2 className="ak-section-title">Our test catalogue</h2>
                <p className="ak-body">Tests this practice performs. The same definitions support internal and outside orders.</p>

                {kinds.length === 0 ? (
                    <EmptyState
                        icon={FlaskConical}
                        title="Say what this practice runs first"
                        description="A test belongs to a laboratory or to imaging. Declare one on the Settings tab and it can be added here."
                        size="compact"
                    />
                ) : null}

                {error && orderables.length === 0 ? null : orderables.length === 0 ? (
                    kinds.length > 0 ? (
                        <EmptyState
                            icon={FlaskConical}
                            title="No tests yet"
                            description="Add the tests your practice runs in-house so collection uses the right tube and results include the correct units."
                            size="compact"
                        />
                    ) : null
                ) : (
                    <ul className="diagnostics-list">
                        {orderables.map((row) => (
                            <li className="diagnostics-row" key={row.id}>
                                <div className="diagnostics-row-lead">
                                    {row.code ? (
                                        <span className="diagnostics-code">{row.code}</span>
                                    ) : null}
                                    <span className="diagnostics-name">{row.name ?? "Unnamed test"}</span>
                                    <Badge variant="outline">{row.kind ?? "laboratory"}</Badge>
                                    {row.offered ? null : <Badge variant="outline">Not offered</Badge>}
                                </div>
                                <p className="diagnostics-row-detail">
                                    {[
                                        tubeOf(row) || undefined,
                                        row.analytes?.length
                                            ? `${row.analytes.length} result${row.analytes.length === 1 ? "" : "s"}`
                                            : undefined,
                                    ].filter(Boolean).join(" · ") || "No tube and no results recorded"}
                                </p>
                                <div className="diagnostics-row-actions">
                                    {/* A test read without its edition cannot be saved against, so it waits for the next read. */}
                                    <Button
                                        className="btn btn-blue-ghost"
                                        disabled={!row.versionId}
                                        title={row.versionId ? undefined : "Reload the catalogue to edit this test"}
                                        onClick={() => setTarget({ mode: "edit", row })}
                                    >
                                        <Pencil className="h-4 w-4" />
                                        Edit
                                    </Button>
                                </div>
                            </li>
                        ))}
                    </ul>
                )}

                {kinds.length > 0 ? (
                    <div className="diagnostics-setup__footer">
                        <Button className="btn btn-blue-ghost" onClick={() => setTarget({ mode: "add" })}>
                            <Plus className="h-4 w-4" />
                            Add a test
                        </Button>
                    </div>
                ) : null}
            </section>

            <section className="ak-card ak-card--panel diagnostics-panel">
                <h2 className="ak-section-title">Receiving orders from outside practices</h2>
                <p className="ak-body">
                    Staff record a paper or telephoned requisition under Requisitions received, in a workspace
                    that works the laboratory queue. The patient is matched or created deliberately before any
                    work begins.
                </p>
            </section>

            <TestEditor
                target={target}
                kinds={kinds}
                onClose={() => setTarget(undefined)}
                addTest={addTest}
                saveTest={saveTest}
                latestRow={latestRow}
            />
        </div>
    );
};

export default TestCatalogue;
