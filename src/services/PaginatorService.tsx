import { ReactNode, useState, useCallback, useRef, createContext, useContext } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Bundle } from 'fhir/r4';
import { useFhirServiceContext } from './FhirService.tsx';
import { sectionReadFailure, type SectionReadFailure } from '../utils/sectionReadRefusal';

export interface PaginatorConfig {
    pageSize?: number;
    searchParamName?: string;
    debounceMs?: number;
    refreshOnReturn?: boolean;
    preserveSearchCase?: boolean;
    /** A list backed by several spellings can find the same record on more than one page. */
    deduplicateById?: boolean;
    /** Keep search text in memory while filters change within this viewer's scope. */
    privateSearchScope?: string;
}

export interface PaginatorState<T> {
    items: T[];
    /**
 * WHY THERE ARE NO ITEMS, WHEN THE REASON IS NOT "THERE ARE NONE".
 *
 * MEASURED as a staff member holding Human Resources and Medical Assistant: `GET /R4/Patient`
 * answered **403** twice and the Patients page said **"No items found."** - a practice with no
 * patients and a practice whose patients this person may not read are the same picture, and the
 * second is the ordinary case, because a workspace is not a permission.
 *
 * Both loads used to `console.error` and return, so the refusal reached nothing that could render
 * it. It is `null` on a successful load and on the first render, so absence still means "nothing
 * has gone wrong" rather than "we have not checked".
 */
    readFailure: SectionReadFailure | null;
    bundle: Bundle<T> | null;
    loading: boolean;
    refreshing: boolean;
    refreshFailed: boolean;
    context: string;
    searchQuery: string;
    displaySearchQuery: string;
    pages: string[];
    canGoNext: boolean;
    canGoPrev: boolean;
}

export interface PaginatorActions {
    search: (query: string) => void;
    paginate: (direction: 'prev' | 'next') => Promise<void>;
    refresh: () => Promise<void>;
    retry: () => Promise<void>;
    refreshCurrentPage: (context: string) => Promise<void>;
    reset: () => void;
    addItem: (item: any) => void;
    updateItem: (item: any) => void;
    deleteItem: (id: string) => void;
    initializeFromUrl: (
        fetchFunction: (pageSize: number, pageParam?: string, query?: string) => Promise<Bundle<any>>,
        config?: PaginatorConfig,
        context?: string
    ) => void;
}

type ItemIdsByPage = Map<string, Set<string>>;

const globalPaginatorStates = new Map<string, {
    bundle: Bundle<any> | null;
    items: any[];
    pages: string[];
    searchQuery: string;
    displaySearchQuery: string;
    itemIdsByPage: ItemIdsByPage;
}>();

// Contexts explicitly marked stale (e.g. after creating a new item on a different route). The next
// initializeFromUrl for such a context bypasses the same-context short-circuit and refetches.
const invalidatedPaginatorContexts = new Set<string>();

// Force the next Paginator init for `context` to refetch instead of restoring its cached page.
// Callable from anywhere (module scope), unlike the per-instance reset()/refresh() actions.
export function invalidatePaginatorContext(context: string): void {
    invalidatedPaginatorContexts.add(context);
    globalPaginatorStates.delete(context);
}

