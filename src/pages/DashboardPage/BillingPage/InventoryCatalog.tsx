// src/pages/DashboardPage/BillingPage/InventoryCatalog.tsx
// Invoicing charge-catalog epic, Phase C / Task 2 (Feature B1a rework): the Catalog tab's third sub-tab -
// priced goods (e.g. "Bandages (box of 50)", "Crutches") modeled as Inventory ChargeItemDefinitions
// (src/config/chargeItemDefinition.ts, Phase C / Task 1). Mirrors FeesCatalog.tsx byte-for-byte apart from
// the extra `taxable` column: `billing:manage` staff (canManage('billing')) get full CRUD (add/edit/
// delete); everyone else who can already see Billing (billing:view - gated one level up by
// BillingPage/BillingCatalog, so this component never needs to check `canView` itself) gets a read-only
// list.
//
// Feature B1a: the list is now server-side searchable + paginated via the shared `<Paginator>`, scoped to
// the 'inventory' category. The list items live in the Paginator's own state, so CRUD refresh goes through
// the Paginator's `actions` (addItem/updateItem/deleteItem) from usePaginatorServiceContext() - not local
// `items` state.
//
// NOTE (backfill dependency, do not "fix"): the per-category query only returns items carrying the Plan-1
// category identifier, which existing items gain via a re-save backfill at deploy time. On an
// un-backfilled datastore the list can look empty - that's expected, not a bug.
//
// Like a Fee, an Inventory item IS its own resource - create/update/delete go straight through
// ChargeItemDefinitionService, and buildInventoryChargeItemDefinition is the only place a draft
// becomes the wire resource (money.ts's toFhirMoney is the sole cents -> decimal conversion point,
// reached only through that builder). The one addition over a Fee is the `taxable` flag, shown as a
// badge in the list and a checkbox (default CHECKED - inventory is taxable by default, per
// readInventory's own default) in the add/edit form.
import { useCallback, useState } from 'react';
import type { ChargeItemDefinition } from 'fhir/r4';
import { Pencil, Trash2, Upload } from 'lucide-react';
import { Input } from '../../../components/ui/input';
import { Checkbox } from '../../../components/ui/checkbox';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '../../../components/ui/dialog';
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogCancel,
} from '../../../components/ui/alert-dialog';
import { Paginator } from '../../../components';
import {
    useChargeItemDefinitionServiceContext,
    useStaffPermissionServiceContext,
    usePaginatorServiceContext,
    invalidatePaginatorContext,
} from '../../../services';
import {
    buildInventoryChargeItemDefinition,
    isInventoryCid,
    readInventory,
    type InventoryDraft,
} from '../../../config/chargeItemDefinition';
import { formatMoney, parseDollarsToCents } from '../../../utils/money';
import InventoryImportDialog from './InventoryImportDialog';

type ModalState = { mode: 'add' } | { mode: 'edit'; cid: ChargeItemDefinition } | undefined;

