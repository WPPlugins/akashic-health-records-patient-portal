import type { Invoice } from 'fhir/r4';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../../../components/ui/dialog';
import { OverlayFooter, OverlayFooterHost } from '../../../components/ui/overlay-actions';
import { TellTheFrontDesk } from '../../../components/TellTheFrontDesk/TellTheFrontDesk';
import { useFhirServiceContext } from '../../../services';
import InvoiceDetail from './InvoiceDetail';
import { invoiceNumberOf } from './invoiceDisplay';

type Props = {
    invoice: Invoice | null;
    patientLabel: string;
    canManage: boolean;
    onClose: () => void;
    onChanged: (invoice: Invoice) => void;
};

export const InvoiceDetailDialog = ({ invoice, patientLabel, canManage, onClose, onChanged }: Props) => {
    const { extractReferenceId } = useFhirServiceContext();
    return (
        <Dialog open={invoice !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent className="ak-dialog max-w-none gap-0 p-0">
                <OverlayFooterHost>
                    <DialogHeader className="ak-overlay__header invoice-detail-head flex-col items-stretch gap-2 shrink-0 text-left sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                        <DialogTitle className="ak-overlay__title text-wrap sm:truncate">
                            Invoice {invoice ? (invoiceNumberOf(invoice) ?? invoice.id) : ''}
                        </DialogTitle>
                        <DialogDescription>{invoice ? patientLabel : ''}</DialogDescription>
                    </DialogHeader>
                    <div className="ak-overlay__body min-h-0 flex-1 overflow-y-auto space-y-4">
                        {invoice && <TellTheFrontDesk patientId={extractReferenceId(invoice.subject) as string | undefined} />}
                        {invoice && <InvoiceDetail invoice={invoice} canManage={canManage} onChanged={onChanged} />}
                    </div>
                    <OverlayFooter className="flex-wrap" />
                </OverlayFooterHost>
            </DialogContent>
        </Dialog>
    );
};
