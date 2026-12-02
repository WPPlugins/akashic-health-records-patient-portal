import React, { useEffect } from 'react';
import { SearchControl } from "../ui/search-control";
import { DismissibleAlert } from '../ui/dismissible-alert';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Bundle } from 'fhir/r4';
import { PaginatorConfig, usePaginatorServiceContext } from '../../services';
import { AppSpinner } from '../index.ts';
import { Button } from '../ui/button';
import { useRereadOnReturn } from '../../hooks/useRereadOnReturn';
import { SEARCH_INCOMPLETE_RELATION } from '../../utils/searchTruncation';
import './Paginator.css';

interface PaginatorProps<T> {
    fetchFunction: (pageSize: number, pageParam?: string, query?: string) => Promise<Bundle<T>>;
    children: (items: T[], loading: boolean) => React.ReactNode;
    config?: PaginatorConfig;
    searchPlaceholder?: string;
    emptyMessage?: string;
    /** What an empty result says while a search is typed, so a miss never reads as an empty list. */
    noMatchMessage?: string;
    emptySearchPageMessage?: string;
    /** What an empty page says when more pages can be reached, even with no search term. */
    emptyPageMessage?: string;
    loadingMessage?: string;
    showPageNumber?: boolean;
    /**
 * WHAT A REFUSED LIST SAYS, NAMING WHAT WAS REFUSED.
 *
 * The rule is that a refusal renders as a denial naming what is denied, so "this list" is not a
 * denial and the subject has to come from the caller who knows it. The default below still refuses
 * honestly - it just cannot be specific, which is why every caller that can be should pass this.
 */
    deniedMessage?: React.ReactNode;
    className?: string;
    context?: string;
}

