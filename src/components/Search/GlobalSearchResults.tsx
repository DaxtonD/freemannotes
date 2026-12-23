import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
	faArrowUpRightFromSquare,
	faChevronDown,
	faCloudArrowDown,
	faFileLines,
	faFilter,
	faImage,
} from '@fortawesome/free-solid-svg-icons';
import { realImageName } from '../../core/attachmentCardText';
import { useI18n } from '../../core/i18n';
import { isArchivedHere } from '../../core/noteArchive';
import type { NoteSearchDocumentMatch, NoteSearchImageMatch, NoteSearchMatchKind, NoteSearchResult } from '../../core/noteMediaApi';
import { formatRelativeReminderDate } from '../../core/relativeDate';
import type { ThemeId } from '../../core/theme';
import { SearchFacetRow } from './SearchFacetRow';
import { SearchHighlight } from './SearchHighlight';
import { SearchMatchThumb } from './SearchMatchThumb';
import { SearchResultThumb } from './SearchResultThumb';
import type { GlobalSearch } from './useGlobalSearch';

/**
 * The global search results panel: the query, the count, the filter chips, and the
 * results grouped by workspace.
 *
 * Markup only. Every value comes from `useGlobalSearch`, which App calls, and the
 * three "open this" actions that reach outside search (a note, a document, a note's
 * images) are App's and come in as callbacks. A link hit needs nothing of App's, so
 * it is handled here.
 *
 * App renders it in one of two places: under the header bar on desktop, inside the
 * full-screen search on a phone. `variantClassName` says which.
 */

type GlobalSearchResultsProps = {
	variantClassName: string;
	search: GlobalSearch;
	themeId: ThemeId;
	/** Opens the note, with what was searched for so the note can mark it. */
	onSelectResult: (result: NoteSearchResult, query: string) => void;
	onOpenDocumentMatch: (match: NoteSearchDocumentMatch, query: string) => void;
	/** Opens that picture itself, with what matched in it. App closes the search on the way. */
	onOpenImageMatch: (result: NoteSearchResult, match: NoteSearchImageMatch, query: string) => void;
	/**
	 * Opens a matched link in a new tab. Through App, like every other result, because opening
	 * anything from search has to close the phone's search bar too: clearing only the text left an
	 * empty, open search bar behind whatever was opened, which came back when it was closed.
	 */
	onOpenLinkMatch: (url: string) => void;
};

// Which match kind a result's badge names. Most specific first: a result that matched both a
// document's text and the note body is more usefully described as a document hit, because
// that's the part you didn't already see.
const pickPrimarySearchMatchKind = (kinds: readonly NoteSearchMatchKind[]): NoteSearchMatchKind => {
	const priority: NoteSearchMatchKind[] = ['document', 'ocr', 'imageName', 'link', 'collaborator', 'collection', 'label', 'note'];
	return priority.find((kind) => kinds.includes(kind)) ?? 'note';
};

