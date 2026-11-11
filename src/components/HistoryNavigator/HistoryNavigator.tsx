import React, { useRef } from 'react';
import { Navigator } from "../ui/navigator";
import { ChevronLeft } from 'lucide-react';
import { Spacer } from '../ui/spacer';
import { QuestionnaireResponse, Resource } from 'fhir/r4';
import { FhirHistory } from '../FhirHistory/FhirHistory';

interface HistoryNavigatorProps<T extends Resource> {
    resourceType: string;
    resourceId: string;
    renderHistoryItem?: (item: T, index: number) => React.ReactNode;
    questionnaireResponse?: QuestionnaireResponse;
    /** Said above the versions, for a record whose screen also shows things that are kept on other records. */
    note?: React.ReactNode;
    children: (showHistory: () => void) => React.ReactNode;
}

export const HistoryNavigator = <T extends Resource>({
                                                         resourceType,
                                                         resourceId,
                                                         renderHistoryItem,
                                                         questionnaireResponse,
                                                         note,
                                                         children
                                                     }: HistoryNavigatorProps<T>) => {
    const historyButtonRef = useRef<HTMLButtonElement>(null);
    const backButtonRef = useRef<HTMLButtonElement>(null);
    const spacerMargin = '24px';

    const showHistory = () => {
        if (historyButtonRef.current) {
            historyButtonRef.current.click();
        }
    };

    const backFromHistory = () => {
        if (backButtonRef.current) {
            backButtonRef.current.click();
        }
    };

    return (
        <Navigator initialPath="/" style={{ height: '100%' }}>
            <Navigator.Screen path="/" style={{ height: '100%' }}>
                <Navigator.Button path="/history" style={{ display: 'none' }} ref={historyButtonRef}>
                    Show History
                </Navigator.Button>

                {children(showHistory)}
            </Navigator.Screen>

            <Navigator.Screen path="/history" style={{ padding: 16, height: '100%', overflow: 'hidden' }}>
                <Navigator.BackButton style={{ display: 'none' }} ref={backButtonRef}>
                    Back
                </Navigator.BackButton>

                <button type="button"
                        className="btn btn-blue-ghost"
                        onClick={backFromHistory}>
                    <ChevronLeft className="w-4 h-4" />
                    Back to Details
                </button>

                {note && <p className="ak-field-help">{note}</p>}

                <FhirHistory<T> resourceType={resourceType}
                                resourceId={resourceId}
                                renderHistoryItem={renderHistoryItem}
                                questionnaireResponse={questionnaireResponse}/>

                <Spacer margin={spacerMargin}/>
            </Navigator.Screen>
        </Navigator>
    );
};

export default HistoryNavigator;