export const Paginator = <T,>({
                                  fetchFunction,
                                  children,
                                  config = {},
                                  searchPlaceholder = "Search...",
                                  emptyMessage = "No items found.",
                                  deniedMessage,
                                  noMatchMessage,
                                  emptySearchPageMessage,
                                  emptyPageMessage,
                                  loadingMessage,
                                  showPageNumber = false,
                                  className,
                                  context
                              }: PaginatorProps<T>) => {
    const { state, actions } = usePaginatorServiceContext();
    const stateKey = context ?? state.context;
    const current = !config.refreshOnReturn || state.context === stateKey;
    const loading = state.loading || !current;
    const { items, bundle, pages, searchQuery, displaySearchQuery, canGoNext, canGoPrev, readFailure, refreshing, refreshFailed } = state;
    const { search, paginate, initializeFromUrl, retry, refreshCurrentPage } = actions;
    const reread = () => { void refreshCurrentPage(stateKey); };
    const incompleteSearch = bundle?.link?.some(link => link.relation === SEARCH_INCOMPLETE_RELATION);
    const continuingMessage = emptyPageMessage ?? (searchQuery.trim() ? emptySearchPageMessage : undefined);
    const emptyPageCanNavigate = Boolean(!readFailure && continuingMessage && (canGoNext || canGoPrev));
    const showNavigation = (items.length > 0 || emptyPageCanNavigate) && (canGoPrev || canGoNext);
    const showCurrentPage = showPageNumber && bundle !== null && !readFailure;
    const lastPageMessage = searchQuery.trim() ? "No more matches." : "No more results.";
    const emptyResultMessage = emptyPageCanNavigate
        ? canGoNext ? continuingMessage : lastPageMessage
        : noMatchMessage && displaySearchQuery.trim() ? noMatchMessage : emptyMessage;
    useRereadOnReturn(reread, Boolean(config.refreshOnReturn && current));

    useEffect(() => {
        initializeFromUrl(fetchFunction, config, context);
    }, [initializeFromUrl, fetchFunction, config, context]);

    return (
        <div className={className}>
            <SearchControl className="ahr-paginator__search"
                           value={config.privateSearchScope && !current ? '' : displaySearchQuery}
                           onChange={search}
                           autoComplete={config.privateSearchScope ? 'off' : undefined}
                           placeholder={searchPlaceholder}/>

            {!loading && refreshing && <p className="ak-status-line" role="status">Refreshing list…</p>}
            {!loading && !readFailure && (refreshFailed || incompleteSearch) && (
                <div className="space-y-2">
                    <DismissibleAlert status="warning">
                        {incompleteSearch
                            ? 'Some matches could not be checked. Showing the results we found.'
                            : 'Could not refresh this list. Showing the last results.'}
                    </DismissibleAlert>
                    <Button type="button" variant="outline" disabled={refreshing} onClick={reread}>
                        {incompleteSearch ? 'Retry search' : 'Retry refresh'}
                    </Button>
                </div>
            )}

            {/* THREE REASONS A LIST IS EMPTY, AND ONLY ONE OF THEM IS "THERE IS NOTHING".
                Asked in order of how specific the answer is: a refusal is about this reader, a
                fault is about this moment, and an empty list is about the practice. The empty
                sentence used to speak for all three, so a permission boundary read as a practice
                with no patients - and the reader's honest conclusion was that the import failed. */}
            {!loading && items.length === 0 && readFailure === 'denied' && (
                <DismissibleAlert status="warning">
                    {deniedMessage
                        ?? 'Your role does not include reading this list, so it cannot be shown. '
                           + 'That is a refusal rather than a loading problem, so trying again will '
                           + 'not change it. Ask an administrator if you need it.'}
                </DismissibleAlert>
            )}

            {/* THE RETRY BELONGS ONLY HERE. Offering one under a refusal hands somebody a button
                whose every press reproduces the refusal that put it on screen. */}
            {!loading && items.length === 0 && readFailure === 'error' && (
                <div className="space-y-2">
                    <DismissibleAlert status="error">
                        Could not load this list. Try again.
                    </DismissibleAlert>
                    <Button type="button" variant="outline" onClick={() => { void retry(); }}>
                        Try again
                    </Button>
                </div>
            )}

            {/* ROWS IN HAND AND A FAILURE, WHICH THE THREE BRANCHES ABOVE CANNOT EXPRESS.
                Each of them is gated on an EMPTY list, so a read that got five pages and was
                refused the sixth fell through to the denial and asserted the reader had no access
                to a list they were looking at. Measured on the staff Patients page: five pages 200,
                page six 403, and a clinician told they could not read patients whose records they
                had just opened.
                ⭐ The rows stay. What could not be read is said BESIDE them rather than instead of
                them, and the sentence does not claim the whole list is refused - that claim is the
                false one here, and it is why `deniedMessage` is deliberately not reused. */}
            {!loading && items.length > 0 && readFailure && (
                <DismissibleAlert status="warning">
                    {readFailure === 'denied'
                        ? 'This list is incomplete because access to some items was denied. Retrying will not show them.'
                        : 'Some of this list could not be loaded, so what is shown is not all of it.'}
                </DismissibleAlert>
            )}
            {!loading && items.length === 0 && !readFailure && (
                <p className="ahr-paginator__empty" role="status">
                    {emptyResultMessage}
                </p>
            )}

            {loading ? (
                <AppSpinner message={loadingMessage}/>
            ) : (
                <>
                    {children(items, loading)}

                    {(showNavigation || showCurrentPage) && (
                        <div className={showCurrentPage ? "ahr-paginator__nav ahr-paginator__nav--numbered" : "ahr-paginator__nav"}>
                            {showNavigation && <button type="button"
                                    className="btn btn-blue-ghost-sm"
                                    title="Previous"
                                    aria-label="Previous"
                                    onClick={() => paginate('prev')}
                                    disabled={!canGoPrev || loading}>
                                <ChevronLeft />
                            </button>}
                            {showCurrentPage && <span className="ahr-paginator__page-number" aria-current="page">Page {pages.length}</span>}
                            {showNavigation && <button type="button"
                                    className="btn btn-blue-ghost-sm"
                                    title="Next"
                                    aria-label="Next"
                                    onClick={() => paginate('next')}
                                    disabled={!canGoNext || loading}>
                                <ChevronRight />
                            </button>}
                        </div>
                    )}
                </>
            )}
        </div>
    );
};

export default Paginator;