const InventoryCatalog = () => {
    const { canManage } = useStaffPermissionServiceContext();
    const {
        fetchChargeItemDefinitions,
        createChargeItemDefinition,
        updateChargeItemDefinition,
        deleteChargeItemDefinition,
    } = useChargeItemDefinitionServiceContext();
    const { actions } = usePaginatorServiceContext();

    const canManageBilling = canManage('billing');

    const [modal, setModal] = useState<ModalState>();
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState<string | undefined>();

    const [importOpen, setImportOpen] = useState(false);

    const [deletingCid, setDeletingCid] = useState<ChargeItemDefinition | undefined>();
    const [deleting, setDeleting] = useState(false);
    const [deleteError, setDeleteError] = useState<string | undefined>();

    // Memoized because the Paginator holds this in its init effect's deps - an inline function would
    // re-trigger the fetch every render (refetch loop). Scopes the server search to the 'inventory'
    // category.
    const fetchInventory = useCallback(
        (pageSize: number, pageParam?: string, query?: string) =>
            fetchChargeItemDefinitions(pageSize, pageParam, query, 'inventory'),
        [fetchChargeItemDefinitions],
    );

    const openAdd = () => {
        setFormError(undefined);
        setModal({ mode: 'add' });
    };

    const openEdit = (cid: ChargeItemDefinition) => {
        setFormError(undefined);
        setModal({ mode: 'edit', cid });
    };

    const closeModal = () => {
        if (saving) return;
        setModal(undefined);
        setFormError(undefined);
    };

    // Validates (reject blank title / negative or non-numeric price - same rule FeesCatalog applies) and
    // dispatches to create or update depending on which item (if any) is being edited. On success, the
    // saved resource is pushed into the Paginator's own item list via actions.addItem (create) /
    // actions.updateItem (edit) - the list now lives in the Paginator, not local state, so there's no
    // full refetch.
    //
    // The id is preserved on edit by threading `modal.cid.id` into buildInventoryChargeItemDefinition
    // (never omitted) - a lost id here would drop the PUT's `/ChargeItemDefinition/{id}` target and
    // instead fork the catalog into a duplicate item (the FeesCatalog id-preservation lesson).
    const handleSave = async (title: string, priceText: string, taxable: boolean, sku: string) => {
        const trimmedTitle = title.trim();
        if (!trimmedTitle) {
            setFormError('Enter a name for this item.');
            return;
        }

        const priceCents = parseDollarsToCents(priceText);
        if (priceCents === undefined || priceCents < 0) {
            setFormError('Enter a valid, non-negative amount.');
            return;
        }

        const trimmedSku = sku.trim() || undefined;

        setSaving(true);
        setFormError(undefined);
        try {
            // Checked inline (rather than hoisted to an `isEdit` boolean) so TS's discriminated-union
            // narrowing on `modal.cid` applies directly at each usage.
            const saved =
                modal?.mode === 'edit'
                    ? await updateChargeItemDefinition(
                          buildInventoryChargeItemDefinition({
                              id: modal.cid.id,
                              url: modal.cid.url,
                              title: trimmedTitle,
                              priceCents,
                              taxable,
                              sku: trimmedSku,
                          }),
                      )
                    : await createChargeItemDefinition(
                          buildInventoryChargeItemDefinition({ title: trimmedTitle, priceCents, taxable, sku: trimmedSku }),
                      );

            // `modal` doesn't change across the await (no setModal until here), so this mode check is the
            // same branch taken above - updateItem replaces the row by id, addItem prepends the new one.
            if (modal?.mode === 'edit') {
                actions.updateItem(saved);
            } else {
                actions.addItem(saved);
            }
            setModal(undefined);
        } catch (err) {
            console.error('Failed to save inventory item:', err);
            setFormError('Failed to save this item. Please try again.');
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async () => {
        if (!deletingCid) return;
        setDeleting(true);
        setDeleteError(undefined);
        try {
            await deleteChargeItemDefinition(deletingCid);
            if (deletingCid.id) {
                actions.deleteItem(deletingCid.id);
            }
            setDeletingCid(undefined);
        } catch (err) {
            console.error('Failed to delete inventory item:', err);
            setDeleteError('Failed to delete this item. Please try again.');
        } finally {
            setDeleting(false);
        }
    };

    // Condensed rows. The server already scopes the query to the 'inventory' category, so `isInventoryCid`
    // here is a cheap defensive filter (kept - it also keeps the import in use). Returns null when empty so
    // only the Paginator's own "No inventory yet." notice shows, rather than an empty column header.
    const renderRows = (cids: ChargeItemDefinition[]) => {
        const rows = cids.filter(isInventoryCid);
        if (rows.length === 0) {
            return null;
        }
        return (
            <div className="ak-card ak-card--panel ak-table-wrap">
                <table className="ak-table">
                <thead>
                    <tr>
                        <th>Name</th>
                        <th>SKU</th>
                        <th className="ak-table__num">Price</th>
                        <th>Taxable</th>
                        <th><span className="sr-only">Actions</span></th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map((cid) => {
                        if (!cid.id) {
                            return null;
                        }

                        const draft = readInventory(cid);
                        return (
                            <tr key={cid.id}>
                                <td>{draft.title || '—'}</td>
                                <td>{draft.sku ?? '—'}</td>
                                <td className="ak-table__num">{formatMoney(draft.priceCents)}</td>
                                <td>
                                    <span className={draft.taxable ? 'ak-pill ak-pill--info' : 'ak-pill'}>
                                        {draft.taxable ? 'Taxable' : 'Non-taxable'}
                                    </span>
                                </td>
                                <td>
                                {canManageBilling && (
                                    <div className="flex items-center justify-end gap-1">
                                        <button
                                            type="button"
                                            className="inline-flex h-7 w-7 items-center justify-center rounded hover:bg-accent"
                                            aria-label="Edit item"
                                            onClick={() => openEdit(cid)}
                                        >
                                            <Pencil className="h-4 w-4" />
                                        </button>
                                        <button
                                            type="button"
                                            className="btn-icon-delete"
                                            aria-label="Delete item"
                                            onClick={() => {
                                                setDeleteError(undefined);
                                                setDeletingCid(cid);
                                            }}
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </button>
                                    </div>
                                )}
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
                </table>
            </div>
        );
    };

    return (
        <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
                <div>
                    <h3 className="ak-section-title">Inventory</h3>
                    <p className="ak-field-help">
                        Priced goods (e.g. bandages or crutches) that can be added to an invoice.
                    </p>
                </div>
                {canManageBilling && (
                    <div className="flex shrink-0 items-center gap-2">
                        <button
                            type="button"
                            className="btn btn-blue-ghost"
                            onClick={() => setImportOpen(true)}
                        >
                            <Upload className="h-4 w-4" />
                            Import
                        </button>
                        <button type="button" className="btn btn-blue" onClick={openAdd}>
                            Add item
                        </button>
                    </div>
                )}
            </div>

            <Paginator
                fetchFunction={fetchInventory}
                config={{ pageSize: 25 }}
                context="catalog-inventory"
                searchPlaceholder="Search inventory…"
                emptyMessage="No inventory yet."
            >
                {(items) => renderRows(items as ChargeItemDefinition[])}
            </Paginator>

            {modal && (
                <InventoryFormDialog
                    mode={modal.mode}
                    initial={modal.mode === 'edit' ? readInventory(modal.cid) : undefined}
                    saving={saving}
                    error={formError}
                    onOpenChange={(open) => {
                        if (!open) closeModal();
                    }}
                    onSave={(title, priceText, taxable, sku) => void handleSave(title, priceText, taxable, sku)}
                />
            )}

            {importOpen && (
                <InventoryImportDialog
                    onClose={(didImport) => {
                        setImportOpen(false);
                        // A bulk import can span pages, so a full refetch is cleaner than piecemeal
                        // actions.addItem: invalidate the cached inventory context (so any future mount
                        // refetches) AND refresh the currently-mounted list so the new items show now.
                        if (didImport) {
                            invalidatePaginatorContext('catalog-inventory');
                            void actions.refresh();
                        }
                    }}
                />
            )}

            <AlertDialog
                open={Boolean(deletingCid)}
                onOpenChange={(open) => {
                    if (!open && !deleting) {
                        setDeletingCid(undefined);
                        setDeleteError(undefined);
                    }
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            Delete “{deletingCid ? readInventory(deletingCid).title || 'this item' : ''}”?
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            This removes the item from the catalog. It can no longer be added to new invoices, but
                            existing invoice lines are unaffected. This can&apos;t be undone.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    {deleteError && <div className="ak-notice ak-notice--error">{deleteError}</div>}
                    <AlertDialogFooter>
                        <AlertDialogCancel className="btn btn-amber" disabled={deleting}>Keep the item</AlertDialogCancel>
                        <button
                            type="button"
                            className="btn btn-red"
                            disabled={deleting}
                            onClick={() => void handleDelete()}
                        >
                            {deleting ? 'Deleting…' : 'Delete'}
                        </button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
};

// The Add/Edit inventory item form: a name + `$`-prefixed price + a Taxable checkbox. Deliberately
// not reusing FeeSchedule's inline-row editing (an Inventory item has no backing resource to edit in
// place until it's created) - mirrors FeesCatalog's FeeFormDialog convention (one form for both
// create and edit) but built on ui/dialog (Radix) instead of the WP <Modal>, per the zero-WordPress-
// coupling rule for new code. Mounted/unmounted by the parent's `modal` state (rather than toggled via
// an `open` prop), so its local field state always starts fresh - no stale title/price/taxable to
// reset via an effect. The dialog's own X close button is the only "cancel" affordance (no Cancel
// button next to Save), per the no-cancel-buttons-in-modals convention.
//
// `taxable` defaults to `true` when adding (no `initial`) - inventory is taxable by default, matching
// readInventory's own fallback so a freshly-created item with the checkbox left alone round-trips to
// the same state it displays.
const InventoryFormDialog = ({
    mode,
    initial,
    saving,
    error,
    onOpenChange,
    onSave,
}: {
    mode: 'add' | 'edit';
    initial?: InventoryDraft;
    saving: boolean;
    error?: string;
    onOpenChange: (open: boolean) => void;
    onSave: (title: string, priceText: string, taxable: boolean, sku: string) => void;
}) => {
    const [title, setTitle] = useState(initial?.title ?? '');
    const [sku, setSku] = useState(initial?.sku ?? '');
    const [priceText, setPriceText] = useState(initial ? (initial.priceCents / 100).toFixed(2) : '');
    const [taxable, setTaxable] = useState(initial?.taxable ?? true);

    return (
        <Dialog open onOpenChange={onOpenChange}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{mode === 'edit' ? 'Edit inventory item' : 'Add inventory item'}</DialogTitle>
                </DialogHeader>

                <div className="space-y-1">
                    <label htmlFor="inventory-title" className="ak-label">
                        Name
                    </label>
                    <Input
                        id="inventory-title"
                        value={title}
                        placeholder="e.g. Bandages (box of 50)"
                        disabled={saving}
                        onChange={(event) => setTitle(event.target.value)}
                    />
                </div>

                <div className="space-y-1">
                    <label htmlFor="inventory-sku" className="ak-label">
                        SKU (optional)
                    </label>
                    <Input
                        id="inventory-sku"
                        value={sku}
                        placeholder="e.g. BND-050"
                        disabled={saving}
                        onChange={(event) => setSku(event.target.value)}
                    />
                </div>

                <div className="space-y-1">
                    <label htmlFor="inventory-price" className="ak-label">
                        Price
                    </label>
                    <div className="relative">
                        <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                            $
                        </span>
                        <Input
                            id="inventory-price"
                            className="pl-5"
                            value={priceText}
                            inputMode="decimal"
                            placeholder="0.00"
                            disabled={saving}
                            onChange={(event) => setPriceText(event.target.value)}
                        />
                    </div>
                </div>

                <div className="flex items-center gap-2">
                    <Checkbox
                        id="inventory-taxable"
                        checked={taxable}
                        onCheckedChange={(checked) => setTaxable(checked === true)}
                        disabled={saving}
                    />
                    <label htmlFor="inventory-taxable" className="ak-label">
                        Taxable
                    </label>
                </div>

                {error && <div className="ak-notice ak-notice--error">{error}</div>}

                <DialogFooter>
                    <button
                        type="button"
                        className="btn btn-green"
                        disabled={saving}
                        onClick={() => onSave(title, priceText, taxable, sku)}
                    >
                        {saving ? 'Saving…' : 'Save'}
                    </button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};

export default InventoryCatalog;