export function GlobalSearchResults(props: GlobalSearchResultsProps) {
	const { t } = useI18n();
	const { variantClassName, search, themeId } = props;
	const {
		deferredSearchQuery,
		searchResultsBusy,
		searchResultsError,
		searchResultsDegraded,
		filteredSearchResults,
		groupedSearchResults,
		searchFacets,
		searchFacetAxesWithRows,
		searchFacetSelection,
		setSearchFacetSelection,
		searchFacetsPanelId,
		setSearchFacetsOpen,
		showSearchFacetBar,
		canExpandSearchFacets,
		searchFacetsExpanded,
		formatSearchMatchLabel,
		formatSearchGroupLabel,
	} = search;

	return (
		<section className={`global-search-results ${variantClassName}`} aria-live="polite">
			{/* The query, the count and the filter toggle stay put while the results scroll under
			    them — they are the things you re-read as you go. The panel's own top padding moved
			    in here, because a scroll container's padding is a strip its sticky child cannot
			    cover and results would scroll through it in full view. */}
			<div className="global-search-results-sticky">
				<div className="global-search-results-header">
					<div>
						<p className="global-search-results-eyebrow">{t('search.title')}</p>
						<h2 className="global-search-results-title">{deferredSearchQuery}</h2>
					</div>
					{/* "Notes", not "results". Every number here counts notes — one note can match
					    through two of its documents, so counting the document rows on screen gives a
					    bigger number than the header and it looked like the count was wrong. Saying
					    what is being counted makes it checkable: this is the number of cards below. */}
					<div className="global-search-results-meta">
						{searchResultsBusy ? t('common.loading') : `${filteredSearchResults.length} ${filteredSearchResults.length === 1 ? t('search.noteSingular') : t('search.notePlural')}`}
						{/* The network side didn't answer, so this list is only what this device
						    holds. Saying so beats both lying by omission and throwing the local
						    results away, which is what used to happen. */}
						{!searchResultsBusy && searchResultsDegraded ? (
							<span className="global-search-results-degraded" title={t('search.offlineResultsHint')}>
								<FontAwesomeIcon icon={faCloudArrowDown} />
								{t('search.offlineResults')}
							</span>
						) : null}
					</div>
				</div>
				{showSearchFacetBar ? (
					<div className="global-search-facets-bar">
						<button
							type="button"
							className={`global-search-facets-toggle${searchFacetsExpanded ? ' global-search-facets-toggle--open' : ''}`}
							aria-expanded={searchFacetsExpanded}
							aria-controls={searchFacetsPanelId}
							// Present but inert when this result set has nothing worth filtering by.
							disabled={!canExpandSearchFacets}
							onClick={() => setSearchFacetsOpen((open) => !open)}
						>
							<FontAwesomeIcon icon={faFilter} className="global-search-facets-toggle-icon" />
							<span>{t('search.filtersToggle')}</span>
							{searchFacetSelection.length > 0 ? (
								<span className="global-search-facets-toggle-count">{searchFacetSelection.length}</span>
							) : null}
							<FontAwesomeIcon icon={faChevronDown} className="global-search-facets-toggle-chevron" />
						</button>
						{/* Reachable without expanding: having to open the panel to undo a filter you can
						    already see the count of is a step for nothing. */}
						{searchFacetSelection.length > 0 ? (
							<button type="button" className="global-search-facet global-search-facet--clear" onClick={() => setSearchFacetSelection([])}>
								{t('search.clearFilters')}
							</button>
						) : null}
					</div>
				) : null}
				{searchFacetsExpanded ? (
					// One chip is never a filter — it would match everything and do nothing, so the row
					// only earns its space from two up. Grouped into labelled rows per axis: a divider
					// between groups was doing the grouping job before, and it scrolled away with the
					// content, taking the only explanation of the OR/AND rule with it.
					<div id={searchFacetsPanelId} className="global-search-facets" role="group" aria-label={t('search.filterLabel')}>
						{searchFacetAxesWithRows.map((axis) => {
							const axisFacets = searchFacets.filter((facet) => facet.axis === axis);
							return (
								<SearchFacetRow key={axis} label={t(`search.axis.${axis}`)}>
									{axisFacets.map((facet) => (
										<button
											key={facet.key}
											type="button"
											className={`global-search-facet${facet.selected ? ' global-search-facet--on' : ''}${facet.count === 0 && !facet.selected ? ' global-search-facet--empty' : ''}`}
											aria-pressed={facet.selected}
											// Zero-count chips stay in place, dimmed, rather than disappearing — a
											// row that reflows as you tap moves the next chip under your finger. A
											// SELECTED chip is never disabled even at zero, or you could select a
											// combination with no results and then be unable to undo it.
											disabled={facet.count === 0 && !facet.selected}
											onClick={() => setSearchFacetSelection((current) => (
												current.includes(facet.key) ? current.filter((key) => key !== facet.key) : [...current, facet.key]
											))}
										>
											{facet.label}
											<span className="global-search-facet-count">{facet.count}</span>
										</button>
									))}
								</SearchFacetRow>
							);
						})}
					</div>
				) : null}
			</div>
			{searchResultsError ? <p className="global-search-results-error">{searchResultsError}</p> : null}
			{!searchResultsBusy && !searchResultsError && groupedSearchResults.length === 0 ? (
				// "Nothing matched" and "your filters hid everything" are different problems with
				// different fixes, and telling someone their search found nothing when it found
				// eleven things they've filtered out is just a lie.
				<p className="global-search-results-empty">
					{searchFacetSelection.length > 0 ? t('search.noResultsForFilters') : t('search.noResults')}
				</p>
			) : null}
			<div className="global-search-results-groups">
				{groupedSearchResults.map((group) => (
					<section key={group.label} className="global-search-results-group">
						<header className="global-search-results-group-header">{formatSearchGroupLabel(group.items[0].group)}</header>
						<div className="global-search-results-list">
							{group.items.map((result) => {
								const documentMatches = result.documentMatches ?? [];
								const imageMatches = result.imageMatches ?? [];
								const linkMatches = result.linkMatches ?? [];
								const hasOpenableMatches = documentMatches.length > 0 || imageMatches.length > 0 || linkMatches.length > 0;
								return (
								<div key={`${result.docId}:${result.openNoteId || result.noteId}`} className="global-search-result-card-wrap">
								<button
									type="button"
									className="global-search-result-card"
									onClick={() => props.onSelectResult(result, deferredSearchQuery)}
								>
									<SearchResultThumb
										thumbnailUrl={result.thumbnailUrl}
										title={result.title}
										matchKinds={result.matchKinds}
										noteId={result.openNoteId || result.noteId}
										themeId={themeId}
									/>
									{/* Spans rather than div/p because this all lives inside a <button>, whose content
									    model is phrasing content — the previous markup nested block elements in it. */}
									<span className="global-search-result-copy">
										<span className="global-search-result-title">{result.title}</span>
										{/* A note that matched only through an attachment, and has no text of its
										    own, sends an empty snippet on purpose — the indented attachment row
										    below carries the matched text. Rendering the span regardless left a
										    gap under the title where a line used to be. */}
										{result.snippet ? (
											<span className="global-search-result-snippet">
												<SearchHighlight text={result.snippet} query={deferredSearchQuery} />
											</span>
										) : null}
										{result.collaboratorMatches.length > 0 || result.collectionMatches.length > 0 || result.labelMatches.length > 0 ? (
											<span className="global-search-result-contexts">
												{result.collaboratorMatches.map((label) => <span key={`${result.docId}:${label}`} className="global-search-result-context">{t('search.collaboratorPrefix')} {label}</span>)}
												{result.collectionMatches.map((label) => <span key={`${result.docId}:collection:${label}`} className="global-search-result-context">{t('search.collectionPrefix')} {label}</span>)}
												{result.labelMatches.map((label) => <span key={`${result.docId}:label:${label}`} className="global-search-result-context">{t('search.labelPrefix')} {label}</span>)}
											</span>
										) : null}
									</span>
									{/* The right rail exists so these land at the same x on every row. They used to be
									    inline siblings of the title, which put them wherever the title happened to end —
									    with one to three of them per result, no two rows lined up. Only the most
									    specific match kind is shown now: the rest are already visible as the child rows
									    below and the context chips above, so the extra badges were just noise. */}
									<span className="global-search-result-rail">
										<span className="global-search-result-badge">{formatSearchMatchLabel(pickPrimarySearchMatchKind(result.matchKinds))}</span>
										{isArchivedHere(result.openNoteId ?? result.docId, result.archived) ? <span className="global-search-result-badge global-search-result-badge--quiet">{t('search.archivedBadge')}</span> : null}
										<span className="global-search-result-age">{formatRelativeReminderDate(result.updatedAt, t, { includeTime: false })}</span>
									</span>
								</button>
								{hasOpenableMatches ? (
									<div className="global-search-result-matches">
										{documentMatches.map((match) => (
											<button
												key={`document:${match.document.id}`}
												type="button"
												className="global-search-result-match"
												onClick={() => props.onOpenDocumentMatch(match, deferredSearchQuery)}
											>
												<SearchMatchThumb url={match.document.thumbnailUrl} icon={faFileLines} />
												{/* Name and snippet stack instead of sharing one nowrap line. Side by side they
												    both truncated, and the snippet — the only part that says WHY this matched —
												    lost hardest, because it was the one with flex-grow. */}
												<span className="global-search-result-match-body">
													<span className="global-search-result-match-name">{match.document.fileName}</span>
													<span className="global-search-result-match-snippet"><SearchHighlight text={match.snippet} query={deferredSearchQuery} /></span>
												</span>
											</button>
										))}
										{imageMatches.map((match) => (
											<button
												key={`image:${match.id}`}
												type="button"
												className="global-search-result-match"
												onClick={() => props.onOpenImageMatch(result, match, deferredSearchQuery)}
											>
												<SearchMatchThumb url={match.thumbnailUrl} icon={faImage} />
												<span className="global-search-result-match-body">
													<span className="global-search-result-match-name">{realImageName(match.fileName) || t('media.imageLabel')}</span>
													<span className="global-search-result-match-snippet"><SearchHighlight text={match.snippet} query={deferredSearchQuery} /></span>
												</span>
											</button>
										))}
										{linkMatches.map((match) => (
											<button
												key={`link:${match.url}`}
												type="button"
												className="global-search-result-match"
												onClick={() => props.onOpenLinkMatch(match.url)}
											>
												<SearchMatchThumb url={match.imageUrl} icon={faArrowUpRightFromSquare} />
												<span className="global-search-result-match-body">
													<span className="global-search-result-match-name">{match.title}</span>
													<span className="global-search-result-match-snippet"><SearchHighlight text={match.hostname} query={deferredSearchQuery} /></span>
												</span>
											</button>
										))}
									</div>
								) : null}
								</div>
								);
							})}
						</div>
					</section>
				))}
			</div>
		</section>
	);
}