export const usePaginatorService = () => {
    const navigate = useNavigate();
    const location = useLocation();
    const { unpackBundle } = useFhirServiceContext();

    const [bundle, setBundle] = useState<Bundle<any> | null>(null);
    const [items, setItems] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [refreshFailed, setRefreshFailed] = useState(false);
    const [readFailure, setReadFailure] = useState<SectionReadFailure | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [displaySearchQuery, setDisplaySearchQuery] = useState('');
    const [pages, setPages] = useState<string[]>(['']);
    const searchTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const [currentConfig, setCurrentConfig] = useState<PaginatorConfig>({
        pageSize: 10,
        searchParamName: 'search',
        debounceMs: 500
    });
    const [currentFetchFunction, setCurrentFetchFunction] = useState<((pageSize: number, pageParam?: string, query?: string) => Promise<Bundle<any>>) | null>(null);
    const [currentStateKey, setCurrentStateKey] = useState<string>('');
    const lastInitializedStateKey = useRef<string>('');
    // Only the newest request may fill the list: a slow answer for "ad" never lands under "ada".
    const latestLoad = useRef(0);
    const itemIdsByPage = useRef<ItemIdsByPage>(new Map());

    const itemsForPage = useCallback((list: any[], pageStack: string[], deduplicateById?: boolean): any[] => {
        if (!deduplicateById) return list;

        const previousPages: ItemIdsByPage = new Map();
        const seen = new Set<string>();
        for (const page of pageStack.slice(0, -1)) {
            const ids = itemIdsByPage.current.get(page);
            if (!ids) continue;
            previousPages.set(page, ids);
            for (const id of ids) seen.add(id);
        }

        const currentIds = new Set<string>();
        const distinct = list.filter(item => {
            const id = item?.id;
            if (typeof id !== 'string' || !id) return true;
            if (seen.has(id) || currentIds.has(id)) return false;
            currentIds.add(id);
            return true;
        });
        previousPages.set(pageStack.at(-1) ?? '', currentIds);
        itemIdsByPage.current = previousPages;
        return distinct;
    }, []);

    const saveToGlobalState = (
        bundle: Bundle<any> | null,
        items: any[],
        pages: string[],
        searchQuery: string,
        displaySearchQuery: string,
        stateKey = currentStateKey,
    ) => {
        globalPaginatorStates.set(stateKey, {
            bundle,
            items,
            pages,
            searchQuery,
            displaySearchQuery,
            itemIdsByPage: itemIdsByPage.current,
        });
    };

    const getNextPageParam = (bundle: Bundle<any> | null): string => {
        if (!bundle?.link) return '';
        const nextLink = bundle.link.find(link => link.relation === 'next');
        if (nextLink?.url) {
            const pageMatch = nextLink.url.match(/page=([^&]*)/);
            return pageMatch ? pageMatch[1] : '';
        }
        return '';
    };

    const updateQueryParams = (query: string = '') => {
        const queryParams = new URLSearchParams();
        if (query) {
            queryParams.set(currentConfig.searchParamName!, query);
        }
        const queryString = queryParams.toString();
        const newUrl = `${location.pathname}${queryString ? `?${queryString}` : ''}`;
        navigate(newUrl, { replace: true });
    };

    const loadPage = useCallback(async (pageParam?: string, query: string = searchQuery, updatedPages?: string[], quiet = false) => {
        if (!currentFetchFunction) return null;

        const ticket = ++latestLoad.current;
        setLoading(!quiet);
        setRefreshing(quiet);
        setRefreshFailed(false);
        try {
            const fetchedBundle = await currentFetchFunction(currentConfig.pageSize!, pageParam, query);
            if (ticket !== latestLoad.current) return null;
            const pagesToSave = updatedPages ?? pages;
            const itemList = itemsForPage(unpackBundle(fetchedBundle), pagesToSave, currentConfig.deduplicateById);

            setBundle(fetchedBundle);
            setItems(itemList);
            setReadFailure(null);
            if (!quiet && !currentConfig.privateSearchScope) updateQueryParams(query);

            if (!currentConfig.privateSearchScope) saveToGlobalState(fetchedBundle, itemList, pagesToSave, query, query);

            return fetchedBundle;
        } catch (error) {
            if (ticket !== latestLoad.current) return null;
            console.error('Failed to load page:', error);
            // A BARE CATCH WAS THE DEFECT. Discarding the error left a refusal and a dropped
            // connection in the identical state, and the empty branch below then spoke for both.
            // `sectionReadFailure` is the same 401/403 test the patient's own sections use, so the
            // two cannot disagree about what a refusal is.
            const failure = sectionReadFailure(error);
            if (quiet && failure === 'error') {
                setRefreshFailed(true);
                return null;
            }
            if (failure === 'denied' && currentConfig.refreshOnReturn) {
                globalPaginatorStates.delete(currentStateKey);
                setBundle(null);
                setItems([]);
            }
            setReadFailure(failure);
            return null;
        } finally {
            if (ticket === latestLoad.current) {
                setLoading(false);
                setRefreshing(false);
            }
        }
    }, [currentFetchFunction, currentConfig, searchQuery, unpackBundle, itemsForPage, pages, currentStateKey]);

    const search = (value: string) => {
        setDisplaySearchQuery(value);

        clearTimeout(searchTimeout.current);
        searchTimeout.current = setTimeout(() => {
            const query = currentConfig.preserveSearchCase ? value.trim() : value.toLowerCase();
            if (currentConfig.refreshOnReturn && query !== searchQuery) {
                setBundle(null);
                setItems([]);
            }
            setSearchQuery(query);
            setPages(['']);
            void loadPage(undefined, query, ['']);
        }, currentConfig.debounceMs);
    };

    const paginate = useCallback(async (direction: 'prev' | 'next') => {
        if (loading) return;

        if (direction === 'prev') {
            if (pages.length <= 1) return;
            const newPages = [...pages];
            newPages.pop();
            setPages(newPages);
            const prevPage = newPages[newPages.length - 1];
            await loadPage(prevPage === '' ? undefined : prevPage, searchQuery, newPages);
        } else {
            const nextPageParam = getNextPageParam(bundle);
            if (!nextPageParam) return;

            let newPages = [...pages];
            if (!pages.includes(nextPageParam)) {
                newPages = [...pages, nextPageParam];
                setPages(newPages);
            }
            await loadPage(nextPageParam, searchQuery, newPages);
        }
    }, [loading, pages, bundle, loadPage, searchQuery]);

    const refresh = useCallback(async () => {
        const queryParams = new URLSearchParams(location.search);
        const searchParam = currentConfig.refreshOnReturn || currentConfig.privateSearchScope
            ? searchQuery : queryParams.get(currentConfig.searchParamName!) || '';
        const keepVisible = currentConfig.refreshOnReturn && bundle !== null && !loading && !readFailure
            && pages.length === 1 && searchParam === searchQuery;

        setPages(['']);
        globalPaginatorStates.delete(currentStateKey);
        await loadPage(undefined, searchParam, [''], keepVisible);
    }, [location.search, currentConfig, bundle, loading, readFailure, pages, searchQuery, loadPage, currentStateKey]);

    const retry = async () => {
        if (!currentConfig.refreshOnReturn) {
            await refresh();
            return;
        }
        if (loading || readFailure !== 'error') return;
        await loadPage(pages[pages.length - 1] || undefined, searchQuery, pages);
    };

    const refreshCurrentPage = async (context: string) => {
        if (lastInitializedStateKey.current !== context || currentStateKey !== context
            || !bundle || loading || refreshing || readFailure) return;
        await loadPage(pages[pages.length - 1] || undefined, searchQuery, pages, true);
    };

    const reset = () => {
        setBundle(null);
        setItems([]);
        setSearchQuery('');
        setDisplaySearchQuery('');
        setPages(['']);
        itemIdsByPage.current = new Map();
        globalPaginatorStates.delete(currentStateKey);
        lastInitializedStateKey.current = '';
    };

    const addItem = (item: any) => {
        setItems(prevItems => {
            const updatedItems = [item, ...prevItems];
            const currentState = globalPaginatorStates.get(currentStateKey);

            if (currentState) {
                saveToGlobalState(
                    currentState.bundle,
                    updatedItems,
                    currentState.pages,
                    currentState.searchQuery,
                    currentState.displaySearchQuery
                );
            }
            return updatedItems;
        });
    };

    const updateItem = (item: any) => {
        setItems(prevItems => {
            const updatedItems = prevItems.map(existingItem => existingItem.id === item.id ? item : existingItem);
            const currentState = globalPaginatorStates.get(currentStateKey);

            if (currentState) {
                saveToGlobalState(
                    currentState.bundle,
                    updatedItems,
                    currentState.pages,
                    currentState.searchQuery,
                    currentState.displaySearchQuery
                );
            }
            return updatedItems;
        });
    };

    const deleteItem = (id: string) => {
        setItems(prevItems => {
            const updatedItems = prevItems.filter(item => item.id !== id);
            const currentState = globalPaginatorStates.get(currentStateKey);

            if (currentState) {
                saveToGlobalState(
                    currentState.bundle,
                    updatedItems,
                    currentState.pages,
                    currentState.searchQuery,
                    currentState.displaySearchQuery
                );
            }
            return updatedItems;
        });
    };

    const initializeFromUrl = useCallback((
        fetchFunction: (pageSize: number, pageParam?: string, query?: string) => Promise<Bundle<any>>,
        config: PaginatorConfig = {},
        context?: string
    ) => {
        const finalConfig = {
            pageSize: 10,
            searchParamName: 'search',
            debounceMs: 500,
            ...config
        };
        const queryParams = new URLSearchParams(location.search);
        const privateScope = finalConfig.privateSearchScope;
        if (privateScope && queryParams.has(finalConfig.searchParamName)) {
            queryParams.delete(finalConfig.searchParamName);
            navigate({ pathname: location.pathname, search: queryParams.toString(), hash: location.hash },
                { replace: true, state: location.state });
        }

        const stateKey = context || location.pathname;
        const isDifferentContext = lastInitializedStateKey.current !== stateKey;
        const isInvalidated = invalidatedPaginatorContexts.has(stateKey);
        if (isInvalidated) {
            invalidatedPaginatorContexts.delete(stateKey);
        }

        if (!isDifferentContext && lastInitializedStateKey.current !== '' && !isInvalidated) {
            if (finalConfig.refreshOnReturn && currentFetchFunction !== fetchFunction) {
                setCurrentFetchFunction(() => fetchFunction);
            }
            return;
        }

        setCurrentConfig(finalConfig);
        setCurrentFetchFunction(() => fetchFunction);
        setCurrentStateKey(stateKey);
        clearTimeout(searchTimeout.current);
        setRefreshing(false);
        setRefreshFailed(false);

        const isReturningFromDetail = location.state?.returningFromDetail === true;
        const existingState = privateScope ? undefined : globalPaginatorStates.get(stateKey);

        if (isReturningFromDetail && existingState) {
            latestLoad.current += 1;
            setLoading(false);
            setReadFailure(null);
            setBundle(existingState.bundle);
            setItems(existingState.items);
            setPages(existingState.pages);
            itemIdsByPage.current = existingState.itemIdsByPage;
            setSearchQuery(existingState.searchQuery);
            setDisplaySearchQuery(existingState.displaySearchQuery);

            const queryParams = new URLSearchParams();
            if (existingState.searchQuery) {
                queryParams.set(finalConfig.searchParamName!, existingState.searchQuery);
            }
            const queryString = queryParams.toString();
            const expectedUrl = `${location.pathname}${queryString ? `?${queryString}` : ''}`;

            if (window.location.href !== window.location.origin + expectedUrl) {
                navigate(expectedUrl, { replace: true });
            }
        } else {
            const retainPrivateSearch = privateScope && privateScope === currentConfig.privateSearchScope
                && lastInitializedStateKey.current !== '';
            const displayed = privateScope ? (retainPrivateSearch ? displaySearchQuery : '')
                : queryParams.get(finalConfig.searchParamName) || '';
            const searchParam = privateScope
                ? (finalConfig.preserveSearchCase ? displayed.trim() : displayed.toLowerCase()) : displayed;

            if (finalConfig.refreshOnReturn) {
                setBundle(null);
                setItems([]);
                setPages(['']);
                setReadFailure(null);
            }
            if (searchParam || finalConfig.refreshOnReturn || privateScope || currentConfig.privateSearchScope) {
                setSearchQuery(searchParam);
                setDisplaySearchQuery(displayed);
            }

            globalPaginatorStates.delete(stateKey);
            itemIdsByPage.current = new Map();
            if (finalConfig.deduplicateById) setPages(['']);

            const loadInitialPage = async () => {
                const ticket = ++latestLoad.current;
                setLoading(true);
                try {
                    const fetchedBundle = await fetchFunction(finalConfig.pageSize!, undefined, searchParam);
                    if (ticket !== latestLoad.current) return;
                    const itemList = itemsForPage(unpackBundle(fetchedBundle), [''], finalConfig.deduplicateById);

                    setBundle(fetchedBundle);
                    setItems(itemList);
                    setReadFailure(null);
                    if (!privateScope) saveToGlobalState(fetchedBundle, itemList, [''], searchParam, displayed, stateKey);
                } catch (error) {
                    if (ticket !== latestLoad.current) return;
                    console.error('Failed to load initial page:', error);
                    setReadFailure(sectionReadFailure(error));
                } finally {
                    if (ticket === latestLoad.current) setLoading(false);
                }
            };

            loadInitialPage();
        }

        lastInitializedStateKey.current = stateKey;
    }, [location, navigate, unpackBundle, itemsForPage, currentFetchFunction, currentConfig.privateSearchScope, displaySearchQuery]);

    const state: PaginatorState<any> = {
        items,
        bundle,
        loading,
        refreshing,
        refreshFailed,
        context: currentStateKey,
        readFailure,
        searchQuery,
        displaySearchQuery,
        pages,
        canGoNext: !!getNextPageParam(bundle),
        canGoPrev: pages.length > 1
    };

    const actions: PaginatorActions = {
        search,
        paginate,
        refresh,
        retry,
        refreshCurrentPage,
        reset,
        addItem,
        updateItem,
        deleteItem,
        initializeFromUrl
    };

    return {
        state,
        actions
    };
};

const PaginatorServiceContext = createContext<ReturnType<typeof usePaginatorService> | undefined>(undefined);

export const PaginatorServiceProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
    const paginatorService = usePaginatorService();

    return (
        <PaginatorServiceContext.Provider value={paginatorService}>
            {children}
        </PaginatorServiceContext.Provider>
    );
};

export const usePaginatorServiceContext = () => {
    const context = useContext(PaginatorServiceContext);

    if (context === undefined) {
        throw new Error('usePaginatorServiceContext must be used within a PaginatorServiceProvider');
    }

    return context;
};
