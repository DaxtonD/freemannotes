import React from 'react';
import * as ReactDOM from 'react-dom';
import type * as Y from 'yjs';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import {
	faArrowDownWideShort,
	faBars,
	faDesktop,
	faTableColumns,
	faBarsStaggered,
	faBell,
	faCircleDot,
	faFileLines,
	faFolder,
	faGrip,
	faInbox,
	faList,
	faListCheck,
	faMagnifyingGlass,
	faPenNib,
	faPlus,
	faShareNodes,
	faTag,
	faXmark,
	faArrowsRotate,
	faBoxArchive,
	faImages,
	faTrashCan,
} from '@fortawesome/free-solid-svg-icons';
import { ChecklistEditor } from './components/Editors/ChecklistEditor';
import { NoteEditor } from './components/Editors/NoteEditor';
import { UserManagementModal } from './components/Admin/UserManagementModal';
import { UserRegistrationInviteModal } from './components/Admin/UserRegistrationInviteModal';
import { AuthGate } from './components/Auth/AuthGate';
import { InviteRouteScreen, type InviteRouteState } from './components/ExternalRoute/InviteRouteScreen';
import { ShareRouteScreen, type ShareRouteState } from './components/ExternalRoute/ShareRouteScreen';
import { useRegisterAvatar } from './components/Auth/RegisterAvatarPicker';
import { PreferencesModal } from './components/Preferences/PreferencesModal';
import { AppLockGate } from './components/AppLock/AppLockGate';
import { clearCachedAppLock, markFreshSignIn } from './core/appLock';
import { AppearanceModal } from './components/Preferences/AppearanceModal';
import { UserModal } from './components/Preferences/UserModal';
import { type CropAreaPixels, getAvatarUploadBlob } from './core/avatarProfileImage';
import { attemptPendingAvatarUpload } from './core/pendingAvatarUpload';
import { SendInviteModal } from './components/Invites/SendInviteModal';
import { CollaboratorModal } from './components/Share/CollaboratorModal';
import { NoteAccessLostOverlay } from './components/Editors/NoteAccessLostOverlay';
import { ShareNotificationsModal } from './components/Share/ShareNotificationsModal';
import { NoteDrawingBrowserModal } from './components/NoteAttachments/NoteDrawingBrowserModal';
import { NoteDocumentBrowserModal } from './components/NoteAttachments/NoteDocumentBrowserModal';
import { NoteLinkBrowserModal } from './components/NoteAttachments/NoteLinkBrowserModal';
import { NoteImageUploadModal } from './components/NoteMedia/NoteImageUploadModal';
import { MobileFab } from './components/MobileFab/MobileFab';
import { NoteMediaBrowserModal } from './components/NoteMedia/NoteMediaBrowserModal';
import { WorkspaceImagesGallery } from './components/NoteMedia/WorkspaceImagesGallery';
import { WorkspaceDocumentsGallery } from './components/NoteDocuments/WorkspaceDocumentsGallery';
import { DocumentTextViewer } from './components/NoteDocuments/DocumentTextViewer';
import { GlobalSearchResults } from './components/Search/GlobalSearchResults';
import { SearchImageMatchViewer } from './components/Search/SearchImageMatchViewer';
import { useGlobalSearch } from './components/Search/useGlobalSearch';
import { saveBlobToDevice } from './components/NoteDocuments/saveBlobToDevice';
import type { NoteDocumentRecord } from './core/noteDocumentApi';
import { getNoteDocumentExtension, resolveNoteDocumentBlob } from './core/noteDocumentStore';
import { getDocumentConversionEnabled } from './core/instanceConfig';
import { MoveNoteModal } from './components/Workspaces/MoveNoteModal';
import { ConfirmModal } from './components/shared/ConfirmModal';
import { CollectionManagementModal } from './components/Workspaces/CollectionManagementModal';
import { NoteCollectionModal } from './components/Workspaces/NoteCollectionModal';
import { NoteLabelsModal } from './components/Workspaces/NoteLabelsModal';
import { QuickReminderModal } from './components/Workspaces/QuickReminderModal';
import { useLaunchShortcut } from './core/useLaunchShortcut';
import type { ShareDraft } from './core/sharedInbox';
import { ShareArrivingCover, ShareDestinationScreen } from './components/Share/ShareDestinationScreen';
import { useShareIntoNote } from './components/Share/useShareIntoNote';
import { queueShareDraftFiles } from './core/shareDraftFiles';
import { ReminderModal } from './components/Workspaces/ReminderModal';
import { WorkspaceSwitcherModal } from './components/Workspaces/WorkspaceSwitcherModal';
import { ImportFlow } from './components/Import/ImportFlow';
import { exportNote } from './core/export/exportNote';
import { TextEditor } from './components/Editors/TextEditor';
import { NoteGrid, type NoteGridCollaboratorFilter } from './components/NoteGrid/NoteGrid';
import { captureTopVisibleListScrollAnchor, type ListScrollAnchor } from './components/NoteGrid/listScrollAnchor';
import type { NoteAttachmentBrowserKind } from './components/NoteAttachments/NoteAttachmentCountChip';
import { type ChecklistItem } from './core/bindings';
import {
	clampFontScale,
	clampNoteCardMaxHeightPx,
	getDefaultNoteCardBannerTitlePosition,
	getDefaultNoteCardFontScale,
	getDefaultNoteCardMaxHeightPx,
	getDefaultNoteEditorFontScale,
	isLocalAppearancePreferenceNewer,
	normalizeEditorToolbarMode,
	normalizeNoteCardBannerTitlePosition,
	readCachedDeviceAppearancePreferences,
	type EditorToolbarMode,
	type NoteCardBannerTitlePosition,
	writeCachedDeviceAppearancePreferences,
} from './core/deviceAppearancePreferences';
import { useDocumentManager } from './core/DocumentManagerContext';
import { fetchWithTimeout } from './core/network';
import { deviceKeyStore } from './core/e2ee/keyStore';
import { onKeysChanged } from './core/e2ee/keysHere';
import { encryptedWorkspacesHere, isEncryptedDocHere, rememberEncryptedWorkspaces, setEncryptedWorkspaceOwner } from './core/e2ee/encryptedWorkspaceSet';
import { sendEncryptedCreate } from './core/e2ee/encryptedWorkspaceApi';
import { createRoomKeyResolver } from './core/e2ee/roomKeys';
import { createBecomeDeviceApi } from './core/e2ee/pairingApi';
import { useDeviceChecks } from './components/Encryption/useDeviceChecks';
import { EncryptedWorkspaceLocked } from './components/Encryption/EncryptedWorkspaceLocked';
import { PEOPLE_NEWS_EVENT, usePersonChecks } from './components/Encryption/usePersonChecks';
import { forgetPasskeyCopies } from './core/e2ee/passkeyCopiesHere';
import { forgetCachedOwnDevices } from './core/e2ee/ownDevicesHere';
import { forgetLockedWorkspaces } from './core/e2ee/lockedWorkspacesHere';
import { useEncryptedSignOut } from './components/Encryption/useEncryptedSignOut';
import { listNames, PAIRING_NEWS_EVENT } from './components/Encryption/deviceCheckShared';
import { flushEncryptedTrash, reportEncryptedTrash } from './core/e2ee/encryptedTrashReporter';
import { reconcileEncryptedTrash } from './core/e2ee/encryptedTrashReconcile';
import { type LocaleCode, useI18n } from './core/i18n';
import { addNoteDrawingId, clearNoteDocPendingNew, initChecklistNoteDoc, initDrawingNoteDoc, initTextNoteDoc, makeNoteId, readArchiveState, readTrashState, readDrawingLinkState, readNoteFromDoc, removeNoteDrawingId, setNoteCreatedBy, setNoteDocPendingNew, setNoteReminder } from './core/noteModel';
import { getNotePinPrefsSnapshot, moveUserNotePinPreference, replaceUserNotePinPrefs, resolveUserNotePinned, setUserNotePinnedOnDoc, setUserNotePinPreferenceScope } from './core/notePinPreferences';
import { seedNoteCardCompletedExpandedByNoteId } from './core/noteCardCompletedExpansion';
import { applyTheme, getStoredThemeId, getStoredThemeIdForUser, isLightTheme, isUsableThemeId, persistThemeId, persistThemeIdForUser, THEMES, type ThemeId } from './core/theme';
import { activateWorkspace, fetchUserPreferences, flushUserPreferences, updateUserPreferences, type UserDevicePreferences } from './core/userDevicePreferencesApi';
import { useConnectionStatus } from './core/useConnectionStatus';
import { changePassword } from './core/changePassword';
import { useBodyScrollLock } from './core/useBodyScrollLock';
import { useIsCoarsePointer } from './core/useIsCoarsePointer';
import { useIsMobileLandscape } from './core/useIsMobileLandscape';
import { getPasswordStrengthLabel, getPasswordStrengthScore } from './core/passwordStrength';
import { createCollection, deleteCollection, getCollectionsRegistryDoc, readCollectionsFromDoc, subscribeCollections, updateCollection, type CollectionRecord, type CollectionTreeNode, buildCollectionTree, buildCollectionPathMap } from './services/collectionService';
import { createLabel, deleteLabel, getLabelsRegistryDoc, readLabelsFromDoc, subscribeLabels, updateLabel, type LabelRecord } from './services/labelService';
import { canArchiveNote, isArchivedHere } from './core/noteArchive';
import { useNoteArchiving } from './core/useNoteArchiving';
import { assignNoteBannerFile, assignNoteLabels, assignNoteToCollection, markNoteAccessed, readNoteMetadataState } from './services/noteService';
import type { NoteGroupingMode, NoteSortMode, ReminderFilterMode, SortDirection } from './utilities/getVisibleNotes';
import {
	clearPendingCollaboratorActions,
	flushPendingAttachedDrawingAccessActions,
	flushPendingCollaboratorActions,
	flushPendingNoteShareActions,
	flushPendingPlacementMetadataActions,
	isNetworkUnavailableError,
	listNoteShareInvitations,
	listAllSharedNotePlacements,
	listSharedNotePlacements,
	moveCachedNoteShareCollaborators,
	queueAttachedDrawingAccessAction,
	queueNoteShareCollaboratorRevokeAction,
	queuePlacementMetadataAction,
	readCachedNoteShareCollaborators,
	readPendingCollaboratorActions,
	revokeNoteShareCollaborator,
	syncNoteShareCollaborators,
	syncAttachedDrawingCollaborators,
	updateSharedNotePlacementMetadata,
	type SharedNotePlacement,
} from './core/noteShareApi';
import { lookupSharesBeforeTrash } from './core/trashShareGate';
import { useNoteSelection } from './core/noteSelection';
import { describeHistoryEntry, recordHistoryNote } from './core/historyDiagnostics';
import { deleteNotesForever, restoreNotes, setNotesArchived, trashNotes, type BatchProgress, type NoteBatchDeps } from './core/noteBatchActions';
import { NoteSelectionBar, type NoteSelectionScope } from './components/NoteSelection/NoteSelectionBar';
import {
	armAttachedDrawingAccessRecovery,
	notifyAttachedDrawingAccessRecovered,
	resetAttachedDrawingAccessRecovery,
	takeAttachedDrawingAccessRecovery,
} from './core/attachedDrawingAccessRecovery';
import {
	clearWorkspaceOfflineEdit,
	clearWorkspaceOfflineEditMarkers,
} from './core/workspaceOfflineEditMarkers';
import { clearRoomOfflineEditMarkers } from './core/roomOfflineEditMarkers';
import { takeListRefusedNotice } from './core/listRefusedReload';
import {
	clearPendingNoteDocumentDeletes,
	deleteNoteDocumentOnServer,
	flushPendingNoteDocumentDeletes,
} from './core/noteDocumentDeleteQueue';
import { clearNoteDigestCursors, seedWorkspaceDigest } from './core/noteDigestSeed';
import { recordPendingChangeTrace, recordSyncDiagEvent } from './core/syncTimingDiagnostics';
import {
	applyNoteEdited,
	applyNoteListDiff,
	applyNoteRemoved,
	attributeNoteRemoval,
	clearPendingNoteChanges,
	createEmptyPendingNoteChanges,
	diffNoteIds,
	dropObsoleteWithheldNote,
	pendingAddedNoteIds,
	pendingCardNoteChanges,
	pendingRemovedNoteIds,
	resolveNoteChange,
	resolveNoteListChangeAuthor,
	resolveOwnPendingAdd,
	retractOwnNoteListChanges,
	NOTE_ORDER_INITIAL_RECONCILE_ORIGIN,
	NOTE_ORDER_RECONCILE_ORIGIN,
	summarisePendingNoteChanges,
	type PendingNoteChangeState,
} from './core/pendingNoteChanges';
import {
	clearAllPendingNoteChanges,
	loadPendingEditedChanges,
	savePendingEditedChanges,
} from './core/pendingNoteChangeStore';
import { clearAllNoteDigestShells } from './core/noteDigestStore';
import { holdCollaboratorInvitesForDoc, releaseCollaboratorInvitesForDoc } from './core/pendingCollaboratorInviteHold';
import {
	cacheSharedNotePlacements,
	patchCachedSharedNotePlacement,
	readCachedSharedNotePlacements,
	readCachedSharedNotePlacementsForWorkspace,
} from './core/noteSharePlacementStore';
import { addNotePreviewLinkToDoc, extractNoteLinksFromDoc, getNotePreviewLinksFromDoc, removeNotePreviewLinkFromDoc } from './core/noteLinks';
import { debugLog } from './core/debugLog';
import { acceptShareToken, flushPendingShareLinkRequests, getShareTokenMetadata } from './core/shareLinks';
import { explainShareLinkFailure } from './core/shareLinkFailure';
import { listFailedNoteLinks, type FailedNoteLinkRecord } from './core/noteLinkApi';
import type { NoteSearchDocumentMatch, NoteSearchImageMatch, NoteSearchResult } from './core/noteMediaApi';
import { emptyTrashNow, moveNoteToWorkspace } from './core/noteManagementApi';
import { getAppDebugSessionId, logClientEvent } from './core/debugLogger';
import { beginMoveDebugTrace, logMoveDebugClient } from './core/moveDebugTrace';
import { createViewTransitionTraceId, recordViewTransitionTrace } from './core/viewTransitionDebug';
import { flushPendingNoteMoves, queuePendingNoteMove, removePendingNoteMove } from './core/noteMoveQueue';
import {
	catchUpRemoteNoteImages,
	filterRemoteNoteImagesByPendingDeletes,
	getCachedRemoteNoteImages,
	hasQueuedNoteImageUploads,
	moveLocalNoteMedia,
	refreshRemoteNoteImages,
	readQueuedNoteImageDeletions,
	readQueuedNoteImages,
	readStoredRemoteNoteImages,
	scheduleQueuedNoteImageFlush,
	warmQueuedImageCounts,
	warmWorkspaceImageMetadata,
	clearNoteMediaDeviceDataForLogout,
} from './core/noteMediaStore';
import { clearNoteLinkDeviceDataForLogout, emitNoteLinksChanged, flushQueuedNoteLinkSync, hasQueuedNoteLinkSync, moveLocalNoteLinks, scanAllDocumentsForPlaceholders, syncNoteLinksForDoc } from './core/noteLinkStore';
import {
	emitNoteDocumentsChanged,
	getCachedNoteDocuments,
	moveLocalNoteDocuments,
	refreshRemoteNoteDocuments,
	readQueuedNoteDocuments,
	readStoredRemoteNoteDocuments,
	scheduleQueuedNoteDocumentFlush,
	clearNoteDocumentDeviceDataForLogout,
	hasQueuedNoteDocumentWork,
	requestNoteDocumentBackgroundSync,
	startNoteDocumentBackgroundSync,
	stopNoteDocumentBackgroundSync,
	syncAllNoteDocuments,
} from './core/noteDocumentStore';
import { startAttachmentRenameSync } from './core/attachmentRenameQueue';
import {
	clearMarkupDeviceDataForLogout,
	flushUnsyncedMarkup,
	hasUnsyncedMarkup,
	startMarkupBackgroundSync,
	stopMarkupBackgroundSync,
} from './core/markupSync';
import { acknowledgePwaUpdated, applyPwaUpdate, clearPrivateServiceWorkerCaches, deferPwaUpdate, promptInstallApp, PWA_SYNC_REQUEST_EVENT, setPwaUpdateBlocked, usePwaState } from './core/pwa';
import { createSocketLiveness } from './core/socketLiveness';
import { askWhoIsSignedIn, createSignInWatch } from './core/signInWatch';
import { clearSessionRestoreNote, pageWasRestored, readSessionRestoreNote, setSessionRestoreNote } from './core/sessionRestore';
import { onPushReceived } from './core/pushManager';
import { acknowledgeReminderNotifications, fetchFiredReminders, fetchNoteReminderStates, fetchPendingReminderCount, ReminderRefusedError, syncNoteReminder, type FiredReminder, type NoteReminderState } from './core/pushApi';
import {
	buildReminderFiredLookup,
	buildReminderLookup,
	mergeServerReminderLookup,
	readReminderFiredLookupValue,
	readReminderLookupValue,
	updateReminderFiredLookup,
	updateReminderLookup,
} from './core/reminderLookup';
import {
	captureNotificationDeepLink,
	clearNotificationDeepLinkFromUrl,
	clearPendingNotificationDeepLink,
	isNotificationDeepLinkConsumed,
	markNotificationDeepLinkConsumed,
	NOTIFICATION_DEEP_LINK_STASHED_EVENT,
	parseNotificationDeepLinkMessage,
	readNotificationDeepLinkFromUrl,
	stashNotificationDeepLink,
} from './core/notificationDeepLink';
import { clearCachedReminderStates, moveCachedReminderStates, readCachedReminderStates, writeCachedReminderStates } from './core/reminderCache';
import { moveNoteOrderSnapshotEntry, readNoteOrderSnapshot, writeNoteOrderSnapshot } from './core/noteOrderSnapshot';
import { getUserNoteColorPrefsSnapshot, replaceUserNoteColorPrefs, setUserNoteColorPreferenceScope, setUserNoteColorToken } from './core/noteColorPreferences';
import { getUserNoteBannerPrefsSnapshot, replaceUserNoteBannerPrefs, setUserNoteBannerPreferenceScope } from './core/noteBannerPreferences';
import { warmNoteBannerCache } from './core/noteBannerApi';
import { replaceCollapsedRichHeadingPrefs, setCollapsibleHeadingPreferenceScope } from './core/collapsibleHeadingPreferences';
import { useStartupHydration } from './core/StartupHydrationContext';
import { cancelSyncOutboxWorker, flushSyncOutbox, getWorkspaceInviteConflictEventName, getWorkspaceInviteStateEventName, scheduleSyncOutboxFlush } from './core/syncOutbox';
import { listWorkspacePendingInvites } from './core/workspaceInviteApi';
import { canEditWorkspaceContent, canManageWorkspace, canProbablyManageSharing, normalizeWorkspaceRole, type WorkspaceRole } from './core/workspaceRoles';
import { describeDroppedSharingChange, onDroppedSharingChange } from './core/sharingRefusal';
import { describeAuthRefusal } from './core/authRefusal';
import {
	cacheActiveWorkspaceSelection,
	cacheWorkspaceDetails,
	cacheWorkspaceSnapshot,
	getWorkspaceMetadataChangedEventName,
	readPendingWorkspaceMutations,
	removePendingWorkspaceMutation,
	removeCachedWorkspace,
	readCachedWorkspaceSnapshot,
} from './core/workspaceMetadataStore';
import {
	hasWorkspaceRenderSnapshot,
	readWorkspaceRenderSnapshot,
	readWorkspaceRenderSnapshotScroll,
	writeWorkspaceRenderSnapshot,
	writeWorkspaceRenderSnapshotScroll,
} from './core/workspaceRenderSnapshot';
import { buildPreloadedWorkspaceSnapshot } from './core/preloadedWorkspaceSnapshot';
import { orderWorkspacesByRecency, readWorkspaceRecency, recordWorkspaceVisit } from './core/workspaceRecency';
import { captureNoteMorphOrigin, isNoteOpenMorphing, noteMorphSelectionChanged, prefersReducedMotion } from './components/Motion/noteEditorMorph';

const DOCUMENT_VIEWER_STATE_EVENT = 'freemannotes:document-viewer-state';
import { getWorkspaceDisplayName, isPersonalWorkspace, labelWorkspaceChoices } from './core/workspaceDisplay';
import { readWorkspaceListLocalCache, writeWorkspaceListLocalCache, clearWorkspaceListLocalCache } from './core/workspaceListLocalCache';
import { clearWorkspaceSelectionCache, readWorkspaceSelectionCache, writeWorkspaceSelectionCache } from './core/workspaceSelectionCache';
import { type ViewMode, loadViewMode, saveViewMode } from './core/viewMode';
import { BUBBLE_ZOOM_MAX, BUBBLE_ZOOM_MIN, loadBubbleZoom, saveBubbleZoom } from './core/bubbleZoom';
import { getWorkspaceBubbleColorSchemeOverridden, toWorkspaceBubbleColorStyle } from './core/bubbleWorkspaceColors';
import { BubbleWorkspaceColorPicker } from './components/BubbleView/BubbleWorkspaceColorPicker';
import { setLiveUserAvatar } from './core/liveUserAvatarCache';
import { refreshUserAvatarsCache, invalidateWorkspaceMembersCache, initWorkspaceMembersCacheForUser } from './core/references/providers/UserReferenceProvider';
import { isNoteDenied, markNoteDenied } from './core/references/noteAccessCache';
import { initPriorCollaboratorsForUser, clearPriorCollaboratorsCache, refreshPriorCollaboratorsCache } from './core/priorCollaboratorsApi';
import { clearMentionPeopleCache, initMentionPeopleForUser, refreshMentionStatuses } from './core/mentionPeople';
import { addPendingSelfMention, clearMatchedPendingSelfMentions, clearPendingSelfMentionsStore, dismissPendingSelfMention, getPendingSelfMentions, initPendingSelfMentionsForUser, type PendingSelfMention } from './core/pendingSelfMentions';
import { clearUserIdentityCache, resolveKnownUserById, updateKnownUserCache } from './core/userIdentityCache';
import { clearUserAvatarCache } from './core/userAvatarCache';
import { clearPdfViewerPositions } from './core/pdfViewerPositions';
import { clearDrawingThumbnailLocalCache } from './core/drawingThumbnailStore';
import { clearAdminUserCache } from './components/Admin/UserManagementModal';
import { BubbleView, type BubbleWorkspaceInfo } from './components/BubbleView/BubbleView';
import { BubbleZoomSlider } from './components/BubbleView/BubbleZoomSlider';
import { InboxView } from './components/InboxView/InboxView';
import { CrossWorkspaceNoteModal } from './components/BubbleView/CrossWorkspaceNoteModal';
import { DrawingEditorLoader } from './components/Editors/DrawingEditorLoader';
import { hasDrawingContent } from './components/NoteDocuments/markup/drawingPages';
import { type EditorMode, type SidebarView, type CollaboratorModalState, type NoteAttachmentBrowserState, type OverlaySnapshot, OVERLAY_HISTORY_KEY, type OverlayHistoryState, EMPTY_OVERLAY_SNAPSHOT, stripRestoredOverlayToCurrentView, isOverlayHistoryState, SS_OVERLAY_KEY, isMoreMenuHistoryState, isNoteImageUploadHistoryState, isNoteImageViewerHistoryState, isNotePdfViewerHistoryState, isNoteEditorMediaDockHistoryState, isMobileDismissLayerHistoryState, hasOverlaySnapshotContent, shouldUseMobileOverlayHistory } from './core/overlayHistory';
import { type GlobalUserRole, normalizeGlobalUserRole, readAuthCache, writeAuthCache, clearAuthCache, saysSignedOut, readAuthTimeoutRecoveryAttempted, markAuthTimeoutRecoveryAttempted, isOwnRequestTimeout } from './core/authCache';
import { type SidebarCollaboratorEntry, type ToggleableSortMode, type SidebarFilterReminderMode, type SidebarFilterSortMode, SIDEBAR_COLLECTION_INDENT_CAP, isToggleableSortMode, isSidebarFilterReminderMode, isSidebarFilterSortMode, getSortDirectionMarker, buildWorkspaceCollaboratorEntries, getCompressedSidebarCollectionPrefix, scrollExpandedCollectionNodeIntoView, clampMobileSidebarProgress, getMobileSidebarWidth } from './components/Sidebar/sidebarHelpers';
import { OverflowMarqueeText, ScrollingScopeChipLabel } from './components/shared/OverflowMarqueeText';
import { closeBackdropFromPointerEvent } from './core/backdropPointer';
import { useEffectiveNoteMetadataSnapshot } from './core/useNoteMetadataSnapshot';
import { type SidebarWorkspaceListItem, mapWorkspaceList, isLocalWorkspaceSelectionNewer } from './core/workspaceListMapping';
import { type ExternalRoute, readExternalRoute, clearExternalRoute, readRegistrationInviteFromUrl } from './components/ExternalRoute/externalRoute';
import { detectStandaloneDisplayMode, detectIosStandaloneDisplayMode, detectIosSafariBrowser, detectAndroidStandaloneDisplayMode } from './core/displayMode';
import { readSharedWorkspacesPrefetchInformedCache, writeSharedWorkspacesPrefetchInformedCache, readSharedPlacementsCache, writeSharedPlacementsCache, clearSharedPlacementsCache, readActiveWorkspaceSharedPlacementsCache, writeActiveWorkspaceSharedPlacementsCache, clearActiveWorkspaceSharedPlacementsCache } from './core/sharedPlacementsSeedCache';
import { resolveFlushableWorkspaceIds } from './core/flushableWorkspaces';
import { SidebarWorkspacesMenu } from './components/Sidebar/SidebarWorkspacesMenu';
import { SidebarSortingMenu, type SidebarSubmenuNode, type SidebarSubmenuToggle } from './components/Sidebar/SidebarSortingMenu';
import { SidebarGroupMenu } from './components/Sidebar/SidebarGroupMenu';

type NoteImageModalState = {
	noteId: string;
	docId: string;
	title: string;
	noteType?: 'text' | 'checklist' | 'drawing';
};

// Opening a document straight from a search result, without going through its note first.
const SearchResultPdfViewer = React.lazy(() => import('./components/NoteDocuments/PdfViewer').then((module) => ({ default: module.PdfViewer })));

type SearchDocumentView = {
	document: NoteDocumentRecord;
	/** What was searched for, so the viewer can jump to it inside the file. */
	query: string;
};

type MoveNoteModalState = {
	noteId: string;
	title: string;
};

const FAB_LIGHT_ICON_SRC = '/icons/FAB-light.png';
const FAB_DARK_ICON_SRC = '/icons/FAB-dark.png';
const APP_HEADER_LIGHT_ICON_SRC = '/icons/app-header-light.png';
const APP_HEADER_DARK_ICON_SRC = '/icons/app-header-dark.png';

type SendInviteContext =
	| { kind: 'workspace'; workspaceId: string | null; workspaceName: string | null }
	| { kind: 'registration' };

type MetadataNoteModalState = {
	noteId: string;
	docId?: string;
	doc?: Y.Doc | null;
	title: string;
};

type LabelManagementModalState = {
	title: string;
};

type ReminderNoteModalState = {
	noteId: string;
	docId: string;
	title: string;
};

type PendingReminderSync = {
	docId: string;
	noteId: string;
	workspaceId: string;
	reminderAt: string | null;
	noteTitle?: string;
	updatedAt: string;
};

/**
 * How long the inbox waits for the server to confirm a note still exists. Nothing is blocked on
 * this — the note is already open — so a slow answer is worth no more than no answer at all.
 */
const INBOX_ACCESS_CHECK_TIMEOUT_MS = 6000;

/**
 * Ceiling on the requests that sit BETWEEN `setWebsocketEnabled(false)` and the matching `true`.
 *
 * Every one of those used to be a bare `fetch`, and bare fetch has no opinion about a dead
 * connection: on a link bad enough that nothing completes but nothing fails either, the request
 * neither resolves nor rejects. That is not a slow sync, it is a permanent one - sync stays off,
 * and because the function never returns, the two "already running" latches above it are held for
 * the life of the page, so later `online` events are ignored outright.
 *
 * The surrounding code is already correct for a FAILURE: every catch here sets `authOfflineMode`,
 * which is exactly what arms the 5s recovery probe. All that was missing was the ability to fail
 * at all. So this converts a permanent wedge into a state that already has a watcher.
 *
 * NOT a number chosen because it felt safe. `WorkspaceSwitcherModal`'s `fetchJson` already wraps
 * THIS SAME `/activate` endpoint at 8000ms, for this same reason, and the `/api/auth/me` session
 * probe uses the same ceiling. This is that existing decision applied to the paths that were
 * missed, not a new one.
 *
 * Fails in the safe direction: too short merely drops us into offline mode a little early, and
 * offline mode is recoverable with a probe loop watching it. Too long is the bug.
 */
const WORKSPACE_ACTIVATE_TIMEOUT_MS = 8000;

/** Shared empty set, so "nothing unavailable" is always the same object and never re-renders. */
const NO_NOTE_IDS: ReadonlySet<string> = new Set();

const CLOSED_SIDEBAR_GROUPS: Record<string, boolean> = {
	workspaces: false,
	reminders: false,
	labels: false,
	sorting: false,
	sortingFilters: false,
	sortingGrouping: false,
	collections: false,
};

/**
 * Restore overlay snapshot on page init.
 * Android kills the webview while the camera Activity is open; on return the
 * browser does a full page reload.  The history stack is intact, so we try
 * history.state first.  If the current entry is a media-dock or image-viewer
 * entry (pushed on top of the overlay), fall back to sessionStorage.
 *
 * Its helpers live in core/overlayHistory.ts, but this read stays here on purpose: as App.tsx's
 * own top-level code it runs after every imported module has loaded, which is when it always ran.
 * Moved into a module it would run part-way through App's imports instead.
 */
const _restoredOverlay: OverlaySnapshot | null = (() => {
	try {
		const s = window.history.state;
		if (isOverlayHistoryState(s)) {
			return stripRestoredOverlayToCurrentView(s.snapshot);
		}
		// history.state may be a media-dock or image-viewer entry pushed on top.
		// Fall back to the sessionStorage snapshot.
		const raw = sessionStorage.getItem(SS_OVERLAY_KEY);
		if (raw) {
			const parsed = JSON.parse(raw) as OverlaySnapshot;
			if (hasOverlaySnapshotContent(parsed)) {
				return stripRestoredOverlayToCurrentView(parsed);
			}
		}
	} catch { /* */ }
	return null;
})();

if (typeof window !== 'undefined') {
	try {
		const bootstrapDeepLink = readNotificationDeepLinkFromUrl();
		if (bootstrapDeepLink) {
			stashNotificationDeepLink(bootstrapDeepLink);
			clearNotificationDeepLinkFromUrl();
		}
	} catch {
		// ignore
	}
}

// How long an open shared note has to look revoked before we say so out loud. Long
// enough to outlast any open-a-note-then-load-its-placement ordering, short enough that
// a real revoke doesn't leave someone typing into a note they've lost.
const NOTE_ACCESS_LOST_CONFIRM_DELAY_MS = 1500;

/**
 * How long an attribution stays usable for correlating with a note-list diff.
 *
 * The server coalesces note changes on a 2.5s trailing edge, so the event can legitimately arrive
 * a few seconds after the Yjs update that caused it - or before. Generous enough to cover that
 * ordering either way, short enough that an unrelated later diff is not credited to the wrong
 * person.
 */
const NOTE_CHANGE_ATTRIBUTION_WINDOW_MS = 15000;
/**
 * How long startup has to make NO forward progress before the splash says anything extra.
 *
 * Generous on purpose. Opening a cold workspace's note sockets takes 13-20s at the measured
 * 2.5-4.3 handshakes/second, and during that whole time the count IS moving - so this should not
 * fire. It is for genuine silence: a dead socket, a server that never answers.
 */
const STARTUP_STALL_NOTICE_MS = 12000;
/**
 * How long after a share action in THIS tab a placement reconcile still counts as the user's own.
 *
 * Generous, because accepting a share can involve a workspace switch and several requests before
 * the note-order write lands - and being wrong in that direction means the note does not appear on
 * the device you accepted it on, which is the exact symptom this exists to fix.
 */
const USER_INITIATED_PLACEMENT_WINDOW_MS = 30000;
/**
 * How many collaborators the end-of-collaboration dialog names before it starts counting.
 *
 * Same three-then-"+N more" shape as the change chips, for the same reason: enough to recognise
 * who is affected, not so many that the sentence stops being readable. The dialog's body scrolls,
 * so this is about legibility rather than overflow.
 */
const MAX_TRASH_DIALOG_NAMES = 3;
/**
 * Quiet period on the note list before the pending set starts judging changes.
 *
 * After a cold start or a workspace switch the list fills in from IndexedDB and then from the
 * server, and none of that is somebody else's work. Each change restarts this timer, so the arm
 * waits for the trickle to stop rather than for a fixed budget to elapse.
 */
const PENDING_CHANGES_ARM_SETTLE_MS = 1200;

export function App(): React.JSX.Element {
	const manager = useDocumentManager();
	// Stable ref so the popstate handler (a long-lived effect closure) always has
	// the current manager without needing it in the effect's dependency array.
	const managerRef = React.useRef(manager);
	managerRef.current = manager;
	const connection = useConnectionStatus();
	const startupHydration = useStartupHydration();
	const { t, locale, locales, setLocale } = useI18n();
	const [externalRoute, setExternalRoute] = React.useState<ExternalRoute | null>(() => readExternalRoute());
	const [inviteRouteState, setInviteRouteState] = React.useState<InviteRouteState>({
		status: 'idle',
		message: null,
	});
	const [shareRouteState, setShareRouteState] = React.useState<ShareRouteState>({
		status: 'idle',
		message: null,
		label: null,
		entityType: null,
		openWorkspaceId: null,
		openNoteId: null,
	});
	const [shareAttemptKey, setShareAttemptKey] = React.useState(0);
	const [inviteAttemptKey, setInviteAttemptKey] = React.useState(0);
	// ── Cached auth restoration ─────────────────────────────────────────
	// Cached auth is trusted only for explicit offline startup. When the browser
	// is online we wait for `/api/auth/me` before mounting the authenticated UI,
	// which prevents stale local auth from triggering a burst of protected API
	// requests against an expired or missing server session.
	const authCacheRef = React.useRef(readAuthCache());
	const cachedAuth = authCacheRef.current;
	// Workspace selection cache is the source of truth for which workspace was last
	// selected on this device. It is written on every switch and is NOT overwritten by
	// the server's session response, preventing offline switches from being reverted.
	const cachedWorkspaceSelectionRef = React.useRef(readWorkspaceSelectionCache());
	const cachedWorkspaceSelection = cachedWorkspaceSelectionRef.current;
	// Offline-first: if a cached auth session exists, start as 'authed' immediately
	// regardless of network state. This lets the UI render IndexedDB data on the very
	// first frame instead of showing a blank splash while probeSession completes.
	// probeSession still runs in the background and will transition to 'unauth' if
	// the server responds with an explicit 401/403 (expired session).
	const canRestoreCachedAuthImmediately = Boolean(cachedAuth);
	const initialWorkspaceRenderSnapshotAvailable = hasWorkspaceRenderSnapshot(
		startupHydration.workspaceId ?? cachedWorkspaceSelection?.workspaceId ?? cachedAuth?.workspaceId ?? null
	);
	const hasWarmStartupCache = startupHydration.hasWarmCache || initialWorkspaceRenderSnapshotAvailable;
	const canSkipStartupSplash = canRestoreCachedAuthImmediately && hasWarmStartupCache;
	type SplashDismissMode = 'viewport' | 'full';
	const [authStatus, setAuthStatus] = React.useState<'loading' | 'authed' | 'unauth'>(() =>
		canRestoreCachedAuthImmediately ? 'authed' : 'loading'
	);
	// Splash overlay is startup-only. Cold starts keep it mounted until NoteGrid
	// reports the viewport-stable first paint. Warm cached launches skip it so the
	// OS splash hands directly to the cached workspace render.
	// gridReady → starts fade-out; splashGone → removes the DOM node entirely.
	const [gridReady, setGridReady] = React.useState(canSkipStartupSplash);
	const [splashGone, setSplashGone] = React.useState(canSkipStartupSplash);
	const [splashDismissMode, setSplashDismissMode] = React.useState<SplashDismissMode>('viewport');
	const splashTimerRef = React.useRef<number>(0);
	const prevAuthStatusRef = React.useRef(authStatus);
	React.useEffect(() => {
		return () => {
			clearTimeout(splashTimerRef.current);
		};
	}, []);

	const initialRegistrationInviteRef = React.useRef(readRegistrationInviteFromUrl());
	const initialRegistrationInvite = initialRegistrationInviteRef.current;
	const [authMode, setAuthMode] = React.useState<'login' | 'register'>(initialRegistrationInvite.token ? 'register' : 'login');
	const [authEmail, setAuthEmail] = React.useState(initialRegistrationInvite.email ?? '');
	const [authName, setAuthName] = React.useState('');
	const [authPassword, setAuthPassword] = React.useState('');
	const [authPasswordConfirm, setAuthPasswordConfirm] = React.useState('');
	const [authError, setAuthError] = React.useState<string | null>(null);
	const [authBusy, setAuthBusy] = React.useState(false);
	/**
	 * Shown once signing in has been in flight long enough to look stuck.
	 *
	 * The timeout is 30s now, which is the right budget for a blocking action but far too long to
	 * sit behind an unchanging "Please wait…". A threshold message, not a predicted time — the
	 * same reasoning as the splash's slow-connection line.
	 */
	const [authSlowHint, setAuthSlowHint] = React.useState(false);
	// Only whether the dialog is open lives here now. Its email/busy/message/error
	// state belongs to ForgotPasswordModal, which is mounted only while open — see
	// the note in that file about why that is what makes the seeding work.
	const [forgotPasswordOpen, setForgotPasswordOpen] = React.useState(false);
	// Same arrangement for the reset-link dialog: App holds only the token, which
	// doubles as "is it open". Everything typed into it lives in ResetPasswordModal.
	const [passwordResetToken, setPasswordResetToken] = React.useState<string | null>(() => {
		if (typeof window === 'undefined') return null;
		return new URL(window.location.href).searchParams.get('resetPassword');
	});
	const [authUserId, setAuthUserId] = React.useState<string | null>(() => cachedAuth?.userId ?? null);
	const [authUserRole, setAuthUserRole] = React.useState<GlobalUserRole | null>(() => cachedAuth?.role ?? null);
	const [authProfileImage, setAuthProfileImage] = React.useState<string | null>(() => cachedAuth?.profileImage ?? null);
	const [pendingSelfMentions, setPendingSelfMentions] = React.useState<PendingSelfMention[]>([]);
	const [authIsSupporter, setAuthIsSupporter] = React.useState(false);
	const [authSupporterShowPublic, setAuthSupporterShowPublic] = React.useState(false);
	const [registrationInviteToken, setRegistrationInviteToken] = React.useState<string | null>(initialRegistrationInvite.token);
	const [registrationInviteEmail, setRegistrationInviteEmail] = React.useState<string>(initialRegistrationInvite.email ?? '');
	const [authWorkspaceId, setAuthWorkspaceId] = React.useState<string | null>(() => {
		if (cachedAuth && cachedWorkspaceSelection?.userId === cachedAuth.userId) {
			return cachedWorkspaceSelection.workspaceId;
		}
		return cachedAuth?.workspaceId ?? null;
	});
	// Detect unauth -> authed transition (user just logged in from scratch).
	// Run this after authWorkspaceId is initialized so the dependency list does not
	// touch the workspace state while it is still in the temporal dead zone.
	React.useEffect(() => {
		const restoredWorkspaceId = authWorkspaceId ?? cachedWorkspaceSelection?.workspaceId ?? cachedAuth?.workspaceId ?? null;
		if (prevAuthStatusRef.current === 'unauth' && authStatus === 'authed') {
			clearTimeout(splashTimerRef.current);
			setSplashDismissMode('viewport');
			setGridReady(false);
			setSplashGone(false);
		}
		prevAuthStatusRef.current = authStatus;
	}, [authStatus, authWorkspaceId, cachedWorkspaceSelection, cachedAuth]);
	const [bubbleWorkspaceSelectionId, setBubbleWorkspaceSelectionId] = React.useState<string | null>(() => {
		if (cachedAuth && cachedWorkspaceSelection?.userId === cachedAuth.userId) {
			return cachedWorkspaceSelection.workspaceId;
		}
		return cachedAuth?.workspaceId ?? null;
	});
	const [workspaceDeletedNotice, setWorkspaceDeletedNotice] = React.useState<{ hasOtherWorkspaces: boolean } | null>(null);
	const pwaState = usePwaState();
	const [pwaInstallBusy, setPwaInstallBusy] = React.useState(false);
	const [pwaUpdateDismissed, setPwaUpdateDismissed] = React.useState(false);
	const hasAppUpdateNotification = pwaState.updateAvailable && !pwaUpdateDismissed;
 	const hasAppUpdatedNotification = pwaState.updateApplied;
	// Brief dialog messages are used for small "discard" notices (e.g. preventing
	// empty notes from being saved). We avoid a blocking `alert()` and instead show
	// a transient on-screen message.
	const [briefDialogMessage, setBriefDialogMessage] = React.useState<string | null>(null);
	const briefDialogTimeoutRef = React.useRef<number | null>(null);
	// `ms` is reading time: the default suits a few words, a sentence or two needs longer.
	const showBriefDialog = React.useCallback((message: string, ms = 2600): void => {
		setBriefDialogMessage(message);
		if (briefDialogTimeoutRef.current !== null) {
			window.clearTimeout(briefDialogTimeoutRef.current);
		}
		briefDialogTimeoutRef.current = window.setTimeout(() => {
			briefDialogTimeoutRef.current = null;
			setBriefDialogMessage(null);
		}, ms);
	}, []);
	// The page just reloaded because the server refused this device's copy of the note list
	// (src/core/listRefusedReload.ts). Say so once, so nobody is left wondering why it restarted.
	React.useEffect(() => {
		if (takeListRefusedNotice()) showBriefDialog(t('workspace.listReplacedFromServer'), 7000);
	}, [showBriefDialog, t]);
	React.useEffect(() => {
		logClientEvent('APP_INIT', {
			appDebugSessionId: getAppDebugSessionId(),
			userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
			online: typeof navigator !== 'undefined' ? navigator.onLine : null,
			url: typeof window !== 'undefined' ? window.location.href : null,
		});
	}, []);
	// Shown when a note-link/mention chip is clicked and its target has been
	// moved to trash. Unlike briefDialogMessage this carries an actionable
	// "Restore" button, so it gets a dedicated (longer-lived) toast rather than
	// reusing the plain-text brief dialog.
	const [trashedNoteLinkToast, setTrashedNoteLinkToast] = React.useState<string | null>(null);
	const trashedNoteLinkToastTimeoutRef = React.useRef<number | null>(null);
	const dismissTrashedNoteLinkToast = React.useCallback((): void => {
		if (trashedNoteLinkToastTimeoutRef.current !== null) {
			window.clearTimeout(trashedNoteLinkToastTimeoutRef.current);
			trashedNoteLinkToastTimeoutRef.current = null;
		}
		setTrashedNoteLinkToast(null);
	}, []);
	const showTrashedNoteLinkToast = React.useCallback((noteId: string): void => {
		setTrashedNoteLinkToast(noteId);
		if (trashedNoteLinkToastTimeoutRef.current !== null) {
			window.clearTimeout(trashedNoteLinkToastTimeoutRef.current);
		}
		trashedNoteLinkToastTimeoutRef.current = window.setTimeout(() => {
			trashedNoteLinkToastTimeoutRef.current = null;
			setTrashedNoteLinkToast(null);
		}, 6000);
	}, []);
	React.useEffect(() => {
		return () => {
			if (briefDialogTimeoutRef.current !== null) {
				window.clearTimeout(briefDialogTimeoutRef.current);
				briefDialogTimeoutRef.current = null;
			}
			if (trashedNoteLinkToastTimeoutRef.current !== null) {
				window.clearTimeout(trashedNoteLinkToastTimeoutRef.current);
				trashedNoteLinkToastTimeoutRef.current = null;
			}
		};
	}, []);
	React.useEffect(() => {
		if (!pwaState.updateAvailable) {
			setPwaUpdateDismissed(false);
		}
	}, [pwaState.updateAvailable]);
	// Show a one-time install prompt when: the user is authenticated, the browser
	// supports install (beforeinstallprompt fired), and we haven't shown it yet for
	// this user. Uses a session ref so rapid canInstall toggles don't re-show it.
	React.useEffect(() => {
		if (authStatus !== 'authed' || !authUserId || !pwaState.canInstall) return;
		if (pwaInstallShownThisSessionRef.current) return;
		const promptKey = `freemannotes.pwaInstallPrompted.v1:${authUserId}`;
		if (typeof localStorage !== 'undefined' && localStorage.getItem(promptKey)) return;
		pwaInstallShownThisSessionRef.current = true;
		setShowPwaInstallPrompt(true);
	}, [authStatus, authUserId, pwaState.canInstall]);
	// When the user is not yet authenticated and no cached auth exists, show a
	// minimal blank shell while the auth check completes (typically <200 ms).
	// No spinner or icon — the grid skeleton makes the startup feel instant.

	// Stable workspace key for NoteGrid:
	// Retains the last non-null workspace ID so transient auth churn (e.g. network
	// handoffs) doesn't unmount/remount the grid and lose in-memory measurement
	// caches, scroll position, and any in-progress drag state.
	const stableWorkspaceKeyRef = React.useRef<string>('no-workspace');
	if (authWorkspaceId) stableWorkspaceKeyRef.current = authWorkspaceId;
	// Workspace switches should rearm the splash, but use the fast viewport-ready
	// dismissal path so cached workspaces do not wait on the multi-second fallback.
	const prevAuthWorkspaceIdForSplashRef = React.useRef<string | null>(authWorkspaceId);
	React.useEffect(() => {
		const prev = prevAuthWorkspaceIdForSplashRef.current;
		prevAuthWorkspaceIdForSplashRef.current = authWorkspaceId;
		if (prev !== null && authWorkspaceId !== null && prev !== authWorkspaceId) {
			const hasWarmWorkspaceSnapshot = hasWorkspaceRenderSnapshot(authWorkspaceId);
			clearTimeout(splashTimerRef.current);
			setSplashDismissMode('viewport');
			if (hasWarmWorkspaceSnapshot) {
				setGridReady(true);
				setSplashGone(true);
			} else {
				setGridReady(false);
				setSplashGone(false);
			}
			void logClientEvent('VIEW_SWITCH', { kind: 'workspace', from: prev, to: authWorkspaceId });
		}
	}, [authWorkspaceId]);
	const [authOfflineMode, setAuthOfflineMode] = React.useState(false);
	// Ref mirror of authOfflineMode so async callbacks (e.g. backgroundPreloadAllWorkspaces)
	// can read the latest value without capturing a stale closure.
	const authOfflineModeRef = React.useRef(authOfflineMode);
	authOfflineModeRef.current = authOfflineMode;
	// The sign-up photo's state lives in this hook, called here so it lives as long
	// as App does; the sign-up submit below reads its url and areaPixels. Why it is
	// a hook and not a self-contained component is in RegisterAvatarPicker.tsx.
	const registerAvatar = useRegisterAvatar(authMode === 'register');
	const authPasswordStrengthScore = React.useMemo(() => getPasswordStrengthScore(authPassword), [authPassword]);
	const authPasswordStrengthLabel = React.useMemo(() => getPasswordStrengthLabel(authPassword), [authPassword]);
	const [isSidebarCollapsed, setIsSidebarCollapsed] = React.useState(false);
	const [isMobileSidebarOpen, setIsMobileSidebarOpen] = React.useState(_restoredOverlay?.isMobileSidebarOpen ?? false);
	const isMobileSidebarOpenRef = React.useRef(isMobileSidebarOpen);
	isMobileSidebarOpenRef.current = isMobileSidebarOpen;
	const [mobileSidebarProgress, setMobileSidebarProgress] = React.useState(_restoredOverlay?.isMobileSidebarOpen ? 1 : 0);
	const [isMobileSidebarDragging, setIsMobileSidebarDragging] = React.useState(false);
	const [isMobileViewport, setIsMobileViewport] = React.useState(() => {
		if (typeof window === 'undefined') return false;
		return window.matchMedia('(pointer: coarse)').matches;
	});
	const [mobileSearchViewportOffsetTop, setMobileSearchViewportOffsetTop] = React.useState(0);
	const headerRef = React.useRef<HTMLElement | null>(null);
	const sidebarToggleButtonRef = React.useRef<HTMLButtonElement | null>(null);
	const mobileSearchInputRef = React.useRef<HTMLInputElement | null>(null);
	const viewModeToggleButtonRef = React.useRef<HTMLButtonElement | null>(null);
	const viewModePickerRef = React.useRef<HTMLDivElement | null>(null);
	const topControlsRef = React.useRef<HTMLDivElement | null>(null);
	const mobileSidebarRef = React.useRef<HTMLElement | null>(null);
	const workspaceMenuRef = React.useRef<HTMLDivElement | null>(null);
	const sidebarEntryButtonRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});
	const [sidebarGroupsOpen, setSidebarGroupsOpen] = React.useState<Record<string, boolean>>(CLOSED_SIDEBAR_GROUPS);
	// Which sidebar view is active: regular notes, workspace images, archive, or trash.
	const [sidebarView, setSidebarView] = React.useState<SidebarView>(_restoredOverlay?.sidebarView ?? 'notes');
	// UI mode for the "new note" panel.
	const [editorMode, setEditorMode] = React.useState<EditorMode>(_restoredOverlay?.editorMode ?? 'none');
	const editorModeRef = React.useRef(editorMode);
	editorModeRef.current = editorMode;
	// Phase 10 preferences shell entry point opened from top-right avatar.
	const [isPreferencesOpen, setIsPreferencesOpen] = React.useState(_restoredOverlay?.isPreferencesOpen ?? false);
	const [isAppearanceOpen, setIsAppearanceOpen] = React.useState(_restoredOverlay?.isAppearanceOpen ?? false);
	const [isUserOpen, setIsUserOpen] = React.useState(_restoredOverlay?.isUserOpen ?? false);
	const [isUserManagementOpen, setIsUserManagementOpen] = React.useState(_restoredOverlay?.isUserManagementOpen ?? false);
	const [userModalBusy, setUserModalBusy] = React.useState(false);
	const [userModalError, setUserModalError] = React.useState<string | null>(null);
	const [isSendInviteOpen, setIsSendInviteOpen] = React.useState(_restoredOverlay?.isSendInviteOpen ?? false);
	const [sendInviteContext, setSendInviteContext] = React.useState<SendInviteContext | null>(null);
	const [isShareNotificationsOpen, setIsShareNotificationsOpen] = React.useState(false);
	const [showPwaInstallPrompt, setShowPwaInstallPrompt] = React.useState(false);
	// Guards against showing the PWA prompt more than once per session (even if canInstall
	// flickers or re-triggers). The localStorage key prevents re-showing across sessions.
	const pwaInstallShownThisSessionRef = React.useRef(false);
	const [isImportFlowOpen, setIsImportFlowOpen] = React.useState(false);
	const [isWorkspaceSwitcherOpen, setIsWorkspaceSwitcherOpen] = React.useState(_restoredOverlay?.isWorkspaceSwitcherOpen ?? false);
	const [activeWorkspaceName, setActiveWorkspaceName] = React.useState<string | null>(null);
	// Seed from localStorage so the sidebar workspace list is populated on the
	// very first render, before the async IDB snapshot resolves. The IDB/network
	// fetch will overwrite this with authoritative data shortly after mount.
	const [sidebarWorkspaces, setSidebarWorkspaces] = React.useState<readonly SidebarWorkspaceListItem[]>(
		() => startupHydration.workspaceList.length > 0 ? startupHydration.workspaceList : readWorkspaceListLocalCache(cachedAuth?.userId ?? ''),
	);
	// Encrypted workspaces' rooms go through the relay, never /yjs. DocumentManager is told during
	// this FIRST render, from the list seeded just above, because an effect would be too late:
	// React runs children's effects before this component's, and the grid asks for rooms in its own.
	// Safe during render: the set only grows, and nothing is connected yet the first time. Later
	// changes go through the effect below.
	const encryptionSeededRef = React.useRef(false);
	if (!encryptionSeededRef.current) {
		encryptionSeededRef.current = true;
		// The device's own list first (e2ee/encryptedWorkspaceSet.ts): what it knows is encrypted never
		// waits for, or depends on, the server's list.
		setEncryptedWorkspaceOwner(authUserId);
		manager.markEncryptedWorkspaces([
			...encryptedWorkspacesHere(),
			...sidebarWorkspaces.filter((workspace) => workspace.encrypted).map((workspace) => workspace.id),
		]);
		if (authUserId) manager.setEncryptedRoomKeyResolver(createRoomKeyResolver(deviceKeyStore(), authUserId, createBecomeDeviceApi()));
	}
	// Whose list is loaded follows who's signed in, and every workspace this device holds a key for
	// is on it. Before the effect below, so a list arriving with the sign-in is kept as theirs.
	React.useEffect(() => {
		setEncryptedWorkspaceOwner(authUserId);
		if (!authUserId) return;
		let alive = true;
		const fromKeys = () => {
			void deviceKeyStore().listWorkspaceIds(authUserId)
				.then((workspaceIds) => { if (alive) rememberEncryptedWorkspaces(workspaceIds, authUserId); })
				.catch(() => undefined);
		};
		fromKeys();
		const stopKeys = onKeysChanged(fromKeys);
		return () => {
			alive = false;
			stopKeys();
		};
	}, [authUserId]);
	React.useEffect(() => {
		manager.markEncryptedWorkspaces(sidebarWorkspaces.filter((workspace) => workspace.encrypted).map((workspace) => workspace.id));
	}, [manager, sidebarWorkspaces]);
	// The open workspace's name when it's encrypted: search says it covers only this device's notes.
	const activeEncryptedWorkspaceName = React.useMemo(() => {
		const active = sidebarWorkspaces.find((workspace) => workspace.id === authWorkspaceId);
		return active?.encrypted ? active.name || null : null;
	}, [authWorkspaceId, sidebarWorkspaces]);
	// Whether the list has said anything about the open workspace yet, encrypted or not.
	const activeWorkspaceListed = sidebarWorkspaces.some((workspace) => workspace.id === authWorkspaceId);
	React.useEffect(() => {
		manager.setEncryptedRoomKeyResolver(authUserId ? createRoomKeyResolver(deviceKeyStore(), authUserId, createBecomeDeviceApi()) : null);
	}, [authUserId, manager]);
	// Trash and restore in an encrypted workspace: the server can't read that out of the note, so it's
	// told, and stamps the time itself (encryptedTrashReporter.ts). Whatever waited offline goes now,
	// and whenever the connection comes back.
	React.useEffect(() => {
		if (!authUserId) return;
		const unsubscribe = manager.subscribeEncryptedNoteTrash((roomName, trashed) => reportEncryptedTrash(authUserId, roomName, trashed));
		const flush = () => void flushEncryptedTrash(authUserId);
		flush();
		window.addEventListener('online', flush);
		return () => {
			unsubscribe();
			window.removeEventListener('online', flush);
		};
	}, [authUserId, manager]);
	// Piece three of four. This was the one that actually explained the "sometimes it
	// flashes, sometimes it just gets stuck at the wrong folder" intermittent nonsense —
	// pieces one and two above weren't enough on their own. Seeded from the same
	// synchronously-available sidebarWorkspaces/authWorkspaceId
	// (both already resolved above) instead of starting null — mirrors the effect at
	// ~line 5410 that normally keeps this in sync. Starting null meant the very first
	// effect pass of the activeSharedFolder validation effect below always saw
	// activeWorkspaceSystemKind !== 'SHARED_WITH_ME' and unconditionally reset
	// activeSharedFolder to null on every single mount — even when activeSharedFolder
	// was itself about to be correctly seeded as non-null — forcing every warm reload
	// of a Shared-With-Me subfolder to visibly bounce through the root folder (or, if
	// the async restore chain that re-applies it afterward lost a race, get stuck
	// there) before settling on the right folder a moment later.
	const [activeWorkspaceSystemKind, setActiveWorkspaceSystemKind] = React.useState<string | null>(
		() => sidebarWorkspaces.find((workspace) => workspace.id === authWorkspaceId)?.systemKind ?? null
	);
	const [sidebarWorkspacesBusy, setSidebarWorkspacesBusy] = React.useState(false);
	const [sidebarWorkspacesError, setSidebarWorkspacesError] = React.useState<string | null>(null);
	// sharedPlacements holds ALL placements (active workspace + every other SHARED_WITH_ME
	// workspace) so that bubble-click lookups and setExternalRoomAliases work across any
	// workspace. visibleSharedPlacements (below) limits what the NoteGrid receives.
	// Piece two of four (see sharedWorkspacesPrefetchInformed's comment above for the
	// full rundown). Seeded from localStorage (see readSharedPlacementsCache) so
	// folder-scoping data is correct from the very first render on a warm relaunch
	// instead of only after refreshNoteShareState's async IDB/network read resolves —
	// see that function's own cache-write calls for where this is kept fresh.
	const [sharedPlacements, setSharedPlacements] = React.useState<readonly SharedNotePlacement[]>(
		() => readSharedPlacementsCache(cachedAuth?.userId) ?? []
	);
	// activeWorkspaceSharedPlacements holds ONLY the placements for the currently active
	// workspace. Used by visibleSharedPlacements so personal-workspace shared notes appear.
	// Seeded synchronously the same way sharedPlacements is above (see
	// readActiveWorkspaceSharedPlacementsCache's own comment for why this one matters
	// even more) instead of starting blank on every mount.
	const [activeWorkspaceSharedPlacements, setActiveWorkspaceSharedPlacements] = React.useState<readonly SharedNotePlacement[]>(
		() => readActiveWorkspaceSharedPlacementsCache(cachedAuth?.userId, authWorkspaceId) ?? []
	);
	// Historically started as [] on every mount and only reflected reality once
	// refreshNoteShareState's IDB-cache seed (or, failing that, its network fetch)
	// resolves. Code that treats "selectedNoteId is a shared alias with no matching
	// entry in sharedPlacements" as "access was revoked" needs to tell that apart from
	// "we haven't checked yet" — a full page reload on a still-shared note (e.g. Android
	// reclaiming a backgrounded PWA tab) restores selectedNoteId synchronously from
	// history but sharedPlacements took an extra render or two, which used to read as a
	// false, blocking "you lost access" overlay (see the noteAccessLostState effect) — and
	// NoteGrid's folder-scoping filter (which also gates on this flag, together with
	// sharedWorkspacesPrefetchInformed below) would render every folder's shared notes
	// unfiltered for that same render or two. Now seeded true in lockstep with
	// sharedPlacements above whenever a cache entry exists for this user, since both are
	// written together by refreshNoteShareState and a cached (even empty) placements array
	// means "we've checked before," not "we haven't checked yet."
	const [sharedPlacementsHydrated, setSharedPlacementsHydrated] = React.useState(
		() => readSharedPlacementsCache(cachedAuth?.userId) !== null
	);
	// "The last refresh actually failed", as opposed to "the server told us you have no
	// shares". Every fetch in refreshNoteShareState swallows its own error and returns an
	// empty list, so an unreachable or flaky server is shape-identical to a genuine zero —
	// which means anything reading "this shared note has no placement" as "your access was
	// revoked" (the blocking NoteAccessLostOverlay) ends up accusing the owner of something
	// the server never said. The overlay must mean "we asked, and it's gone", never "we
	// couldn't ask", so it gates on this too.
	const [sharedPlacementsRefreshFailed, setSharedPlacementsRefreshFailed] = React.useState(false);
	// How many refreshNoteShareState calls are still running. "We haven't finished asking" is a
	// third answer, distinct from both "the server said no shares" and "the request failed", and
	// the access-lost overlay needs it: on a slow connection a refresh can easily outlive any
	// confirm delay, so without this the overlay would go off mid-request and be corrected a
	// second later — the flash all over again. A counter, not a boolean: several triggers (mount,
	// workspace switch, WS metadata events, the online listener) legitimately overlap.
	//
	// A ref rather than state, deliberately. As state it re-rendered the entire app twice per
	// refresh — once entering, once leaving — and accepting a share fires several refreshes in a
	// row. That churn was enough to tip a note card whose banner url flips between two values
	// into a synchronous re-render cascade (React #185, blank screen). Nothing renders off this;
	// its only reader is the overlay timer, which checks it at the moment it fires.
	const sharedPlacementsRefreshInFlightRef = React.useRef(0);
	// Stronger than sharedPlacementsHydrated above: that flag flips true on the very
	// first placements read regardless of whether the broader workspace list was known
	// yet, so it can't by itself distinguish "we searched every Shared-With-Me workspace
	// and found none" from "we searched blind, before the workspace list even loaded,
	// and of course found none." This one only flips true once refreshNoteShareState's
	// sibling-workspace placement prefetch has actually run with real knowledge of the
	// workspace list (see hadWorkspaceListKnowledge inside refreshNoteShareState).
	// Consumers that decide whether a workspace's shared notes are genuinely absent
	// (vs. just not hydrated yet) — NoteGrid's folder-scoping filter, the "workspace
	// hasn't synced yet" empty-state message — must gate on BOTH flags together, not
	// just sharedPlacementsHydrated alone.
	// Initialized from the persisted last-known-good value (see
	// readSharedWorkspacesPrefetchInformedCache's own comment) so a warm relaunch can
	// start already informed instead of starting blind on every single mount — the
	// real async check below still runs and corrects this either way, this only
	// affects how early NoteGrid's folder filter is allowed to apply.
	const [sharedWorkspacesPrefetchInformed, setSharedWorkspacesPrefetchInformed] = React.useState(
		() => readSharedWorkspacesPrefetchInformedCache(cachedAuth?.userId)
	);
	// In-memory, session-scoped cache of the last successfully-resolved sharedPlacements
	// / activeWorkspaceSharedPlacements values, keyed by the workspace they were
	// resolved for. handleWorkspaceActivated clears both live state arrays to [] on
	// every switch — necessary (see its own comment) to stop a previous workspace's
	// placements from bleeding into the new one via visibleSharedPlacements's
	// folderName-only filtering — but a blind [] means every switch to a workspace
	// with shared notes shows them as genuinely absent for the async gap until
	// refreshNoteShareState's fetch resolves, then they all pop in at once. Confirmed
	// 2026-08-22 as a real, visible mid-session symptom (not just a first-load one —
	// that case was already covered by sharedWorkspacesPrefetchInformed's own
	// localStorage persistence). Restoring from this cache on switch — instead of []
	// — is safe against the original leak because each entry was only ever written
	// while THAT SPECIFIC workspace was active, so it can never contain another
	// workspace's data.
	const sharedPlacementsSnapshotByWorkspaceRef = React.useRef<Map<string, readonly SharedNotePlacement[]>>(new Map());
	const activeWorkspaceSharedPlacementsSnapshotByWorkspaceRef = React.useRef<Map<string, readonly SharedNotePlacement[]>>(new Map());
	const sharedPlacementsRef = React.useRef<readonly SharedNotePlacement[]>(sharedPlacements);
	sharedPlacementsRef.current = sharedPlacements;
	const activeWorkspaceSharedPlacementsRef = React.useRef<readonly SharedNotePlacement[]>(activeWorkspaceSharedPlacements);
	activeWorkspaceSharedPlacementsRef.current = activeWorkspaceSharedPlacements;
	const [manualRoomAliases, setManualRoomAliases] = React.useState<Record<string, string>>({});
	const manualRoomAliasesRef = React.useRef<Record<string, string>>(manualRoomAliases);
	manualRoomAliasesRef.current = manualRoomAliases;
	/**
	 * Compose the full alias map: server placements, then locally-registered manual aliases.
	 *
	 * **Reads the REF, not the state.** It used to close over `manualRoomAliases` as a
	 * dependency while `ensureManualRoomAlias` below composed the same map from
	 * `manualRoomAliasesRef.current`. Two composers, one working from whatever its closure
	 * captured, so the map handed to DocumentManager oscillated between including and
	 * excluding a manual alias.
	 *
	 * Not cosmetic: `setExternalRoomAliases` destroys any previous alias target absent from
	 * the next map, so every swing tore down a live room. Caught in a lifecycle log as
	 * `aliases=14` -> `15` -> `14` within two seconds, destroying a drawing's real room on
	 * each pass, which is why that drawing never synced.
	 */
	const mergeExternalRoomAliases = React.useCallback((placements: readonly SharedNotePlacement[]): Record<string, string> => ({
		...Object.fromEntries(placements.map((placement) => [placement.aliasId, placement.roomId] as const)),
		...manualRoomAliasesRef.current,
	}), []);
	const ensureManualRoomAlias = React.useCallback((aliasId: string, roomId: string): void => {
		const normalizedAliasId = String(aliasId || '').trim();
		const normalizedRoomId = String(roomId || '').trim();
		if (!normalizedAliasId || !normalizedRoomId) return;
		const current = manualRoomAliasesRef.current;
		if (current[normalizedAliasId] === normalizedRoomId) return;
		const nextAliases = { ...current, [normalizedAliasId]: normalizedRoomId };
		manualRoomAliasesRef.current = nextAliases;
		setManualRoomAliases(nextAliases);
		manager.setExternalRoomAliases({
			...Object.fromEntries(sharedPlacementsRef.current.map((placement) => [placement.aliasId, placement.roomId] as const)),
			...nextAliases,
		});
	}, [manager]);
	const removeManualRoomAlias = React.useCallback((aliasId: string): void => {
		const normalizedAliasId = String(aliasId || '').trim();
		if (!normalizedAliasId) return;
		const current = manualRoomAliasesRef.current;
		if (!(normalizedAliasId in current)) return;
		const nextAliases = Object.fromEntries(Object.entries(current).filter(([key]) => key !== normalizedAliasId));
		manualRoomAliasesRef.current = nextAliases;
		setManualRoomAliases(nextAliases);
		manager.setExternalRoomAliases({
			...Object.fromEntries(sharedPlacementsRef.current.map((placement) => [placement.aliasId, placement.roomId] as const)),
			...nextAliases,
		});
	}, [manager]);
	React.useEffect(() => {
		const current = manualRoomAliasesRef.current;
		const sharedAliasIds = new Set(sharedPlacements.map((placement) => placement.aliasId));
		const staleSharedAliases = Object.keys(current).filter((aliasId) => aliasId.startsWith('shared-placement:') && !sharedAliasIds.has(aliasId));
		if (staleSharedAliases.length === 0) return;
		const nextAliases = Object.fromEntries(
			Object.entries(current).filter(([aliasId]) => !aliasId.startsWith('shared-placement:') || sharedAliasIds.has(aliasId))
		);
		manualRoomAliasesRef.current = nextAliases;
		setManualRoomAliases(nextAliases);
		manager.setExternalRoomAliases({
			...Object.fromEntries(sharedPlacements.map((placement) => [placement.aliasId, placement.roomId] as const)),
			...nextAliases,
		});
	}, [manager, sharedPlacements]);
	const resolveRelatedNoteRoomId = React.useCallback((parentNoteId: string, relatedNoteId: string): string => {
		const normalizedRelatedNoteId = String(relatedNoteId || '').trim();
		if (!normalizedRelatedNoteId) return '';
		if (normalizedRelatedNoteId.includes(':')) return normalizedRelatedNoteId;
		const parentRoomId = manager.resolveRoomName(parentNoteId);
		const separator = parentRoomId.indexOf(':');
		if (separator <= 0) return normalizedRelatedNoteId;
		return `${parentRoomId.slice(0, separator)}:${normalizedRelatedNoteId}`;
	}, [manager]);
	const ensureRelatedNoteAlias = React.useCallback((parentNoteId: string, relatedNoteId: string): string => {
		const normalizedRelatedNoteId = String(relatedNoteId || '').trim();
		if (!normalizedRelatedNoteId) return '';
		const relatedRoomId = resolveRelatedNoteRoomId(parentNoteId, normalizedRelatedNoteId);
		if (!relatedRoomId) return normalizedRelatedNoteId;
		// Never register an alias that points a note at the room it already resolves to.
		//
		// For a parent note in the ACTIVE workspace this used to do exactly that: the
		// drawing's "external room" is `${activeWorkspaceId}:${drawingId}`, which is simply
		// its own local room. Registering it turned an ordinary local room into an alias
		// TARGET — and `setExternalRoomAliases` destroys any previous target that is missing
		// from the next alias map, which happens whenever the map is rebuilt from server
		// placements without this manual entry. `getDoc` then silently creates a fresh EMPTY
		// document under the same name, and the drawing the user had just made read as an
		// empty note and was discarded on save.
		//
		// Confirmed from a sync report: three rooms, all prefixed with the active workspace,
		// destroyed as `stale-alias-target` on every single alias pass. A no-op alias buys
		// nothing and costs the room, so don't create one. A genuinely foreign room (a
		// drawing attached to a note shared from someone else's workspace) still needs the
		// alias and still gets it.
		if (relatedRoomId === manager.resolveRoomName(normalizedRelatedNoteId)) {
			return normalizedRelatedNoteId;
		}
		ensureManualRoomAlias(normalizedRelatedNoteId, relatedRoomId);
		return normalizedRelatedNoteId;
	}, [ensureManualRoomAlias, manager, resolveRelatedNoteRoomId]);
	// Piece four of four, and I mean it this time. Seeded the same way authWorkspaceId
	// is above (cachedWorkspaceSelection, guarded by matching userId) instead of
	// starting null. Combined with the
	// activeWorkspaceSystemKind sync-seed above, this means a warm reload of a
	// Shared-With-Me subfolder has the right folder selected from the very first
	// render — the async restore chain (pendingRestoredSharedFolder /
	// pendingSharedFolderReveal below) still runs afterward as a correction, but for
	// the common case it now has nothing to correct.
	const [activeSharedFolder, setActiveSharedFolder] = React.useState<string | null>(
		() => (cachedAuth && cachedWorkspaceSelection?.userId === cachedAuth.userId ? cachedWorkspaceSelection.activeSharedFolder ?? null : null)
	);
	const [pendingRestoredSharedFolder, setPendingRestoredSharedFolder] = React.useState<string | null | false>(false);
	const [pendingSharedFolderReveal, setPendingSharedFolderReveal] = React.useState<{ workspaceId: string; folderName: string | null } | null>(null);
	const [pendingShareNotificationCount, setPendingShareNotificationCount] = React.useState(0);
	const [pendingReminderNotificationCount, setPendingReminderNotificationCount] = React.useState(0);
	const [inboxUnreadCount, setInboxUnreadCount] = React.useState(0);
	const [firedReminders, setFiredReminders] = React.useState<FiredReminder[]>([]);
	// Post-import sync tracking: the workspace that was just imported into.
	// While the active workspace matches this ID, NoteGrid uses an extended shimmer
	// timeout and we overlay a "Syncing notes…" screen above the grid.
	/**
	 * Changes made by other people that have NOT been applied to the grid yet.
	 *
	 * See `src/core/pendingNoteChanges.ts` for the rules. Held per workspace by being cleared on
	 * every switch, which is also one of the agreed flush points.
	 *
	 * The EDITED entries additionally survive a reload and a workspace switch, restored from
	 * `pendingNoteChangeStore.ts`. That is a deliberate divergence from the plan's "reload flushes
	 * everything": for an added or removed note, flushing on reload is right, because a reload
	 * relays out the grid anyway and withholding a new note across reloads would hide it forever.
	 * An edited note's change is ALREADY applied, so the pending entry carries nothing but the
	 * attribution - and dropping that means a refresh silently wipes the chips off every card,
	 * losing the one thing that cannot be reconstructed.
	 */
	const [pendingNoteChanges, setPendingNoteChanges] = React.useState<PendingNoteChangeState>(
		() => createEmptyPendingNoteChanges()
	);
	/** The note id list the grid is currently showing, i.e. what a diff is measured against. */
	const lastSeenNoteIdsRef = React.useRef<string[]>([]);
	/**
	 * The most recent attribution for a note-list change in this workspace.
	 *
	 * The registry event and the local Yjs update are not ordered with respect to each other, so
	 * the two are correlated by time rather than by sequence: a diff picks up an attribution that
	 * arrived within the window below, and is treated as somebody else's work if there is none.
	 */
	const noteOrderAttributionRef = React.useRef<{ byUserId: string | null; at: number } | null>(null);
	/**
	 * When the user last did something in THIS tab that a placement reconcile would carry out -
	 * accepting a share, or leaving a note.
	 *
	 * The accepting device reconciles through exactly the same code path as every other device the
	 * user has open, so the only thing that distinguishes it is that somebody pressed a button
	 * here. Without this, the note appeared instantly on all of them.
	 */
	const userInitiatedPlacementChangeAtRef = React.useRef<number | null>(null);
	/**
	 * Whether the grid has finished its first paint.
	 *
	 * Load-bearing: during startup the note order goes from empty to full, which would otherwise
	 * register every note in the workspace as a new arrival and withhold the entire grid. Startup
	 * changes are merged silently - the splash is already covering that wait.
	 */
	const pendingChangesArmedRef = React.useRef(false);
	/**
	 * What the splash is waiting for, so it can say so.
	 *
	 * Two stages, because the denominator does not exist at first: until the notes registry has
	 * synced we do not know how many notes there are, so progress can only be a spinner. Once it
	 * has, `totalOrdered` is the denominator and `pending` is what is left.
	 */
	const [startupSyncStatus, setStartupSyncStatus] = React.useState<{
		pending: number;
		/** Notes whose real content has arrived. The only number the splash should count off. */
		loaded: number;
		totalOrdered: number;
		registrySynced: boolean;
		digestShellCount: number;
		connectionState: string;
	}>({ pending: 0, loaded: 0, totalOrdered: 0, registrySynced: false, digestShellCount: 0, connectionState: '' });
	/**
	 * Set when startup has made NO forward progress for a while - not when a fixed budget elapses.
	 *
	 * It used to be a flat 8s timer saying "your connection looks slow", which fired on every cold
	 * boot: opening 54 note sockets takes 13-20s at the measured 2.5-4.3 handshakes/second, so the
	 * app was blaming the user's network for its own socket pacing. Reported from a gigabit wired
	 * connection, which is exactly the case that proves the message was never about the connection.
	 */
	const [startupLooksSlow, setStartupLooksSlow] = React.useState(false);
	const [importCompletedNotification, setImportCompletedNotification] = React.useState<{ count: number } | null>(null);
	const [failedLinkNotifications, setFailedLinkNotifications] = React.useState<FailedNoteLinkRecord[]>([]);
	// Tracks failed-link notification IDs the user has explicitly dismissed so
	// they don't re-appear on the next refreshNoteShareState call. Stored per
	// user in localStorage as an offline/cache fallback, and mirrored to the
	// server-backed user preferences row for cross-device persistence.
	const dismissedFailedLinkIdsRef = React.useRef<Set<string>>(new Set());
	// (Share-invitation dismissal used to be tracked here. The bell lists only PENDING
	// invitations now, and a pending invitation is answered — not dismissed — so there is
	// nothing left to hide. UserPreference.dismissedShareInvitationIds still exists in the
	// schema and may hold old ids; nothing reads it.)
	React.useEffect(() => {
		if (!authUserId || typeof window === 'undefined') {
			dismissedFailedLinkIdsRef.current = new Set();
			return;
		}
		const next = new Set<string>();
		try {
			const scopedRaw = window.localStorage.getItem(`freemannotes.dismissedFailedLinks.v2:${authUserId}`);
			if (scopedRaw) {
				const parsed = JSON.parse(scopedRaw) as unknown;
				if (Array.isArray(parsed)) {
					for (const value of parsed) {
						if (typeof value === 'string' && value) next.add(value);
					}
				}
			}
			const legacyRaw = window.localStorage.getItem('freemannotes.dismissedFailedLinks.v1');
			if (legacyRaw) {
				const parsed = JSON.parse(legacyRaw) as unknown;
				if (Array.isArray(parsed)) {
					for (const value of parsed) {
						if (typeof value === 'string' && value) next.add(value);
					}
				}
				window.localStorage.removeItem('freemannotes.dismissedFailedLinks.v1');
			}
			window.localStorage.setItem(`freemannotes.dismissedFailedLinks.v2:${authUserId}`, JSON.stringify([...next]));
		} catch {
			// Best effort only.
		}
		dismissedFailedLinkIdsRef.current = next;
	}, [authUserId]);
	const [collaborationRefreshToken, setCollaborationRefreshToken] = React.useState(0);
	const [inboxRefreshToken, setInboxRefreshToken] = React.useState(0);
	const [collaboratorModalState, setCollaboratorModalState] = React.useState<CollaboratorModalState | null>(_restoredOverlay?.collaboratorModalState ?? null);
	// Set when the note currently open in the editor becomes inaccessible out from under
	// the user (owner revoked access, or its workspace was deleted) — see the guard effect
	// that sets it, further down. Deliberately NOT torn down automatically: the editor
	// just vanishing mid-edit is a confusing, "did I lose my work?" moment. Instead this
	// drives a blocking overlay explaining what happened; the editor only actually closes
	// once the user acknowledges it (handleAcknowledgeNoteAccessLost).
	const [noteAccessLostState, setNoteAccessLostState] = React.useState<{ noteId: string } | null>(null);
	const [noteImageModalState, setNoteImageModalState] = React.useState<NoteImageModalState | null>(() => {
		try {
			const raw = sessionStorage.getItem('__freemannotes_imageModal');
			if (raw) return JSON.parse(raw) as NoteImageModalState;
		} catch { /* */ }
		return null;
	});
	React.useEffect(() => {
		try {
			if (noteImageModalState) {
				sessionStorage.setItem('__freemannotes_imageModal', JSON.stringify(noteImageModalState));
				return;
			}
			sessionStorage.removeItem('__freemannotes_imageModal');
		} catch {
			// Best effort only.
		}
	}, [noteImageModalState]);
	const [noteAttachmentBrowserState, setNoteAttachmentBrowserState] = React.useState<NoteAttachmentBrowserState | null>(_restoredOverlay?.noteAttachmentBrowserState ?? null);
	// The currently selected note in the grid/editor area.
	const [selectedNoteId, setSelectedNoteId] = React.useState<string | null>(_restoredOverlay?.selectedNoteId ?? null);

	// Hold the open note's connection for as long as it is open.
	//
	// Everything else earns a socket by being on screen or recently used, both of
	// which expire. An editor session does not: it can sit open for an hour, and
	// having its connection quietly time out from under the person typing would be
	// the single worst regression available here. A drawing opens through this same
	// editor, so it is covered by the same id.
	React.useEffect(() => {
		manager.setPinnedRoom(selectedNoteId);
	}, [manager, selectedNoteId]);
	const selectedNoteIdRef = React.useRef(selectedNoteId);
	const [pendingMentionScrollNodeId, setPendingMentionScrollNodeId] = React.useState<string | null>(null);
	selectedNoteIdRef.current = selectedNoteId;
	/** The open note's room, for the metadata socket's handlers. Filled in further down, once it's known. */
	const openNoteDocIdRef = React.useRef('');
	// The document currently open in a viewer on top of the note, if any. A ref rather than
	// state because the only readers are the session-restore writes, which run from event
	// handlers and must not drag a re-render along with them.
	const openDocumentIdRef = React.useRef<string | null>(null);
	/**
	 * Notes an inbox card points at that turned out to be permanently gone. The inbox opens a card
	 * from local data immediately and confirms with the server afterwards, so "this note no longer
	 * exists" arrives after the click rather than during it — this is how that answer gets back to
	 * the card. Session-scoped on purpose: the card itself is never removed (the record of a mention
	 * stays true after the note dies), it just stops pretending it can be opened.
	 */
	const [unavailableNoteIds, setUnavailableNoteIds] = React.useState<ReadonlySet<string>>(NO_NOTE_IDS);
	const unavailableNoteIdsRef = React.useRef(unavailableNoteIds);
	unavailableNoteIdsRef.current = unavailableNoteIds;
	const markNoteUnavailable = React.useCallback((noteId: string): void => {
		setUnavailableNoteIds((current) => (current.has(noteId) ? current : new Set(current).add(noteId)));
	}, []);
	// A document the restore effect wants reopened once its note's panel has loaded.
	//
	// Bound to the note it belongs to, which it wasn't originally — and that leaked badly. The
	// panel only cleared this when it actually FOUND the document in its list, so a note with no
	// documents, a list that hadn't loaded yet, or simply navigating away left it set forever.
	// NoteEditor force-opens its media dock whenever it sees this, so every note opened afterwards
	// came up with the dock open and the editor dimmed behind it. Now it only ever applies to the
	// note it was recorded for, and the moment the selection moves on it clears itself.
	const [restoreDocumentRequest, setRestoreDocumentRequest] = React.useState<{ noteId: string; documentId: string } | null>(null);
	const clearRestoreDocumentId = React.useCallback((): void => setRestoreDocumentRequest(null), []);
	React.useEffect(() => {
		if (!restoreDocumentRequest) return;
		if (selectedNoteId !== restoreDocumentRequest.noteId) setRestoreDocumentRequest(null);
	}, [restoreDocumentRequest, selectedNoteId]);
	const restoreDocumentId = restoreDocumentRequest && selectedNoteId === restoreDocumentRequest.noteId
		? restoreDocumentRequest.documentId
		: null;
	// Note-link navigation history for the current editor session. Index 0 = root note opened
	// from a grid/inbox/search; each subsequent entry is a note followed via an inline chip.
	// On mobile, each entry corresponds to a browser history push so system Back unwinds the
	// chain. On desktop we track it in state and expose explicit back/forward controls.
	const [noteNavHistory, setNoteNavHistory] = React.useState<string[]>(_restoredOverlay?.noteNavHistory ?? []);
	// Forward stack for desktop (not persisted in browser history; cleared on any root navigation or new link).
	const [noteNavForwardStack, setNoteNavForwardStack] = React.useState<string[]>([]);
	const noteNavForwardStackRef = React.useRef<string[]>([]);
	noteNavForwardStackRef.current = noteNavForwardStack;
	// Clear the pending mention scroll whenever the editor closes, regardless of
	// how it closes (back button, swipe, explicit close). Without this, the scroll
	// nodeId persists through the popstate path (applyOverlaySnapshot) and pulses
	// the chip again the next time any note is opened.
	React.useEffect(() => {
		if (selectedNoteId === null) setPendingMentionScrollNodeId(null);
	}, [selectedNoteId]);
	// Has the restore effect further down had its one shot yet? Declared up here because this
	// tracking effect runs first on mount and would otherwise wipe the very entry restore is
	// about to read — which is exactly what it did, silently, from the day it was written:
	// selectedNoteId is null on a cold boot, so this fired setSessionRestoreNote(null, …),
	// localStorage.removeItem ran, and the restore effect 1600 lines below always read an empty
	// key. Session restore has never once worked. Effects run in declaration order; that's the
	// whole bug.
	const sessionRestoreAttemptedRef = React.useRef(false);
	// Mirror the open note to localStorage so it can be restored if the OS kills the PWA process.
	React.useEffect(() => {
		if (!sessionRestoreAttemptedRef.current) return;
		setSessionRestoreNote(selectedNoteId, authWorkspaceId, openDocumentIdRef.current);
	}, [selectedNoteId, authWorkspaceId]);
	// Loaded Y.Doc for the selected note.
	const [openDoc, setOpenDoc] = React.useState<Y.Doc | null>(null);
	const [openDocId, setOpenDocId] = React.useState<string | null>(null);
	const pendingNewNoteIdsRef = React.useRef<Set<string>>(new Set());
	const [pendingNewNotesRevision, setPendingNewNotesRevision] = React.useState(0);
	const markPendingNewNotesChanged = React.useCallback((): void => {
		setPendingNewNotesRevision((value) => value + 1);
	}, []);
	const pendingNewNoteCleanupIdsRef = React.useRef<Set<string>>(new Set());
	const pendingAttachedDrawingParentsRef = React.useRef<Map<string, string>>(new Map());
	// New attached drawings whose history entry sits directly on their note's own entry, so closing
	// one steps back to the note instead of putting a second copy of it in history (createAttachedDrawing).
	const attachedDrawingsOverNoteEntryRef = React.useRef<Set<string>>(new Set());
	// Tracks the note currently being created as a draft — kept hidden from the grid
	// and bubble view until finalization (saved = visible, discarded = never shown).
	const [draftNoteId, setDraftNoteId] = React.useState<string | null>(null);
	const pendingNewNoteCollectionSeedRef = React.useRef<Map<string, { collectionId: string; label: string }>>(new Map());
	const previousSelectedNoteIdRef = React.useRef<string | null>(null);
	const deviceId = startupHydration.deviceId;
	// Checks between two of your devices: an encrypted workspace's keys for a device that has none, and
	// answering such a request here (components/Encryption/useDeviceChecks.tsx). Two callbacks are
	// defined further down and reach it through refs.
	const openWorkspaceFromDeviceCheckRef = React.useRef<(workspaceId: string) => void>(() => undefined);
	const signOutOthersFromDeviceCheckRef = React.useRef<() => Promise<boolean>>(async () => false);
	const openAccountFromDeviceCheckRef = React.useRef<() => void>(() => undefined);
	const deleteWorkspaceFromDeviceCheckRef = React.useRef<{ before: (workspaceId: string) => void; after: (workspaceId: string, next: string | null) => void }>({
		before: () => undefined,
		after: () => undefined,
	});
	const encryptedWorkspaceChoices = React.useMemo(
		() => sidebarWorkspaces.filter((workspace) => workspace.encrypted).map((workspace) => ({ id: workspace.id, name: workspace.name || '' })),
		[sidebarWorkspaces],
	);
	const encryptedWorkspaceIds = React.useMemo(() => encryptedWorkspaceChoices.map((workspace) => workspace.id), [encryptedWorkspaceChoices]);
	const encryptedWorkspaceNames = React.useMemo(
		() => Object.fromEntries(encryptedWorkspaceChoices.map((workspace) => [workspace.id.toLowerCase(), workspace.name])),
		[encryptedWorkspaceChoices],
	);
	const deviceChecks = useDeviceChecks({
		t,
		userId: authUserId,
		appDeviceId: deviceId,
		online: !authOfflineMode && connection.state !== 'offline',
		encryptedWorkspaces: encryptedWorkspaceChoices,
		lockedWorkspaceOpen: Boolean(activeEncryptedWorkspaceName),
		encryptedWorkspaceOnScreen: activeEncryptedWorkspaceName !== null ? authWorkspaceId : null,
		onKeysArrived: () => {
			// Rooms that were waiting for a key get another go.
			if (authUserId) manager.setEncryptedRoomKeyResolver(createRoomKeyResolver(deviceKeyStore(), authUserId, createBecomeDeviceApi()));
			// And the queue: a set-up over keys this device made offline, which lost to another device's,
			// carries the workspaces made under them over, and they're sent now rather than at the next reconnect.
			void syncPendingWorkspaceMutationsRef.current().catch(() => undefined);
		},
		onCarriedOver: (workspaceIds) => {
			const names = workspaceIds.map((id) => encryptedWorkspaceChoices.find((workspace) => workspace.id === id)?.name || t('workspace.unnamed'));
			showBriefDialog(t(names.length > 1 ? 'encryptionPrefs.carriedOverMany' : 'encryptionPrefs.carriedOver').split('{names}').join(listNames(names)), 12000);
		},
		onOpenWorkspace: (workspaceId) => openWorkspaceFromDeviceCheckRef.current(workspaceId),
		onSignOutOthers: () => signOutOthersFromDeviceCheckRef.current(),
		onOpenAccount: () => openAccountFromDeviceCheckRef.current(),
		onBeforeWorkspaceDelete: (workspaceId) => deleteWorkspaceFromDeviceCheckRef.current.before(workspaceId),
		onWorkspaceDeleted: (workspaceId, next) => deleteWorkspaceFromDeviceCheckRef.current.after(workspaceId, next),
	});
	// No keys here at all, or keys from before a phrase changed elsewhere and this workspace made since.
	// Or keys this device made itself offline that lost to another device's, and this workspace isn't one made under them.
	// Or Start over locked it: then on every device, whatever keys it holds (the relay drops edits to it).
	const encryptedWorkspaceLockedHere = Boolean(activeEncryptedWorkspaceName) && (deviceChecks.keysHere === false || deviceChecks.outOfDateHere || deviceChecks.supersededHere || deviceChecks.archivedHere !== null);
	// Waiting to be checked in (plan decision 66): the panel and the check take the grid's place (usePersonChecks.tsx).
	const maybeLetInRef = React.useRef<() => void>(() => undefined);
	const activeWaiting = sidebarWorkspaces.find((workspace) => workspace.id === authWorkspaceId && workspace.waitingForCheck) ?? null;
	const personChecks = usePersonChecks({
		t,
		userId: authUserId,
		appDeviceId: deviceId,
		online: !authOfflineMode && connection.state !== 'offline',
		waiting: activeWaiting ? { id: activeWaiting.id, name: activeWaiting.name, ownerUserId: activeWaiting.ownerUserId, ownerName: activeWaiting.ownerName ?? null } : null,
		keysHere: deviceChecks.keysHere,
		onMaybeLetIn: () => maybeLetInRef.current(),
		onCheckScreenOpen: () => setIsShareNotificationsOpen(false),
	});
	// The server says this device was removed, but no device of the person's signed it, so the keys
	// stayed (decision 55). Preferences > Encryption keeps saying so; this says it once a session too.
	const unsignedRemovalHere = deviceChecks.unsignedRemoval;
	React.useEffect(() => {
		if (!unsignedRemovalHere || !authUserId) return;
		const noticeKey = `freemannotes.unsignedRemovalNotice.v1:${authUserId}`;
		try {
			if (sessionStorage.getItem(noticeKey)) return;
			sessionStorage.setItem(noticeKey, '1');
		} catch {
			return;
		}
		showBriefDialog(t('encryptionPrefs.unsignedRemoval'), 9000);
	}, [unsignedRemovalHere, authUserId, showBriefDialog, t]);
	const refreshDeviceRequests = deviceChecks.refreshRequests;
	React.useEffect(() => {
		if (isShareNotificationsOpen) refreshDeviceRequests();
	}, [isShareNotificationsOpen, refreshDeviceRequests]);
	const authStatusRef = React.useRef(authStatus);
	authStatusRef.current = authStatus;
	const gridReadyRef = React.useRef(gridReady);
	gridReadyRef.current = gridReady;
	const splashGoneRef = React.useRef(splashGone);
	splashGoneRef.current = splashGone;
	const isGlobalAdmin = authUserRole === 'ADMIN';
	// Your own name and email for the Preferences → User panel. The identity cache is
	// written from /api/auth/me and persisted to localStorage, so this survives offline.
	// Keyed on isUserOpen as well as the user id so reopening the panel re-reads a value
	// an admin may have changed since, without needing a reload.
	const authIdentity = React.useMemo(
		() => (authUserId ? resolveKnownUserById(authUserId) : null),
		[authUserId, isUserOpen]
	);
	const isUserManagementOffline = authOfflineMode || connection.state === 'offline' || (typeof navigator !== 'undefined' && navigator.onLine === false);
	const cachedDeviceAppearancePrefs = React.useMemo(
		() => {
			if (startupHydration.deviceAppearance && startupHydration.userId === authUserId) {
				return startupHydration.deviceAppearance;
			}
			return readCachedDeviceAppearancePreferences(deviceId, authUserId);
		},
		[authUserId, deviceId, startupHydration.deviceAppearance, startupHydration.userId]
	);
	const [themeId, setThemeId] = React.useState<ThemeId>(() => getStoredThemeIdForUser(cachedAuth?.userId ?? null));
	// Bumped when "Your theme" is saved again while it's already the theme: the id doesn't change, but
	// its colours (and whether it's light) did, so whatever reads them has to look again.
	const [themeRevision, setThemeRevision] = React.useState(0);
	const handleThemeChange = React.useCallback((nextThemeId: ThemeId) => {
		setThemeId(nextThemeId);
		setThemeRevision((revision) => revision + 1);
	}, []);
	const [noteCardFontScalePref, setNoteCardFontScalePref] = React.useState(
		() => cachedDeviceAppearancePrefs?.noteCardFontScale ?? getDefaultNoteCardFontScale()
	);
	const [noteEditorFontScalePref, setNoteEditorFontScalePref] = React.useState(
		() => cachedDeviceAppearancePrefs?.noteEditorFontScale ?? getDefaultNoteEditorFontScale()
	);
	const [editorToolbarModePref, setEditorToolbarModePref] = React.useState<EditorToolbarMode>(
		() => normalizeEditorToolbarMode(
			cachedDeviceAppearancePrefs?.editorToolbarMode,
			// One-off synchronous check for the initial default only — isCoarsePointer
			// (the reactive hook) isn't declared until later in this component and
			// this initializer only runs once, at mount.
			typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
		)
	);
	const [noteCardMaxHeightPref, setNoteCardMaxHeightPref] = React.useState(
		() => cachedDeviceAppearancePrefs?.noteCardMaxHeightPx ?? getDefaultNoteCardMaxHeightPx()
	);
	const [noteCardBannerTitlePositionPref, setNoteCardBannerTitlePositionPref] = React.useState<NoteCardBannerTitlePosition>(
		() => normalizeNoteCardBannerTitlePosition(cachedDeviceAppearancePrefs?.noteCardBannerTitlePosition)
	);
	const [trashDeleteAfterDaysPref, setTrashDeleteAfterDaysPref] = React.useState<number | null>(30);
	const [checklistShowCompletedPref, setChecklistShowCompletedPref] = React.useState(
		() => cachedDeviceAppearancePrefs?.checklistShowCompleted ?? false
	);
	const [quickDeleteChecklistPref, setQuickDeleteChecklistPref] = React.useState(
		() => cachedDeviceAppearancePrefs?.quickDeleteChecklist ?? false
	);
	const [showMarkdownTogglePref, setShowMarkdownTogglePref] = React.useState(
		() => cachedDeviceAppearancePrefs?.showMarkdownToggle ?? false
	);
	const [noteCardClickOpensPref, setNoteCardClickOpensPref] = React.useState(
		() => cachedDeviceAppearancePrefs?.noteCardClickOpens ?? true
	);
	const [noteCardCheckboxInteractionsPref, setNoteCardCheckboxInteractionsPref] = React.useState(
		() => cachedDeviceAppearancePrefs?.noteCardCheckboxInteractions ?? cachedDeviceAppearancePrefs?.noteCardClickOpens ?? true
	);
	const [noteCardLinkInteractionsPref, setNoteCardLinkInteractionsPref] = React.useState(
		() => cachedDeviceAppearancePrefs?.noteCardLinkInteractions ?? cachedDeviceAppearancePrefs?.noteCardClickOpens ?? true
	);
	const [noteCardCompletedInteractionsPref, setNoteCardCompletedInteractionsPref] = React.useState(
		() => cachedDeviceAppearancePrefs?.noteCardCompletedInteractions ?? cachedDeviceAppearancePrefs?.noteCardClickOpens ?? true
	);
	const [prefsHydrationAttempted, setPrefsHydrationAttempted] = React.useState(false);
	// The part of that hydration the note grid needs: pins, card size, text size, banners. Set the
	// moment they are applied, well before the rest finishes (see the hydration effect).
	const [gridPrefsApplied, setGridPrefsApplied] = React.useState(false);
	// When auth bootstrap already fetched server preferences to apply theme early,
	// reuse that payload during normal preference hydration so we do not refetch and
	// accidentally make the first visible theme correction happen after notes render.
	const prefetchedAuthPreferencesRef = React.useRef<UserDevicePreferences | null>(null);
	// Per-user workspace bubble color overrides: { [workspaceId]: NoteColorToken }.
	// Loaded from /api/user/preferences on auth, saved back on each change.
	const [bubbleWorkspaceColorOverrides, setBubbleWorkspaceColorOverrides] = React.useState<Record<string, string>>({});
	// Which workspace's color picker popover is open in the sidebar legend.
	const [bubbleColorPickerWorkspaceId, setBubbleColorPickerWorkspaceId] = React.useState<string | null>(null);
	// Viewport-relative rect of the swatch button that opened the color picker.
	const [bubbleColorPickerAnchorRect, setBubbleColorPickerAnchorRect] = React.useState<DOMRect | null>(null);
	// Cross-workspace note opened from bubble view without switching active workspace.
	const [crossWorkspaceNote, setCrossWorkspaceNote] = React.useState<{ noteId: string; workspaceId: string; workspaceName: string } | null>(_restoredOverlay?.crossWorkspaceNote ?? null);
	// The rest of global search lives in useGlobalSearch, called after viewMode below.
	// A document opened straight from a search result, with the text that was searched for.
	const [searchDocumentView, setSearchDocumentView] = React.useState<SearchDocumentView | null>(null);
	// A picture opened straight from a search result: the note's matching pictures and which one.
	const [searchImageView, setSearchImageView] = React.useState<{ matches: readonly NoteSearchImageMatch[]; index: number; noteTitle: string; docId: string; query: string } | null>(null);
	// A note opened from a search result, and what was searched for: the editor marks the matches.
	// Forgotten as soon as a different note (or none) is open, so reopening it later is a normal open.
	const [noteFind, setNoteFind] = React.useState<{ noteId: string; query: string } | null>(null);
	React.useEffect(() => {
		setNoteFind((current) => (current && current.noteId !== selectedNoteId ? null : current));
	}, [selectedNoteId]);
	const previousMobileSearchOpenRef = React.useRef(false);
	const [noteGridCollaboratorFilter, setNoteGridCollaboratorFilter] = React.useState<NoteGridCollaboratorFilter | null>(null);
	const [workspaceCollaborators, setWorkspaceCollaborators] = React.useState<SidebarCollaboratorEntry[]>([]);
	const [workspaceCollaboratorsBusy, setWorkspaceCollaboratorsBusy] = React.useState(false);
	const [collectionsDoc, setCollectionsDoc] = React.useState<Y.Doc | null>(null);
	const [collections, setCollections] = React.useState<CollectionRecord[]>(() => [...startupHydration.collections]);
	const [labelsDoc, setLabelsDoc] = React.useState<Y.Doc | null>(null);
	const [labels, setLabels] = React.useState<LabelRecord[]>(() => [...startupHydration.labels]);
	const [activeCollectionId, setActiveCollectionId] = React.useState<string | null>(null);
	const [activeLabelIds, setActiveLabelIds] = React.useState<string[]>([]);
	const [activeReminderFilter, setActiveReminderFilter] = React.useState<ReminderFilterMode>('all');
	const [activeSortMode, setActiveSortMode] = React.useState<NoteSortMode>('manual');
	const [sortDirectionByMode, setSortDirectionByMode] = React.useState<Record<ToggleableSortMode, SortDirection>>({
		'date-created': 'desc',
		'date-updated': 'desc',
		alphabetical: 'asc',
	});
	const [activeSortGrouping, setActiveSortGrouping] = React.useState<NoteGroupingMode>('none');
	const [isCollectionManagementOpen, setIsCollectionManagementOpen] = React.useState(false);
	const [noteCollectionModalState, setNoteCollectionModalState] = React.useState<MetadataNoteModalState | null>(null);
	const [noteLabelsModalState, setNoteLabelsModalState] = React.useState<MetadataNoteModalState | null>(null);
	const [labelManagementModalState, setLabelManagementModalState] = React.useState<LabelManagementModalState | null>(null);
	const [noteReminderModalState, setNoteReminderModalState] = React.useState<ReminderNoteModalState | null>(null);
	const [isQuickReminderOpen, setIsQuickReminderOpen] = React.useState(false);
	const [noteReminderByDocId, setNoteReminderByDocId] = React.useState<Record<string, string | null>>(
		() => buildReminderLookup(startupHydration.reminderStates)
	);
	// Separate from noteReminderByDocId's reminderAt: whether the scheduler has actually
	// fired this reminder, independent of bell-notification acknowledgment. Drives the
	// note editor's overdue chip so acknowledging the bell doesn't also dismiss it — see
	// buildReminderFiredLookup for why this can't just be derived from firedReminders.
	const [noteReminderFiredByDocId, setNoteReminderFiredByDocId] = React.useState<Record<string, boolean>>(
		() => buildReminderFiredLookup(startupHydration.reminderStates)
	);
	const [pendingReminderMutationVersion, bumpPendingReminderMutationVersion] = React.useReducer((value: number) => value + 1, 0);
	const pendingReminderStorageKey = React.useMemo(
		() => `freemannotes.pendingReminderSync.v1:${authUserId ?? ''}:${deviceId}`,
		[authUserId, deviceId]
	);
	const readPendingReminderMutations = React.useCallback((): PendingReminderSync[] => {
		if (typeof window === 'undefined') return [];
		try {
			const raw = window.localStorage.getItem(pendingReminderStorageKey);
			if (!raw) return [];
			const parsed = JSON.parse(raw) as PendingReminderSync[] | null;
			if (!Array.isArray(parsed)) return [];
			return parsed.filter((entry): entry is PendingReminderSync => Boolean(entry && typeof entry === 'object' && typeof entry.docId === 'string' && typeof entry.noteId === 'string'));
		} catch {
			return [];
		}
	}, [pendingReminderStorageKey]);
	const writePendingReminderMutations = React.useCallback((entries: readonly PendingReminderSync[]): void => {
		if (typeof window === 'undefined') return;
		try {
			if (entries.length === 0) {
				window.localStorage.removeItem(pendingReminderStorageKey);
				bumpPendingReminderMutationVersion();
				return;
			}
			window.localStorage.setItem(pendingReminderStorageKey, JSON.stringify(entries));
			bumpPendingReminderMutationVersion();
		} catch {
			// best effort
		}
	}, [pendingReminderStorageKey]);
	const queuePendingReminderMutation = React.useCallback((entry: PendingReminderSync): void => {
		const existing = readPendingReminderMutations().filter((candidate) => !(candidate.docId === entry.docId && candidate.noteId === entry.noteId));
		existing.push(entry);
		writePendingReminderMutations(existing);
	}, [readPendingReminderMutations, writePendingReminderMutations]);
	const removePendingReminderMutation = React.useCallback((docId: string, noteId: string): void => {
		const next = readPendingReminderMutations().filter((candidate) => !(candidate.docId === docId && candidate.noteId === noteId));
		writePendingReminderMutations(next);
	}, [readPendingReminderMutations, writePendingReminderMutations]);
	const updateCachedReminderState = React.useCallback((entry: {
		docId: string;
		noteId: string;
		workspaceId: string;
		reminderAt: string | null;
	}): void => {
		if (!authUserId) return;
		const current = readCachedReminderStates(authUserId);
		const next = current.filter((candidate) => !(candidate.docId === entry.docId && candidate.noteId === entry.noteId));
		if (entry.reminderAt) {
			next.push({
				docId: entry.docId,
				noteId: entry.noteId,
				workspaceId: entry.workspaceId,
				reminderAt: entry.reminderAt,
				noteTitle: null,
			});
		}
		writeCachedReminderStates(authUserId, next);
	}, [authUserId]);
	const applyPendingReminderMutations = React.useCallback((base: Record<string, string | null>): Record<string, string | null> => {
		let next = base;
		for (const entry of readPendingReminderMutations()) {
			next = updateReminderLookup(next, entry.docId, entry.noteId, entry.reminderAt);
		}
		return next;
	}, [readPendingReminderMutations]);
	const applyServerReminderStates = React.useCallback((
		current: Record<string, string | null>,
		reminders: readonly NoteReminderState[],
	): Record<string, string | null> => {
		return applyPendingReminderMutations(mergeServerReminderLookup(current, buildReminderLookup(reminders)));
	}, [applyPendingReminderMutations]);
	const persistNoteReminderState = React.useCallback((entry: {
		docId: string;
		noteId: string;
		workspaceId: string;
		reminderAt: string | null;
		noteTitle?: string;
	}): void => {
		const doc = manager.peekDoc(entry.noteId);
		if (doc) setNoteReminder(doc, entry.reminderAt);
		setNoteReminderByDocId((current) => updateReminderLookup(current, entry.docId, entry.noteId, entry.reminderAt));
		// Mirrors the server: clearing a reminder deletes the row, and rescheduling
		// upserts with fired reset to false (see PUT /api/push/reminder) — either way,
		// whatever was previously firing for this note is resolved. Set optimistically
		// so the editor chip disappears immediately rather than waiting on a round trip.
		setNoteReminderFiredByDocId((current) => updateReminderFiredLookup(current, entry.docId, entry.noteId, false));
		// Mark-complete/reschedule only ever updated this lookup (feeds the editor chip,
		// grid dots, sidebar filters) — the bell badge/notification panel and the Inbox
		// reminders tab are driven by entirely separate fired/pending queries that this
		// call never touched, so completing from the editor left them stale until
		// something unrelated happened to refresh them (reported as "had to open and
		// close a few notes before it cleared"). Optimistically resolve this note out of
		// the fired set immediately, from whichever surface performed the action, and
		// let the Inbox tab (if mounted) pull the authoritative state to match.
		setFiredReminders((current) => {
			const stillFired = current.filter((reminder) => reminder.noteId !== entry.noteId);
			if (stillFired.length !== current.length) {
				setPendingReminderNotificationCount((count) => Math.max(0, count - (current.length - stillFired.length)));
			}
			return stillFired;
		});
		setInboxRefreshToken((value) => value + 1);
		updateCachedReminderState({
			docId: entry.docId,
			noteId: entry.noteId,
			workspaceId: entry.workspaceId,
			reminderAt: entry.reminderAt,
		});
		if (authStatus !== 'authed') return;
		const pendingEntry: PendingReminderSync = {
			docId: entry.docId,
			noteId: entry.noteId,
			workspaceId: entry.workspaceId,
			reminderAt: entry.reminderAt,
			// Not kept for an encrypted note: it's never sent (pushApi drops it), and this queue
			// outlives a sign-out, unlike the note itself.
			noteTitle: isEncryptedDocHere(entry.docId) ? undefined : entry.noteTitle,
			updatedAt: new Date().toISOString(),
		};
		const browserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
		if (authOfflineMode || browserOffline) {
			queuePendingReminderMutation(pendingEntry);
			return;
		}
		queuePendingReminderMutation(pendingEntry);
		void syncNoteReminder({
			deviceId,
			docId: entry.docId,
			noteId: entry.noteId,
			workspaceId: entry.workspaceId,
			reminderAt: entry.reminderAt,
			noteTitle: entry.noteTitle,
		}).then(() => {
			removePendingReminderMutation(entry.docId, entry.noteId);
		}).catch((error: unknown) => {
			// Refused for good (a note this person can't open any more): not queued for a retry.
			// The server's list below then takes the reminder off this device too.
			if (error instanceof ReminderRefusedError) removePendingReminderMutation(entry.docId, entry.noteId);
			void fetchNoteReminderStates()
				.then((data) => {
					writeCachedReminderStates(authUserId ?? '', data.reminders);
					setNoteReminderByDocId((current) => applyServerReminderStates(current, data.reminders));
					setNoteReminderFiredByDocId(buildReminderFiredLookup(data.reminders));
				})
				.catch(() => undefined);
		});
	}, [applyPendingReminderMutations, applyServerReminderStates, authOfflineMode, authStatus, authUserId, deviceId, manager, queuePendingReminderMutation, removePendingReminderMutation, updateCachedReminderState, setFiredReminders, setPendingReminderNotificationCount, setInboxRefreshToken, setNoteReminderFiredByDocId]);
	const flushPendingReminderMutations = React.useCallback(async (): Promise<void> => {
		if (authStatus !== 'authed' || authOfflineMode) return;
		if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
		const pending = readPendingReminderMutations();
		if (pending.length === 0) return;
		const remaining: PendingReminderSync[] = [];
		for (let index = 0; index < pending.length; index += 1) {
			const entry = pending[index];
			try {
				await syncNoteReminder({
					deviceId,
					docId: entry.docId,
					noteId: entry.noteId,
					workspaceId: entry.workspaceId,
					reminderAt: entry.reminderAt,
					noteTitle: entry.noteTitle,
				});
			} catch (error) {
				// Refused for good: dropped, and the rest go on. Anything else (offline, a timeout,
				// the server down) keeps this one and everything after it for the next try, in order.
				if (error instanceof ReminderRefusedError) continue;
				remaining.push(...pending.slice(index));
				break;
			}
		}
		writePendingReminderMutations(remaining);
		const data = await fetchNoteReminderStates().catch(() => null);
		if (data) {
			writeCachedReminderStates(authUserId ?? '', data.reminders);
			setNoteReminderByDocId((current) => applyServerReminderStates(current, data.reminders));
			setNoteReminderFiredByDocId(buildReminderFiredLookup(data.reminders));
		}
	}, [applyPendingReminderMutations, applyServerReminderStates, authOfflineMode, authStatus, authUserId, deviceId, readPendingReminderMutations, writePendingReminderMutations]);
	const [moveNoteModalState, setMoveNoteModalState] = React.useState<MoveNoteModalState | null>(null);
	const [moveNoteBusy, setMoveNoteBusy] = React.useState(false);
	const [moveNoteError, setMoveNoteError] = React.useState<string | null>(null);
	const [emptyTrashBusy, setEmptyTrashBusy] = React.useState(false);
	const [isMobileSearchOpen, setIsMobileSearchOpen] = React.useState(_restoredOverlay?.isMobileSearchOpen ?? false);
	const [isFabOpen, setIsFabOpen] = React.useState(_restoredOverlay?.isFabOpen ?? false);
	// For the sidebar's edge-swipe gesture, which lives in a long-lived listener: an open FAB menu
	// owns the screen, so a swipe from the edge must not slide the sidebar in over it.
	const isFabOpenRef = React.useRef(isFabOpen);
	isFabOpenRef.current = isFabOpen;
	// Lives here rather than in NoteGrid (where the picker itself lives) purely so
	// isFabBlockedByOverlay below can see it. Deliberately NOT part of the overlay history
	// snapshot: the picker manages its own {__noteBannerPicker} dismiss-layer entry, and this is
	// only a mirror of whether it's currently mounted.
	const [isNoteBannerPickerOpen, setIsNoteBannerPickerOpen] = React.useState(false);
	const [viewMode, setViewMode] = React.useState<ViewMode>(() => loadViewMode());
	// Here rather than with the other state: it needs viewMode and the auth/workspace values
	// above it, and the view-switch logging effect just below already reads its query.
	const globalSearch = useGlobalSearch({
		authStatus,
		authOfflineMode,
		viewMode,
		sidebarView,
		manager,
		authUserId,
		authWorkspaceId,
		activeWorkspaceName,
		collections,
		labels,
		sharedPlacements,
	});
	const { searchQuery, setSearchQuery, deferredSearchQuery, hasGlobalSearchResults, clearSearch, clearSearchAfterOpening } = globalSearch;
	const [viewTransitionTraceId, setViewTransitionTraceId] = React.useState<string | null>(null);
	const [isViewModePickerOpen, setIsViewModePickerOpen] = React.useState(false);
	const [bubbleZoom, setBubbleZoom] = React.useState(() => loadBubbleZoom());
	const inboxIconSrc = isLightTheme(themeId) ? '/icons/inbox-light.png' : '/icons/inbox-dark.png';
	const viewModeOptions = React.useMemo(
		() => [
			{ mode: 'inbox' as ViewMode, icon: faInbox, imgSrc: inboxIconSrc, label: t('app.viewInbox') },
			// maskSrc, not imgSrc: these buttons recolour to the accent on hover and when
			// selected, and an <img> cannot follow `color`. Drawn as a mask over currentColor
			// instead, so a replacement asset inherits every state for free and needs no
			// light/dark pair. See public/icons/README-view-icons.md for the shape of the file.
			{ mode: 'card' as ViewMode, icon: faGrip, maskSrc: '/icons/view-card.svg', label: t('app.viewCard') },
			{ mode: 'list' as ViewMode, icon: faBars, label: t('app.viewList') },
			{ mode: 'strip' as ViewMode, icon: faBarsStaggered, maskSrc: '/icons/view-detailed.svg', label: t('app.viewDetailedList') },
			{ mode: 'bubble' as ViewMode, icon: faCircleDot, label: t('app.viewBubble') },
		],
		[inboxIconSrc, t]
	);
	const selectedViewModeOption = React.useMemo(() => {
		for (const option of viewModeOptions) {
			if (option.mode === viewMode) return option;
		}
		return { mode: 'card' as ViewMode, icon: faGrip, label: t('app.viewCard') };
	}, [t, viewMode, viewModeOptions]);
	/**
	 * The glyph for one view-mode entry, wherever it appears — the picker list and both trigger
	 * buttons. Written once because it was already duplicated across the triggers, and adding a
	 * third case there meant the trigger would go on showing the Font Awesome icon for a mode
	 * whose picker entry had been given a custom one.
	 *
	 * maskSrc wins over imgSrc: a mask inherits the button's colour through every hover and
	 * selected state, which an <img> cannot.
	 */
	const renderViewModeOptionIcon = (option: { icon: IconDefinition; imgSrc?: string; maskSrc?: string }): React.ReactNode => {
		if (option.maskSrc) {
			return (
				<span
					className="app-view-mode-mask-icon"
					aria-hidden="true"
					style={{
						WebkitMaskImage: `url("${option.maskSrc}")`,
						maskImage: `url("${option.maskSrc}")`,
					}}
				/>
			);
		}
		if (option.imgSrc) {
			return <img src={option.imgSrc} alt="" aria-hidden="true" style={{ width: 18, height: 18, objectFit: 'contain' }} />;
		}
		return <FontAwesomeIcon icon={option.icon} />;
	};
	const listScrollAnchorRef = React.useRef<ListScrollAnchor | null>(null);
	const [listScrollAnchor, setListScrollAnchor] = React.useState<ListScrollAnchor | null>(null);
	const clearListScrollAnchor = React.useCallback(() => {
		listScrollAnchorRef.current = null;
		setListScrollAnchor(null);
	}, []);
	// Tracks the last content view mode (non-inbox, non-bubble) so sidebar nav can return to it.
	const lastContentViewModeRef = React.useRef<ViewMode>(
		viewMode !== 'inbox' && viewMode !== 'bubble' ? viewMode : 'card'
	);
	React.useEffect(() => {
		if (viewMode !== 'inbox' && viewMode !== 'bubble') {
			lastContentViewModeRef.current = viewMode;
		}
	}, [viewMode]);

	const selectViewMode = React.useCallback((nextMode: ViewMode) => {
		const prevMode = viewMode;
		const isListVariantSwap = (prevMode === 'list' || prevMode === 'strip')
			&& (nextMode === 'list' || nextMode === 'strip')
			&& prevMode !== nextMode;
		const anchor = isListVariantSwap ? captureTopVisibleListScrollAnchor() : null;
		listScrollAnchorRef.current = anchor;
		setListScrollAnchor(anchor);
		// Inbox and Bubble replace the main content area outright rather than just
		// changing how notes are displayed, but WorkspaceImagesGallery renders as
		// an independent sibling (unlike Trash/Archive, which are just filters
		// inside NoteGrid, already hidden along with the grid in these modes).
		// Leaving sidebarView on 'images' either overlaps it with the new view or
		// silently blocks the new view from ever appearing, depending on render
		// order — reset back to Notes so the switch actually takes effect.
		if ((nextMode === 'inbox' || nextMode === 'bubble') && (sidebarView === 'images' || sidebarView === 'documents')) {
			setSidebarView('notes');
		}
		setViewMode(nextMode);
		saveViewMode(nextMode);
		setIsViewModePickerOpen(false);
	}, [sidebarView, viewMode]);

	React.useEffect(() => {
		saveBubbleZoom(bubbleZoom);
	}, [bubbleZoom]);
	// View switches should be cache-backed and never blocked on splash.
	const prevViewModeForSplashRef = React.useRef(viewMode);
	React.useEffect(() => {
		if (prevViewModeForSplashRef.current === viewMode) return;
		const traceId = createViewTransitionTraceId('view-mode', prevViewModeForSplashRef.current, viewMode);
		setViewTransitionTraceId(traceId);
		recordViewTransitionTrace(traceId, 'APP_VIEW_MODE_SWITCH', {
			from: prevViewModeForSplashRef.current,
			to: viewMode,
			sidebarView,
			activeWorkspaceId: authWorkspaceId ?? null,
			selectedNoteId: selectedNoteId ?? null,
			gridViewMode: viewMode === 'bubble' ? 'card' : viewMode,
			bubbleZoom,
			searchQueryLength: deferredSearchQuery.trim().length,
		});
		void logClientEvent('VIEW_SWITCH', { kind: 'view-mode', from: prevViewModeForSplashRef.current, to: viewMode });
		prevViewModeForSplashRef.current = viewMode;
	}, [authWorkspaceId, bubbleZoom, deferredSearchQuery, selectedNoteId, sidebarView, viewMode]);
	const activeGridViewMode = (viewMode === 'bubble' || viewMode === 'inbox') ? 'card' : viewMode;
	/**
	 * Is the note grid (card / list / strip) the surface currently on screen?
	 *
	 * Inbox, bubble, images and documents are all their own surfaces. Anything that only makes
	 * sense alongside note cards - the pending-changes chip above all - has to be hidden on them.
	 *
	 * Deliberately ONE definition shared with the grid wrapper's own display rule below. It was
	 * written out twice, and that is exactly how the chip ended up still showing in the inbox:
	 * a view was added to one list and not the other.
	 */
	const isNoteGridSurfaceActive = viewMode !== 'bubble'
		&& viewMode !== 'inbox'
		&& sidebarView !== 'images'
		&& sidebarView !== 'documents';
	const scrollPersistTimerRef = React.useRef<number>(0);
	const suppressWorkspaceScrollPersistUntilRef = React.useRef(0);
	const handleListScrollAnchorApplied = React.useCallback(() => {
		suppressWorkspaceScrollPersistUntilRef.current = Date.now() + 180;
		clearListScrollAnchor();
	}, [clearListScrollAnchor]);
	const previousWorkspaceScrollScopeRef = React.useRef<{ workspaceId: string | null; viewMode: typeof activeGridViewMode }>({
		workspaceId: authWorkspaceId,
		viewMode: activeGridViewMode,
	});
	React.useEffect(() => {
		if (typeof window === 'undefined') return;
		const persistScroll = (): void => {
			if (Date.now() < suppressWorkspaceScrollPersistUntilRef.current) return;
			const scope = previousWorkspaceScrollScopeRef.current;
			if (!scope.workspaceId) return;
			writeWorkspaceRenderSnapshotScroll(scope.workspaceId, scope.viewMode, window.scrollY || 0);
		};
		const onScroll = (): void => {
			if (scrollPersistTimerRef.current) {
				window.clearTimeout(scrollPersistTimerRef.current);
			}
			scrollPersistTimerRef.current = window.setTimeout(() => {
				scrollPersistTimerRef.current = 0;
				persistScroll();
			}, 160);
		};
		window.addEventListener('scroll', onScroll, { passive: true });
		return () => {
			window.removeEventListener('scroll', onScroll);
			if (scrollPersistTimerRef.current) {
				window.clearTimeout(scrollPersistTimerRef.current);
				scrollPersistTimerRef.current = 0;
			}
			persistScroll();
		};
	}, []);
	React.useEffect(() => {
		if (typeof window === 'undefined') return;
		const previous = previousWorkspaceScrollScopeRef.current;
		if (previous.workspaceId === authWorkspaceId && previous.viewMode === activeGridViewMode) return;
		if (previous.workspaceId) {
			writeWorkspaceRenderSnapshotScroll(previous.workspaceId, previous.viewMode, window.scrollY || 0);
		}
		previousWorkspaceScrollScopeRef.current = { workspaceId: authWorkspaceId, viewMode: activeGridViewMode };
		// List ↔ detailed-list switches anchor to the top-visible note instead of
		// restoring raw scrollY (row heights differ between variants).
		if (listScrollAnchorRef.current) {
			suppressWorkspaceScrollPersistUntilRef.current = Date.now() + 400;
			return;
		}
		const restoredScrollY = authWorkspaceId ? readWorkspaceRenderSnapshotScroll(authWorkspaceId, activeGridViewMode) : null;
		suppressWorkspaceScrollPersistUntilRef.current = Date.now() + 400;
		window.requestAnimationFrame(() => {
			window.requestAnimationFrame(() => {
				window.scrollTo({ left: 0, top: restoredScrollY ?? 0, behavior: 'auto' });
				suppressWorkspaceScrollPersistUntilRef.current = Date.now() + 180;
			});
		});
	}, [activeGridViewMode, authWorkspaceId]);
	const isCoarsePointer = useIsCoarsePointer();
	const isMobileLandscape = useIsMobileLandscape();
	const maxCardHeightPx = noteCardMaxHeightPref;
	const noteGridLayoutDensityKey = React.useMemo(
		() => [
			`card-${maxCardHeightPx}`,
			`cardfs-${Math.round(noteCardFontScalePref * 100)}`,
			`editorfs-${Math.round(noteEditorFontScalePref * 100)}`,
			`check-${checklistShowCompletedPref ? 1 : 0}`,
		].join(':'),
		[checklistShowCompletedPref, maxCardHeightPx, noteCardFontScalePref, noteEditorFontScalePref]
	);
	const activeWorkspaceRole = React.useMemo<WorkspaceRole | null>(() => {
		if (!authWorkspaceId) return null;
		const match = sidebarWorkspaces.find((workspace) => workspace.id === authWorkspaceId);
		return match ? normalizeWorkspaceRole(match.role) : null;
	}, [authWorkspaceId, sidebarWorkspaces]);
	const bubbleSelectedWorkspace = React.useMemo(() => {
		const targetWorkspaceId = bubbleWorkspaceSelectionId || authWorkspaceId;
		if (!targetWorkspaceId) return null;
		return sidebarWorkspaces.find((workspace) => workspace.id === targetWorkspaceId) ?? null;
	}, [authWorkspaceId, bubbleWorkspaceSelectionId, sidebarWorkspaces]);
	const bubbleSelectedWorkspaceRole = React.useMemo<WorkspaceRole | null>(() => {
		return bubbleSelectedWorkspace ? normalizeWorkspaceRole(bubbleSelectedWorkspace.role) : null;
	}, [bubbleSelectedWorkspace]);
	const canManageActiveWorkspace = canManageWorkspace(activeWorkspaceRole);
	const canEditActiveWorkspace = canEditWorkspaceContent(activeWorkspaceRole);
	const canEditBubbleSelectedWorkspace = canEditWorkspaceContent(bubbleSelectedWorkspaceRole);

	React.useEffect(() => {
		if (!authWorkspaceId) {
			setBubbleWorkspaceSelectionId(null);
			return;
		}
		setBubbleWorkspaceSelectionId((current) => {
			if (current && sidebarWorkspaces.some((workspace) => workspace.id === current)) {
				return current;
			}
			return authWorkspaceId;
		});
	}, [authWorkspaceId, sidebarWorkspaces]);

	React.useEffect(() => {
		if (viewMode !== 'bubble') return;
		if (sidebarView !== 'images' && sidebarView !== 'documents' && sidebarView !== 'trash' && sidebarView !== 'archive') return;
		setActiveSharedFolder(null);
		setSidebarView('notes');
	}, [sidebarView, viewMode]);

	React.useEffect(() => {
		if (authStatus !== 'authed' || !authWorkspaceId) {
			setCollectionsDoc(null);
			setCollections([]);
			return;
		}
		let cancelled = false;
		let unsubscribe = (): void => {};
		void (async () => {
			const doc = await getCollectionsRegistryDoc(manager);
			if (cancelled) return;
			setCollectionsDoc(doc);
			setCollections(readCollectionsFromDoc(doc));
			unsubscribe = subscribeCollections(doc, () => {
				setCollections(readCollectionsFromDoc(doc));
			});
		})();
		return () => {
			cancelled = true;
			unsubscribe();
		};
	}, [authStatus, authWorkspaceId, manager]);

	React.useEffect(() => {
		if (authStatus !== 'authed' || !authWorkspaceId) {
			setLabelsDoc(null);
			setLabels([]);
			return;
		}
		let cancelled = false;
		let unsubscribe = (): void => {};
		void (async () => {
			const doc = await getLabelsRegistryDoc(manager);
			if (cancelled) return;
			setLabelsDoc(doc);
			setLabels(readLabelsFromDoc(doc));
			unsubscribe = subscribeLabels(doc, () => {
				setLabels(readLabelsFromDoc(doc));
			});
		})();
		return () => {
			cancelled = true;
			unsubscribe();
		};
	}, [authStatus, authWorkspaceId, manager]);

	// Ask the server what this workspace's notes look like, so a device that has never seen them
	// can still draw correctly-sized cards.
	//
	// Issue 2 of the three that started the delivery rework: "I'll add 5 notes on my desktop, open
	// the app on my phone later, see 5 blank cards, and then they populate and resize." A card's
	// shape comes from the render snapshot, which is per-device localStorage - so a new device has
	// nothing to draw and falls back to estimateUnmeasuredNoteHeightPx, which HASHES THE NOTE ID
	// for a height. Deterministic noise. The card is blank and the wrong size, twice wrong.
	//
	// These shells are a render hint and live in their own store; a live doc and this device's own
	// measured snapshot both beat them. Failure is silent on purpose - this is an optimisation for
	// first paint, not something a boot should depend on.
	React.useEffect(() => {
		if (authStatus !== 'authed' || !authWorkspaceId || !deviceId) return;
		// Offline it would only fail. The cursor is left where it is, so the next online boot
		// re-reads the same window rather than skipping notes it never saw.
		if (authOfflineMode) return;
		if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
		// The server can't describe notes it can't read: an encrypted workspace's cards are drawn once
		// they decrypt here (plan section 1b), and the server refuses the request anyway.
		if (activeEncryptedWorkspaceName) return;
		// Which is only known once the open workspace is in the list. A start with nothing cached
		// (first sign-in on this device, storage cleared) has an empty list until the server answers,
		// and asked anyway, for an encrypted workspace, only to be refused. Every other start has the
		// list from the cache before the first render, so nothing waits.
		if (!activeWorkspaceListed) return;
		let cancelled = false;
		void (async () => {
			const result = await seedWorkspaceDigest({ workspaceId: authWorkspaceId, deviceId });
			if (cancelled) return;
			if (result.added > 0 || result.updated > 0) {
				void logClientEvent('NOTE_DIGEST_SEEDED', {
					workspaceId: authWorkspaceId,
					fetched: result.fetched,
					added: result.added,
					updated: result.updated,
				});
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [activeEncryptedWorkspaceName, activeWorkspaceListed, authOfflineMode, authStatus, authWorkspaceId, deviceId]);
	const exitBackPressRef = React.useRef({ count: 0, lastAt: 0 });
	// Guard: prevent queuing multiple history.back() calls from rapid taps.
	// Reset in the popstate handler once the navigation actually completes.
	const isNavigatingBackRef = React.useRef(false);
	// Set while "leave this view" (the X on the Documents / Images / Archive / Trash chip) steps back
	// off the view's history entries; the popstate handler carries it on. See exitSpecialSidebarView.
	const exitingSpecialViewRef = React.useRef<{ steps: number } | null>(null);
	const currentOverlaySnapshotRef = React.useRef<OverlaySnapshot>(EMPTY_OVERLAY_SNAPSHOT);
	// Populated synchronously (no network/async gap) the instant the user leaves a shared
	// note from inside its own editor. The collaborator modal's own close already pops one
	// mobile history entry; that pop's popstate is asynchronous and would otherwise land on
	// (and re-apply) the editor's own stale overlay entry for the note just left, silently
	// reopening it. The popstate handler below checks this set — same pattern as its
	// existing "don't restore an editor snapshot for an already-trashed note" guard — to
	// redirect that restoration to the grid instead, so the editor never visibly reopens
	// and no extra history entry is left behind needing a second back-press.
	const recentlyLeftSharedNoteIdsRef = React.useRef<Set<string>>(new Set());

	const getOverlaySnapshot = React.useCallback((): OverlaySnapshot => {
		return {
			sidebarView,
			editorMode,
			selectedNoteId,
			crossWorkspaceNote,
			isMobileSearchOpen,
			isPreferencesOpen,
			isAppearanceOpen,
			isUserOpen,
			isUserManagementOpen,
			isSendInviteOpen,
			isWorkspaceSwitcherOpen,
			collaboratorModalState,
			noteAttachmentBrowserState,
			isMobileSidebarOpen,
			isFabOpen,
			noteNavHistory,
		};
	}, [
		sidebarView,
		editorMode,
		selectedNoteId,
		crossWorkspaceNote,
		isMobileSearchOpen,
		isPreferencesOpen,
		isAppearanceOpen,
		isUserOpen,
		isUserManagementOpen,
		isSendInviteOpen,
		isWorkspaceSwitcherOpen,
		collaboratorModalState,
		noteAttachmentBrowserState,
		isMobileSidebarOpen,
		isFabOpen,
		noteNavHistory,
	]);

	React.useEffect(() => {
		currentOverlaySnapshotRef.current = getOverlaySnapshot();
	}, [getOverlaySnapshot]);

	const applyOverlaySnapshot = React.useCallback((snapshot: OverlaySnapshot) => {
		setSidebarView(snapshot.sidebarView);
		setEditorMode(snapshot.editorMode);
		setSelectedNoteId(snapshot.selectedNoteId);
		setCrossWorkspaceNote(snapshot.crossWorkspaceNote);
		setIsMobileSearchOpen(snapshot.isMobileSearchOpen);
		setIsPreferencesOpen(snapshot.isPreferencesOpen);
		setIsAppearanceOpen(snapshot.isAppearanceOpen);
		setIsUserOpen(snapshot.isUserOpen);
		setIsUserManagementOpen(snapshot.isUserManagementOpen);
		setIsSendInviteOpen(snapshot.isSendInviteOpen);
		setIsWorkspaceSwitcherOpen(snapshot.isWorkspaceSwitcherOpen);
		setCollaboratorModalState(snapshot.collaboratorModalState);
		setNoteAttachmentBrowserState(snapshot.noteAttachmentBrowserState);
		setIsMobileSidebarOpen(snapshot.isMobileSidebarOpen);
		setMobileSidebarProgress(snapshot.isMobileSidebarOpen ? 1 : 0);
		setIsMobileSidebarDragging(false);
		setIsFabOpen(snapshot.isFabOpen);
		setNoteNavHistory(snapshot.noteNavHistory ?? []);
		// Keep sessionStorage in sync so page-kill restoration stays current.
		try { sessionStorage.setItem(SS_OVERLAY_KEY, JSON.stringify(snapshot)); } catch { /* quota */ }
	}, []);

	const commitOverlaySnapshot = React.useCallback(
		(snapshot: OverlaySnapshot, mode: 'push' | 'replace') => {
			applyOverlaySnapshot(snapshot);
			// Persist to sessionStorage so the snapshot survives Android page kills
			// even when a media-dock/image-viewer entry sits on top in history.
			try { sessionStorage.setItem(SS_OVERLAY_KEY, JSON.stringify(snapshot)); } catch { /* quota */ }
			if (!shouldUseMobileOverlayHistory(isMobileViewport) || typeof window === 'undefined') return;
			try {
				const nextState: OverlayHistoryState = {
					[OVERLAY_HISTORY_KEY]: true,
					snapshot,
					kind: 'overlay',
				};
				// Replace whichever in-app history layer is currently on top. Media-dock
				// and image-viewer entries are not overlay snapshots, but callers rely on
				// replace semantics when transitioning from those layers into an editor.
				if (mode === 'replace') {
					window.history.replaceState(nextState, '');
					return;
				}
				window.history.pushState(nextState, '');
			} catch {
				// ignore
			}
		},
		[applyOverlaySnapshot, isMobileViewport]
	);

	const replaceActiveOverlaySnapshot = React.useCallback((snapshot: OverlaySnapshot) => {
		if (shouldUseMobileOverlayHistory(isMobileViewport) && typeof window !== 'undefined' && isOverlayHistoryState(window.history.state)) {
			commitOverlaySnapshot(snapshot, 'replace');
			return;
		}
		applyOverlaySnapshot(snapshot);
	}, [applyOverlaySnapshot, commitOverlaySnapshot, isMobileViewport]);

	const goBackIfOverlayHistory = React.useCallback((): boolean => {
		if (!shouldUseMobileOverlayHistory(isMobileViewport) || typeof window === 'undefined') return false;
		if (!isOverlayHistoryState(window.history.state)) {
			recordHistoryNote(`goBack: top entry isn't ours ${describeHistoryEntry(window.history.state)}, nothing stepped back`);
			return false;
		}
		// The root guard isn't a window: it's what keeps Back inside the app. Stepping back over it
		// lands below the app and asks "Press back again to exit", which is what accepting a workspace
		// invitation from the bell did (the workspace switch closes the sidebar whether it's open or
		// not, and the sidebar wasn't). Nothing is open on top of it, so there's nothing to go back from.
		if ((window.history.state as OverlayHistoryState).kind === 'root') {
			recordHistoryNote('goBack: top entry is the root guard, nothing stepped back');
			return false;
		}
		// Prevent queuing multiple history.back() from rapid taps; the guard
		// is cleared in the popstate handler once navigation completes.
		if (isNavigatingBackRef.current) {
			recordHistoryNote('goBack: skipped, an earlier back() never landed');
			return true;
		}
		isNavigatingBackRef.current = true;
		window.history.back();
		return true;
	}, [isMobileViewport]);

	const openMobileSidebarHistoryView = React.useCallback((nextSidebarView: Extract<SidebarView, 'images' | 'documents' | 'trash' | 'archive'>) => {
		// When a special sidebar view is opened from the mobile drawer, reuse that
		// top history entry so Back returns directly to the prior notes state.
		const current = getOverlaySnapshot();
		commitOverlaySnapshot(
			{
				...current,
				sidebarView: nextSidebarView,
				isMobileSidebarOpen: false,
			},
			isMobileViewport && isMobileSidebarOpen ? 'replace' : 'push',
		);
	}, [commitOverlaySnapshot, getOverlaySnapshot, isMobileSidebarOpen, isMobileViewport]);

	const externalRouteRef = React.useRef(externalRoute);
	externalRouteRef.current = externalRoute;
	const shareRouteStateRef = React.useRef(shareRouteState);
	shareRouteStateRef.current = shareRouteState;
	const handleExitExternalRoute = React.useCallback(() => {
		clearExternalRoute();
		setExternalRoute(null);
		setInviteRouteState({ status: 'idle', message: null });
		setShareRouteState({
			status: 'idle',
			message: null,
			label: null,
			entityType: null,
			openWorkspaceId: null,
			openNoteId: null,
		});
	}, []);
	// The popstate listener is registered once, so it reads this rather than closing over a stale
	// copy of the callback.
	const handleExitExternalRouteRef = React.useRef(handleExitExternalRoute);
	handleExitExternalRouteRef.current = handleExitExternalRoute;

	const openPreferences = React.useCallback(() => {
		const current = getOverlaySnapshot();
		commitOverlaySnapshot(
			{
				...current,
				isMobileSearchOpen: false,
				isMobileSidebarOpen: false,
				isPreferencesOpen: true,
				isAppearanceOpen: false,
				isUserOpen: false,
				isUserManagementOpen: false,
				isSendInviteOpen: false,
				isWorkspaceSwitcherOpen: false,
				isFabOpen: false,
			},
			isMobileViewport && isMobileSidebarOpen ? 'replace' : 'push'
		);
	}, [commitOverlaySnapshot, getOverlaySnapshot, isMobileSidebarOpen, isMobileViewport]);

	const closePreferencesDirectly = React.useCallback(() => {
		const current = getOverlaySnapshot();
		commitOverlaySnapshot({ ...current, isPreferencesOpen: false }, 'replace');
	}, [commitOverlaySnapshot, getOverlaySnapshot]);

	const openAppearanceFromPreferences = React.useCallback(() => {
		const current = getOverlaySnapshot();
		commitOverlaySnapshot(
			{
				...current,
				isMobileSearchOpen: false,
				isPreferencesOpen: false,
				isAppearanceOpen: true,
				isUserOpen: false,
				isUserManagementOpen: false,
				isSendInviteOpen: false,
				isWorkspaceSwitcherOpen: false,
				isFabOpen: false,
			},
			'push'
		);
	}, [commitOverlaySnapshot, getOverlaySnapshot]);

	const openUserFromPreferences = React.useCallback(() => {
		const current = getOverlaySnapshot();
		setUserModalError(null);
		commitOverlaySnapshot(
			{
				...current,
				isMobileSearchOpen: false,
				isPreferencesOpen: false,
				isAppearanceOpen: false,
				isUserOpen: true,
				isUserManagementOpen: false,
				isSendInviteOpen: false,
				isWorkspaceSwitcherOpen: false,
				isFabOpen: false,
			},
			'push'
		);
	}, [commitOverlaySnapshot, getOverlaySnapshot]);
	openAccountFromDeviceCheckRef.current = openUserFromPreferences;

	const backToPreferencesFromAppearance = React.useCallback(() => {
		if (goBackIfOverlayHistory()) return;
		setIsAppearanceOpen(false);
		setIsPreferencesOpen(true);
	}, [goBackIfOverlayHistory]);

	const backToPreferencesFromUser = React.useCallback(() => {
		if (goBackIfOverlayHistory()) return;
		setIsUserOpen(false);
		setIsPreferencesOpen(true);
		setUserModalError(null);
	}, [goBackIfOverlayHistory]);

	const openUserManagementFromPreferences = React.useCallback(() => {
		if (!isGlobalAdmin || isUserManagementOffline) return;
		const current = getOverlaySnapshot();
		commitOverlaySnapshot(
			{
				...current,
				isPreferencesOpen: false,
				isUserManagementOpen: true,
				isSendInviteOpen: false,
				isFabOpen: false,
			},
			'push'
		);
	}, [commitOverlaySnapshot, getOverlaySnapshot, isGlobalAdmin, isUserManagementOffline]);

	const openSendInviteFromPreferences = React.useCallback(() => {
		if (!isGlobalAdmin) return;
		setSendInviteContext({ kind: 'registration' });
		const current = getOverlaySnapshot();
		commitOverlaySnapshot(
			{
				...current,
				isPreferencesOpen: false,
				isUserManagementOpen: false,
				isSendInviteOpen: true,
				isFabOpen: false,
			},
			'push'
		);
	}, [commitOverlaySnapshot, getOverlaySnapshot, isGlobalAdmin]);

	const openSendInviteForWorkspace = React.useCallback(
		(workspace: SidebarWorkspaceListItem) => {
			setSendInviteContext({ kind: 'workspace', workspaceId: workspace.id, workspaceName: getWorkspaceDisplayName(workspace, t) });
			const current = getOverlaySnapshot();
			commitOverlaySnapshot(
				{
					...current,
					isPreferencesOpen: false,
					isUserManagementOpen: false,
					isSendInviteOpen: true,
					isMobileSidebarOpen: false,
					isFabOpen: false,
				},
				isMobileViewport && isMobileSidebarOpen ? 'replace' : 'push'
			);
		},
			[commitOverlaySnapshot, getOverlaySnapshot, isMobileSidebarOpen, isMobileViewport, t]
	);

	React.useEffect(() => {
		if (isSendInviteOpen) return;
		setSendInviteContext(null);
	}, [isSendInviteOpen]);

	const openWorkspaceSwitcher = React.useCallback(
		(opts?: { replaceTop?: boolean }) => {
			const current = getOverlaySnapshot();
			commitOverlaySnapshot(
				{
					...current,
					isWorkspaceSwitcherOpen: true,
					isPreferencesOpen: false,
					isUserManagementOpen: false,
					isSendInviteOpen: false,
					isMobileSidebarOpen: false,
					isFabOpen: false,
				},
				opts?.replaceTop ? 'replace' : 'push'
			);
		},
		[commitOverlaySnapshot, getOverlaySnapshot]
	);

	const openShareNotifications = React.useCallback(() => {
		setIsShareNotificationsOpen(true);
	}, []);

	const openCollaboratorModalForNote = React.useCallback((noteId: string, title?: string, options?: { docId?: string; canManage?: boolean }) => {
		const placement = sharedPlacements.find((item) => item.aliasId === noteId);
		// Opening the modal only requires SOME collaborator relationship — a viewer can
		// open it too, just in its read-only "Active Collaborators" + "Leave Note" view
		// (see CollaboratorModal's own showManageSections comment). This used to require
		// EDITOR role, which meant a plain viewer had no way to reach the modal at all —
		// including no way to leave a note they no longer wanted, since leaving only ever
		// happens through this modal.
		const canOpen = typeof options?.canManage === 'boolean'
			? options.canManage
			: placement
				? true
				: canEditActiveWorkspace;
		if (!canOpen) return;
		// The `${authWorkspaceId}:${noteId}` synthesis below is only valid for an owned
		// note's real id — for a shared-placement alias with no matching placement (not
		// yet loaded, or genuinely gone) it would produce a wrong, nonexistent room
		// (`${authWorkspaceId}:shared-placement:<uuid>`) instead of correctly bailing,
		// the same mistake resolveMediaDocId's own doc comment warns against elsewhere.
		const docId = options?.docId ?? (placement ? placement.roomId : noteId.startsWith('shared-placement:') ? null : authWorkspaceId ? `${authWorkspaceId}:${noteId}` : null);
		if (!docId) return;
		const nextState: CollaboratorModalState = {
			noteId,
			docId,
			title: title || '',
		};
		const current = getOverlaySnapshot();
		commitOverlaySnapshot(
			{
				...current,
				collaboratorModalState: nextState,
				isMobileSidebarOpen: false,
				isFabOpen: false,
			},
			isMobileViewport && isMoreMenuHistoryState(typeof window !== 'undefined' ? window.history.state : null) ? 'replace' : 'push'
		);
	}, [authWorkspaceId, canEditActiveWorkspace, commitOverlaySnapshot, getOverlaySnapshot, isMobileViewport, sharedPlacements]);

	const closeCollaboratorModal = React.useCallback(() => {
		if (goBackIfOverlayHistory()) return;
		setCollaboratorModalState(null);
	}, [goBackIfOverlayHistory]);

	const handleCollaboratorAccessRemoved = React.useCallback(() => {
		closeCollaboratorModal();
		showBriefDialog(t('share.accessRemovedToast'));
	}, [closeCollaboratorModal, showBriefDialog, t]);

	// The durable removal path (refreshNoteShareState, triggered elsewhere by the
	// same server round trip via onChanged) is correct but network-bound — under a
	// degraded connection it waits on a Promise.all of 6 unrelated HTTP GETs (each
	// with an 8s timeout) before it even gets to the actual removal, which is a pure
	// local Yjs write with zero network dependency. Do that local write immediately
	// instead of waiting on the slow batch — the note should vanish from the grid the
	// instant you leave it, in any network condition. refreshNoteShareState's own
	// reconciliation still runs afterward as a no-op/self-healing fallback if this
	// ever silently fails (e.g. workspace context raced mid-flight). Shared between
	// both places a note can be left from: the Collaborators modal's own "Leave
	// Note" button, and the grid more-menu's "Move to trash" entry for shared notes
	// (see leaveSharedNoteFromMenu) — both need the exact same local cleanup once
	// the server-side revoke has been requested (or queued for offline replay).
	const finishLeavingSharedNote = React.useCallback((leftNoteAliasId: string) => {
		// Same reasoning as accepting: leaving is a deliberate act here, so the reconciliation that
		// follows it must not be announced back to the person who did it.
		userInitiatedPlacementChangeAtRef.current = Date.now();
		// Record this before any editor-close/modal-close below, which on mobile can
		// trigger an async history.back() — the popstate guard needs this set
		// populated before that popstate can possibly fire, not after. Plain
		// synchronous Set mutation, so there's no gap for it to race (see the ref's
		// own comment for the full picture).
		recentlyLeftSharedNoteIdsRef.current.add(leftNoteAliasId);
		// If the left note is the one currently open in the editor — same direct
		// state-clear shape as the "note became invalid while open" guard effect
		// elsewhere in this file.
		if (selectedNoteId === leftNoteAliasId) {
			setSelectedNoteId(null);
			setOpenDoc(null);
			setOpenDocId(null);
			setNoteImageModalState((current) => current?.noteId === leftNoteAliasId ? null : current);
			setNoteAttachmentBrowserState((current) => current?.noteId === leftNoteAliasId ? null : current);
		}
		showBriefDialog(t('share.leftNoteToast'));
		void manager.removeNoteReferences([leftNoteAliasId]).catch(() => {
			// Best-effort — refreshNoteShareState's reconciliation is the fallback.
		});
		setUserNoteColorToken(leftNoteAliasId, null);
	}, [manager, selectedNoteId, showBriefDialog, t]);

	const handleCollaboratorSelfRemoved = React.useCallback(() => {
		const leftNoteAliasId = collaboratorModalState?.noteId ?? null;
		closeCollaboratorModal();
		if (leftNoteAliasId) finishLeavingSharedNote(leftNoteAliasId);
	}, [closeCollaboratorModal, collaboratorModalState, finishLeavingSharedNote]);

	// Grid more-menu entry point for leaving a shared note — labeled "Move to
	// trash" there (see NoteGrid.tsx's onLeaveSharedNote/onTrash wiring) since a
	// recipient shouldn't need to know "leave" is the underlying mechanism to get
	// rid of a note they don't own. Mirrors CollaboratorModal.tsx's own
	// handleRemove (resolve selfCollaboratorId, revoke, fall back to queuing for
	// offline replay) without requiring that modal to be open first.
	// Returns whether the leave went ahead (false = signed out, or they said no to the
	// confirm), so a caller holding the note open knows whether to close it.
	const leaveSharedNoteFromMenu = React.useCallback((noteAliasId: string, docId: string, opts?: { alreadyAsked?: boolean }): boolean => {
		if (!authUserId) return false;
		// Leaving is one-way — only the owner can invite you back — and it's reached from
		// a menu entry that sits exactly where "Move to trash" sits on your own notes.
		// Worth one question. Every entry point (grid menu, editor menu, Bubble view's
		// cross-workspace editor) funnels through here, so this is the only place it's asked.
		// alreadyAsked: a batch trash asked once for the whole pile (core/noteBatchActions.ts).
		if (!opts?.alreadyAsked && typeof window !== 'undefined' && !window.confirm(t('share.leaveNoteConfirm'))) return false;
		void (async () => {
			try {
				const snapshot = await syncNoteShareCollaborators(authUserId, docId, { suppressError: true })
					.catch(() => null) ?? await readCachedNoteShareCollaborators(authUserId, docId).catch(() => null);
				const collaboratorId = snapshot?.selfCollaboratorId ?? null;
				if (!collaboratorId) return;
				if (!navigator.onLine) {
					await queueNoteShareCollaboratorRevokeAction({ userId: authUserId, docId, collaboratorId, collaboratorUserId: snapshot?.currentUserId ?? null });
				} else {
					try {
						await revokeNoteShareCollaborator(collaboratorId);
					} catch (err) {
						if (!isNetworkUnavailableError(err)) throw err;
						await queueNoteShareCollaboratorRevokeAction({ userId: authUserId, docId, collaboratorId, collaboratorUserId: snapshot?.currentUserId ?? null });
					}
				}
				finishLeavingSharedNote(noteAliasId);
			} catch {
				showBriefDialog(t('share.removeFailed'));
			}
		})();
		return true;
	}, [authUserId, finishLeavingSharedNote, showBriefDialog, t]);

	const openNoteImageModal = React.useCallback((noteId: string, docId: string, title?: string, noteType?: 'text' | 'checklist' | 'drawing') => {
		// Every Add image goes through here (card menu, editor, attachment window). An encrypted
		// workspace's note can't have photos yet, and saying why beats a window that can't upload.
		if (isEncryptedDocHere(docId)) {
			showBriefDialog(t('encrypt.noPhotosYet'));
			return;
		}
		setNoteImageModalState({ noteId, docId, title: title || '', noteType });
	}, [showBriefDialog, t]);

	const closeNoteImageModal = React.useCallback(() => {
		setNoteImageModalState(null);
	}, []);
	const openCollectionManagementModal = React.useCallback(() => {
		setIsCollectionManagementOpen(true);
	}, []);

	const openNoteCollectionModal = React.useCallback((noteId: string, title?: string, options?: { docId?: string; doc?: Y.Doc | null }) => {
		setNoteCollectionModalState({ noteId, docId: options?.docId, doc: options?.doc ?? null, title: title || '' });
	}, []);

	const openNoteLabelsModal = React.useCallback((noteId: string, title?: string, options?: { docId?: string; doc?: Y.Doc | null }) => {
		setNoteLabelsModalState({ noteId, docId: options?.docId, doc: options?.doc ?? null, title: title || '' });
	}, []);

	const openLabelManagementModal = React.useCallback(() => {
		setLabelManagementModalState({ title: '' });
	}, []);

	const openNoteReminderModal = React.useCallback((noteId: string, docId: string, title?: string) => {
		if (!docId) return;
		setNoteReminderModalState({ noteId, docId, title: title || '' });
	}, []);

	const openNoteAttachmentBrowser = React.useCallback((kind: NoteAttachmentBrowserKind, noteId: string, docId: string, title: string | undefined, canEdit: boolean) => {
		const scrollX = typeof window !== 'undefined' ? window.scrollX : 0;
		const scrollY = typeof window !== 'undefined' ? window.scrollY : 0;
		// The note-card media browser participates in the same overlay history stack
		// as editors and sidebars so mobile Back always peels off the top-most layer
		// before closing the underlying note or workspace UI.
		const current = getOverlaySnapshot();
		commitOverlaySnapshot(
			{
				...current,
				noteAttachmentBrowserState: { kind, noteId, docId, title: title || '', canEdit },
				isMobileSidebarOpen: false,
				isFabOpen: false,
			},
			// Opened from the more-menu ("Add Document"): the menu leaves its history entry
			// behind for child overlays to take over. Pushing on top of it would make the first
			// Back press land on that leftover entry (a dismiss layer App ignores) and leave the
			// browser open. Take it over instead, same as the menu's other child modals.
			typeof window !== 'undefined' && (window.history.state as { __moreMenu?: boolean } | null)?.__moreMenu === true
				? 'replace'
				: 'push'
		);
		if (typeof window !== 'undefined') {
			// Opening the attachment browser should not change the user's place in the
			// note grid just because focus or history state changed under the overlay.
			window.requestAnimationFrame(() => {
				window.scrollTo({ left: scrollX, top: scrollY, behavior: 'auto' });
			});
		}
	}, [commitOverlaySnapshot, getOverlaySnapshot]);

	const closeNoteAttachmentBrowser = React.useCallback(() => {
		if (goBackIfOverlayHistory()) return;
		setNoteAttachmentBrowserState(null);
	}, [goBackIfOverlayHistory]);

	const canSyncAttachedDrawingAccess = React.useCallback((parentNoteId: string): boolean => {
		const normalizedParentNoteId = String(parentNoteId || '').trim();
		if (!normalizedParentNoteId) return false;
		const placement = sharedPlacements.find((item) => item.aliasId === normalizedParentNoteId) ?? null;
		return placement ? true : canEditActiveWorkspace;
	}, [canEditActiveWorkspace, sharedPlacements]);

	const syncAttachedDrawingAccess = React.useCallback(async (parentNoteId: string, drawingId: string): Promise<void> => {
		if (!canSyncAttachedDrawingAccess(parentNoteId)) return;
		const parentDocId = manager.resolveRoomName(parentNoteId);
		const drawingDocId = resolveRelatedNoteRoomId(parentNoteId, drawingId);
		if (!parentDocId || !drawingDocId || parentDocId === drawingDocId) return;
		// This grant is the ONLY thing that lets a collaborator read the drawing's own Yjs
		// room, and it used to be a bare fire-and-forget POST — so attaching a drawing while
		// offline silently dropped it and every collaborator got a placeholder card forever
		// (until one of them opened the drawing, which re-granted them access by accident).
		// Queue it on failure like any other server-side write that has no CRDT to fall back
		// on; the endpoint is idempotent, so replaying a grant that already landed is free.
		try {
			await syncAttachedDrawingCollaborators({ parentDocId, drawingDocId });
		} catch {
			if (authUserId) {
				queueAttachedDrawingAccessAction({
					id: `attached-drawing-access:${parentDocId}:${drawingDocId}`,
					userId: authUserId,
					parentDocId,
					drawingDocId,
					createdAt: new Date().toISOString(),
				});
			}
		}
	}, [authUserId, canSyncAttachedDrawingAccess, manager, resolveRelatedNoteRoomId]);

	const loadDrawingDoc = React.useCallback(async (parentNoteId: string, drawingId: string): Promise<Y.Doc | null> => {
		const normalizedDrawingId = ensureRelatedNoteAlias(parentNoteId, drawingId);
		if (!normalizedDrawingId) return null;
		// Arm (don't call) the access reconciliation. If the websocket for this drawing comes
		// back 1008, the subscription below gets to ask the server once whether we should have
		// had access all along — which is what a collaborator needed before, except they had to
		// do it by hand by opening the drawing.
		armAttachedDrawingAccessRecovery(
			resolveRelatedNoteRoomId(parentNoteId, normalizedDrawingId),
			parentNoteId,
			normalizedDrawingId
		);
		// Access sync is intentionally NOT called here — thumbnail loading should never
		// trigger the collaborator-sync API, which would fire a metadata event on every
		// thumbnail render and create an infinite refresh loop (metadata event →
		// refreshNoteShareState → re-render → new loadDrawingDoc reference → effect
		// re-runs → API call → metadata event → …).  Access sync happens once in
		// openAttachedDrawing, just before the editor is opened — and now also, at most once
		// per room per session, from the denial subscription below, which only ever fires when
		// the server has actually refused us.
		return manager.getDocWithSync(normalizedDrawingId);
	}, [ensureRelatedNoteAlias, manager, resolveRelatedNoteRoomId]);

	// The other half of the attached-drawing access fix. A collaborator who was never granted
	// access to a drawing's own room gets a 1008 and DocumentManager gives up on the room for
	// good, which is why the card sat on the generic placeholder until somebody opened the
	// drawing by hand (which re-granted them access as a side effect). Ask the server to
	// reconcile it once instead, then put the room back and nudge the card to re-render.
	React.useEffect(() => {
		if (authStatus !== 'authed') return;
		return manager.subscribeRoomAccessDenied((roomName) => {
			const recovery = takeAttachedDrawingAccessRecovery(roomName);
			if (!recovery) return;
			void (async () => {
				try {
					await syncAttachedDrawingAccess(recovery.parentNoteId, recovery.drawingId);
					// destroyRoom is scheduled on a timeout from the close handler, so let that
					// land before re-opening or we just hand the teardown a brand new doc.
					await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
					await manager.getDocWithSync(recovery.drawingId);
				} catch {
					// Nothing to recover — fall through and let the card keep its placeholder.
				}
				notifyAttachedDrawingAccessRecovered(recovery.drawingId);
			})();
		});
	}, [authStatus, manager, syncAttachedDrawingAccess]);

	const deleteAttachedDrawing = React.useCallback(async (noteId: string, drawingId: string) => {
		const normalizedNoteId = String(noteId || '').trim();
		const normalizedDrawingId = ensureRelatedNoteAlias(normalizedNoteId, drawingId);
		if (!normalizedNoteId || !normalizedDrawingId) return;
		const parentDoc = manager.getDoc(normalizedNoteId);
		if (!parentDoc) return;
		removeNoteDrawingId(parentDoc, normalizedDrawingId);
		await manager.deleteNote(normalizedDrawingId, true);
		// The server keeps its own copy of every room it has ever persisted, and deleting the
		// note locally never told it. See noteDocumentDeleteQueue for the measurement.
		await deleteNoteDocumentOnServer({ userId: authUserId, workspaceId: authWorkspaceId, noteId: normalizedDrawingId });
	}, [ensureRelatedNoteAlias, manager]);

	const openMobileSidebar = React.useCallback(() => {
		setIsMobileSidebarDragging(false);
		setMobileSidebarProgress(1);
		isMobileSidebarOpenRef.current = true;
		const current = getOverlaySnapshot();
		const nextSnapshot: OverlaySnapshot = {
			...current,
			isMobileSearchOpen: false,
			isMobileSidebarOpen: true,
			isFabOpen: false,
		};
		// Always push a real history entry for the sidebar itself, even when the
		// current sidebarView isn't 'notes' (e.g. Images). A prior version replaced
		// the current history entry instead in that case — undocumented in both the
		// commit and the changelog it shipped in — which meant there was no longer a
		// dedicated history entry for "I'm on Images" once the sidebar opened.
		// closeMobileSidebar()'s history.back() then popped straight past Images to
		// whatever was active before it was selected, landing back on the notes grid
		// instead of returning to Images.
		commitOverlaySnapshot(nextSnapshot, 'push');
	}, [commitOverlaySnapshot, getOverlaySnapshot]);

	const openMobileSearch = React.useCallback(() => {
		const current = getOverlaySnapshot();
		commitOverlaySnapshot(
			{
				...current,
				isMobileSearchOpen: true,
				isMobileSidebarOpen: false,
				isFabOpen: false,
			},
			'push'
		);
	}, [commitOverlaySnapshot, getOverlaySnapshot]);

	const closeMobileSearch = React.useCallback(() => {
		if (goBackIfOverlayHistory()) return;
		replaceActiveOverlaySnapshot({
			...getOverlaySnapshot(),
			isMobileSearchOpen: false,
		});
	}, [getOverlaySnapshot, goBackIfOverlayHistory, replaceActiveOverlaySnapshot]);

	const toggleViewModePicker = React.useCallback(() => {
		if (isViewModePickerOpen) {
			setIsViewModePickerOpen(false);
			return;
		}
		// The mobile search field and view picker share the same header lane, so
		// opening the picker first collapses search in-place instead of stacking UI.
		if (isMobileSearchOpen) {
			replaceActiveOverlaySnapshot({
				...getOverlaySnapshot(),
				isMobileSearchOpen: false,
			});
		}
		setIsViewModePickerOpen(true);
	}, [getOverlaySnapshot, isMobileSearchOpen, isViewModePickerOpen, replaceActiveOverlaySnapshot]);

	React.useEffect(() => {
		if (!isViewModePickerOpen) return;
		const handlePointerDown = (event: PointerEvent): void => {
			const target = event.target as Node | null;
			if (!target) return;
			if (viewModePickerRef.current?.contains(target)) return;
			if (viewModeToggleButtonRef.current?.contains(target)) return;
			setIsViewModePickerOpen(false);
		};
		const handleKeyDown = (event: KeyboardEvent): void => {
			if (event.key === 'Escape') setIsViewModePickerOpen(false);
		};
		window.addEventListener('pointerdown', handlePointerDown);
		window.addEventListener('keydown', handleKeyDown);
		return () => {
			window.removeEventListener('pointerdown', handlePointerDown);
			window.removeEventListener('keydown', handleKeyDown);
		};
	}, [isViewModePickerOpen]);

	React.useEffect(() => {
		if (!isViewModePickerOpen) return;
		const overlayOpen = editorMode !== 'none' || Boolean(selectedNoteId) || Boolean(crossWorkspaceNote);
		if (!overlayOpen) return;
		setIsViewModePickerOpen(false);
	}, [crossWorkspaceNote, editorMode, isViewModePickerOpen, selectedNoteId]);

	React.useEffect(() => {
		const onPopState = () => {
			setExternalRoute(readExternalRoute());
		};
		window.addEventListener('popstate', onPopState);
		return () => window.removeEventListener('popstate', onPopState);
	}, []);

	const activeAttachmentBrowserDoc = React.useMemo(() => {
		if (!noteAttachmentBrowserState) return null;
		return manager.getDoc(noteAttachmentBrowserState.noteId);
	}, [manager, noteAttachmentBrowserState]);
	// Mirrors documentViewerOpenRef as render state, because isPwaUpdateBlocked below is a plain
	// expression and a ref change never re-runs it. Both exist on purpose: the ref is read
	// synchronously inside WS event handlers, this drives rendering.
	const [isDocumentViewerOpen, setIsDocumentViewerOpen] = React.useState(false);
	const isEditorOverlayOpen = editorMode !== 'none' || Boolean(selectedNoteId) || Boolean(crossWorkspaceNote);
	const isFabBlockedByOverlay =
		isEditorOverlayOpen ||
		isMobileSidebarOpen ||
		isMobileSearchOpen ||
		isPreferencesOpen ||
		isAppearanceOpen ||
		isUserOpen ||
		isUserManagementOpen ||
		isSendInviteOpen ||
		isShareNotificationsOpen ||
		isWorkspaceSwitcherOpen ||
		Boolean(collaboratorModalState) ||
		Boolean(noteAttachmentBrowserState) ||
		Boolean(noteImageModalState) ||
		Boolean(noteCollectionModalState) ||
		Boolean(noteLabelsModalState) ||
		Boolean(labelManagementModalState) ||
		Boolean(noteReminderModalState) ||
		isNoteBannerPickerOpen ||
		isQuickReminderOpen ||
		Boolean(moveNoteModalState) ||
		isCollectionManagementOpen ||
		Boolean(workspaceDeletedNotice);
	// The sidebar's edge swipe reads this: a drag in an open window (Your theme's colour square starts
	// at the screen's edge) slid the sidebar in behind it.
	const isEdgeSwipeBlockedByOverlayRef = React.useRef(isFabBlockedByOverlay);
	isEdgeSwipeBlockedByOverlayRef.current = isFabBlockedByOverlay;
	const showMobileFab =
		isMobileViewport &&
		viewMode !== 'bubble' &&
		sidebarView === 'notes' &&
		Boolean(authWorkspaceId && activeWorkspaceSystemKind !== 'SHARED_WITH_ME' && canEditActiveWorkspace) &&
		!isFabBlockedByOverlay;
	const isPwaUpdateBlocked =
		isEditorOverlayOpen ||
		isPreferencesOpen ||
		isAppearanceOpen ||
		isUserOpen ||
		isUserManagementOpen ||
		isSendInviteOpen ||
		isShareNotificationsOpen ||
		isWorkspaceSwitcherOpen ||
		Boolean(collaboratorModalState) ||
		Boolean(noteImageModalState) ||
		Boolean(noteAttachmentBrowserState) ||
		// A PDF opened from the Documents view or a search result has no selectedNoteId, so
		// isEditorOverlayOpen is false and nothing here used to stop a service-worker update
		// claiming the page and reloading it (pwa.ts controllerchange). You'd come back to the
		// app after a deploy and your markup session was just gone. In-editor was always covered
		// by isEditorOverlayOpen — standalone was the hole.
		isDocumentViewerOpen ||
		userModalBusy;
	// Two badges, two different promises, and they must not blur together:
	//
	//   bell  — you owe someone an answer, or something wants an action from you.
	//           It drains as you act on it.
	//   inbox — something happened and is now on the record. Nothing is owed.
	//
	// These used to be a single number on the bell, which meant an @mention showed up
	// as both a pending invitation AND an unread inbox item in the same count, in the
	// same panel. If you ever find yourself adding one of these to the other, the two
	// surfaces have stopped meaning different things and the confusion is back.
	const totalNotificationCount = pendingShareNotificationCount + pendingReminderNotificationCount + ((hasAppUpdateNotification || hasAppUpdatedNotification) ? 1 : 0) + (importCompletedNotification ? 1 : 0) + deviceChecks.requests.length + personChecks.awaiting.length;
	const inboxBadgeCount = inboxUnreadCount + pendingSelfMentions.length;
	// Rendered in three places (both header variants plus the inbox entry in the view
	// picker), so it lives here rather than being copy-pasted and drifting apart.
	const renderInboxBadge = (): React.ReactNode => {
		if (inboxBadgeCount <= 0) return null;
		return (
			<span className="app-notification-badge app-inbox-badge" aria-hidden="true">
				{inboxBadgeCount > 99 ? '99+' : inboxBadgeCount}
			</span>
		);
	};

	React.useEffect(() => {
		setPwaUpdateBlocked(isPwaUpdateBlocked);
		return () => {
			setPwaUpdateBlocked(false);
		};
	}, [isPwaUpdateBlocked]);

	const handleAddUrlPreviewFromBrowser = React.useCallback(() => {
		if (!noteAttachmentBrowserState?.canEdit) return;
		const next = window.prompt(t('links.prompt'), 'https://');
		if (!next) return;
		const doc = manager.getDoc(noteAttachmentBrowserState.noteId);
		const added = addNotePreviewLinkToDoc(doc, next);
		if (!added) return;
		showBriefDialog(t('links.addedToast'));
		void syncNoteLinksForDoc({
			userId: authUserId,
			docId: noteAttachmentBrowserState.docId,
			links: extractNoteLinksFromDoc(doc),
		});
	}, [authUserId, manager, noteAttachmentBrowserState, showBriefDialog, t]);

	const handleDeleteUrlPreviewFromBrowser = React.useCallback((normalizedUrl: string) => {
		if (!noteAttachmentBrowserState?.canEdit) return;
		const doc = manager.getDoc(noteAttachmentBrowserState.noteId);
		removeNotePreviewLinkFromDoc(doc, normalizedUrl);
		void syncNoteLinksForDoc({
			userId: authUserId,
			docId: noteAttachmentBrowserState.docId,
			links: extractNoteLinksFromDoc(doc),
		});
	}, [manager, noteAttachmentBrowserState]);

	React.useEffect(() => {
		if (isSendInviteOpen) return;
		setSendInviteContext(null);
	}, [isSendInviteOpen]);

	const restoreFocusFromHiddenRegion = React.useCallback((container: HTMLElement | null, fallbackTarget: HTMLElement | null) => {
		// Move focus out before a region becomes aria-hidden so browsers do not leave
		// the active element stranded inside hidden sidebar content.
		if (typeof document === 'undefined' || !container) return;
		const activeElement = document.activeElement;
		if (!(activeElement instanceof HTMLElement) || !container.contains(activeElement)) return;
		if (fallbackTarget && !fallbackTarget.hasAttribute('disabled')) {
			fallbackTarget.focus();
			return;
		}
		activeElement.blur();
	}, []);

	const closeMobileSidebar = React.useCallback(() => {
		setIsMobileSidebarDragging(false);
		setMobileSidebarProgress(0);
		restoreFocusFromHiddenRegion(mobileSidebarRef.current, sidebarToggleButtonRef.current);
		// Rearm the edge-swipe guard immediately, but let history apply the actual
		// overlay snapshot so the drawer classes and FAB state do not desync.
		isMobileSidebarOpenRef.current = false;
		if (goBackIfOverlayHistory()) return;
		setIsMobileSidebarOpen(false);
	}, [goBackIfOverlayHistory, restoreFocusFromHiddenRegion]);

	const closeWorkspaceSidebarGroup = React.useCallback(() => {
		// Closing the workspace flyout can hide the focused workspace button, so restore
		// focus to the group trigger (desktop) or sidebar toggle (mobile) first.
		const fallbackTarget = isMobileViewport ? sidebarToggleButtonRef.current : sidebarEntryButtonRefs.current.workspaces;
		restoreFocusFromHiddenRegion(workspaceMenuRef.current, fallbackTarget);
		setSidebarGroupsOpen((prev) => ({ ...prev, workspaces: false }));
	}, [isMobileViewport, restoreFocusFromHiddenRegion]);

	const openCreateEditor = React.useCallback(
		(nextMode: Exclude<EditorMode, 'none'>, opts?: { replaceTop?: boolean }) => {
			const current = getOverlaySnapshot();
			commitOverlaySnapshot(
				{
					...current,
					isMobileSearchOpen: false,
					editorMode: nextMode,
					selectedNoteId: null,
					isMobileSidebarOpen: false,
					isFabOpen: false,
					isPreferencesOpen: false,
					isUserManagementOpen: false,
					isSendInviteOpen: false,
					isWorkspaceSwitcherOpen: false,
				},
				opts?.replaceTop ? 'replace' : 'push'
			);
		},
		[commitOverlaySnapshot, getOverlaySnapshot]
	);

	const closeCreateEditor = React.useCallback(() => {
		if (goBackIfOverlayHistory()) return;
		setEditorMode('none');
		setSelectedNoteId(null);
	}, [goBackIfOverlayHistory]);

	type NoteEditorOpenOptions = {
		replaceTop?: boolean;
		closeAttachmentBrowser?: boolean;
		fromExternalDeepLink?: boolean;
	};
	const openNoteEditor = React.useCallback(
		(noteId: string, opts?: NoteEditorOpenOptions) => {
			markNoteAccessed(manager.getDoc(noteId), manager.getAccessOrigin());
			// Opening a note IS seeing it, so whatever was flagged on it stops being news - the chip
			// goes and the count drops. Covers editing it too: you cannot edit what you did not open.
			setPendingNoteChanges((state) => resolveNoteChange(state, noteId));
			const current = getOverlaySnapshot();
			const mobileOverlay = shouldUseMobileOverlayHistory(isMobileViewport);
			if (opts?.fromExternalDeepLink && mobileOverlay) {
				// Root navigation always resets the note chain and clears the desktop forward stack.
				setNoteNavForwardStack([]);
				noteNavForwardStackRef.current = [];
				const editorSnapshot: OverlaySnapshot = {
					...current,
					sidebarView: 'notes',
					isMobileSearchOpen: false,
					editorMode: 'none',
					selectedNoteId: noteId,
					noteNavHistory: [noteId],
					noteAttachmentBrowserState: opts?.closeAttachmentBrowser ? null : current.noteAttachmentBrowserState,
					isMobileSidebarOpen: false,
					isFabOpen: false,
				};
				// Cold-start deep links (email/push) land on a non-overlay history entry.
				// Convert that entry into a grid guard so Back/Save stay inside the app.
				if (typeof window !== 'undefined' && !isOverlayHistoryState(window.history.state)) {
					try {
						const gridSnapshot: OverlaySnapshot = {
							...EMPTY_OVERLAY_SNAPSHOT,
							sidebarView: 'notes',
						};
						const guardState: OverlayHistoryState = {
							[OVERLAY_HISTORY_KEY]: true,
							snapshot: gridSnapshot,
							kind: 'root',
						};
						window.history.replaceState(
							guardState,
							'',
							`${window.location.pathname}${window.location.search}${window.location.hash}`,
						);
						applyOverlaySnapshot(gridSnapshot);
					} catch {
						// ignore
					}
				}
				// Push onto overlay history so Back/Save return to the grid instead of leaving the PWA.
				commitOverlaySnapshot(editorSnapshot, 'push');
				return;
			}
			const historyState = typeof window !== 'undefined' ? window.history.state : null;
			// When the editor is reopened from a nested media layer, replace that top
			// history entry instead of stacking another editor snapshot on top of it.
			// Also replace when opening a note from the mobile sidebar or FAB so those
			// transient overlay entries don't become orphaned intermediates that require
			// extra back-presses to clear (each sidebar/FAB → note transition would
			// otherwise add 2 entries to the stack instead of 1).
			const shouldReplaceTop =
				opts?.replaceTop ||
				isNoteImageViewerHistoryState(historyState) ||
				isNoteEditorMediaDockHistoryState(historyState) ||
				(isOverlayHistoryState(historyState) && (current.isMobileSidebarOpen || current.isFabOpen));
			// Root navigation always resets the note chain and clears the desktop forward stack.
			setNoteNavForwardStack([]);
			noteNavForwardStackRef.current = [];
			commitOverlaySnapshot(
				{
					...current,
					isMobileSearchOpen: false,
					editorMode: 'none',
					selectedNoteId: noteId,
					noteNavHistory: [noteId],
					noteAttachmentBrowserState: opts?.closeAttachmentBrowser ? null : current.noteAttachmentBrowserState,
					isMobileSidebarOpen: false,
					isFabOpen: false,
				},
				shouldReplaceTop ? 'replace' : 'push'
			);
		},
		[commitOverlaySnapshot, applyOverlaySnapshot, getOverlaySnapshot, isMobileViewport, manager]
	);

	// "Open note" on an Images or Documents gallery card. The editor opens over the gallery (the
	// snapshot keeps sidebarView), so Done lands back on the gallery, scrolled where it was.
	const openNoteFromGallery = React.useCallback((noteId: string) => {
		openNoteEditor(noteId);
	}, [openNoteEditor]);

	// Opens a note via an inline note-link chip (note reference, backlink, etc.).
	// Distinct from openNoteEditor (root navigation) — this continues the current session
	// by appending to the note chain rather than starting a new one.
	// On mobile each call pushes a browser history entry so system Back unwinds the chain.
	// On desktop we update state only; back/forward is handled by handleNoteNavBack/Forward.
	//
	// This is the actual navigation step — only call it once the target note has been
	// confirmed safe to open (not trashed, not deleted). openLinkedNote below is the
	// gated entry point every note-link click site should call instead.
	const navigateToLinkedNote = React.useCallback((noteId: string) => {
		const current = getOverlaySnapshot();
		// If no note is currently open, fall back to root navigation.
		if (!current.selectedNoteId && current.editorMode === 'none') {
			openNoteEditor(noteId);
			return;
		}
		// New branch taken — clear the desktop forward stack.
		setNoteNavForwardStack([]);
		noteNavForwardStackRef.current = [];
		const newHistory = [...current.noteNavHistory, noteId];
		commitOverlaySnapshot(
			{
				...current,
				selectedNoteId: noteId,
				noteNavHistory: newHistory,
				isMobileSearchOpen: false,
				isMobileSidebarOpen: false,
				isFabOpen: false,
			},
			'push',
		);
	}, [commitOverlaySnapshot, getOverlaySnapshot, openNoteEditor]);

	// Gated entry point for every note-link/mention chip click (rich-text editor
	// chips and checklist-item preview chips both funnel through the onOpenNote
	// prop wired to this function). Confirms the target note is still accessible
	// and not trashed/deleted before navigating — closes three related bugs:
	//   - Clicking a link to a trashed note silently opened it instead of
	//     surfacing that it's in the trash.
	//   - Clicking a link to a permanently-deleted note could open stale/garbage
	//     content (or crash) instead of reporting the note no longer exists.
	//   - A browser-history entry was pushed even when navigation didn't
	//     actually happen, corrupting the forward/back stack.
	const openLinkedNote = React.useCallback((noteId: string) => {
		if (isNoteDenied(noteId)) return;

		fetch(`/api/notes/${encodeURIComponent(noteId)}/access-check`)
			.then((res) => {
				if (res.status === 404) {
					showBriefDialog(t('links.noteMissingToast'));
					return;
				}
				if (!res.ok) {
					markNoteDenied(noteId);
					return;
				}
				return res.json().then((body: { access?: boolean; trashed?: boolean }) => {
					if (body?.trashed) {
						showTrashedNoteLinkToast(noteId);
						return;
					}
					navigateToLinkedNote(noteId);
				});
			})
			.catch(() => {
				// Offline / network error. Fall back to the local Yjs doc when it's
				// already loaded this session — it reflects the live trashed flag
				// without needing a round trip. If it isn't loaded yet we can't tell
				// "not yet synced to this device" apart from "deleted" offline, so we
				// optimistically navigate — consistent with offline-first elsewhere.
				const localDoc = manager.peekDoc(noteId);
				if (localDoc && Boolean(localDoc.getMap('metadata').get('trashed'))) {
					showTrashedNoteLinkToast(noteId);
					return;
				}
				navigateToLinkedNote(noteId);
			});
	}, [manager, navigateToLinkedNote, showBriefDialog, showTrashedNoteLinkToast, t]);

	// Restores the note targeted by the currently-shown trashed-note-link toast,
	// then continues the navigation the user originally clicked for.
	const handleRestoreTrashedNoteLink = React.useCallback(() => {
		if (!trashedNoteLinkToast) return;
		const noteId = trashedNoteLinkToast;
		dismissTrashedNoteLinkToast();
		void manager.restoreNote(noteId).then(() => {
			navigateToLinkedNote(noteId);
		});
	}, [dismissTrashedNoteLinkToast, manager, navigateToLinkedNote, trashedNoteLinkToast]);

	// Go back one step in the note navigation chain.
	// Mobile: delegate to history.back() which unwinds the browser history entry.
	// Desktop: manually pop the in-memory stack and push the current note to the forward stack.
	const handleNoteNavBack = React.useCallback(() => {
		const current = getOverlaySnapshot();
		if (current.noteNavHistory.length <= 1) return;
		if (shouldUseMobileOverlayHistory(isMobileViewport)) {
			goBackIfOverlayHistory();
		} else {
			const popped = current.noteNavHistory[current.noteNavHistory.length - 1];
			const newHistory = current.noteNavHistory.slice(0, -1);
			const prevNoteId = newHistory[newHistory.length - 1];
			setNoteNavForwardStack((prev) => [popped, ...prev]);
			noteNavForwardStackRef.current = [popped, ...noteNavForwardStackRef.current];
			applyOverlaySnapshot({ ...current, selectedNoteId: prevNoteId, noteNavHistory: newHistory });
		}
	}, [applyOverlaySnapshot, getOverlaySnapshot, goBackIfOverlayHistory, isMobileViewport]);

	// Go forward one step in the note chain.
	// Mobile: delegate to history.forward() which restores the browser's forward entry;
	// the popstate handler pops from noteNavForwardStack automatically.
	// Desktop: manually push the next note from the forward stack.
	const handleNoteNavForward = React.useCallback(() => {
		if (noteNavForwardStackRef.current.length === 0) return;
		if (shouldUseMobileOverlayHistory(isMobileViewport)) {
			window.history.forward();
		} else {
			const current = getOverlaySnapshot();
			const nextNoteId = noteNavForwardStackRef.current[0];
			const newForwardStack = noteNavForwardStackRef.current.slice(1);
			setNoteNavForwardStack(newForwardStack);
			noteNavForwardStackRef.current = newForwardStack;
			applyOverlaySnapshot({
				...current,
				selectedNoteId: nextNoteId,
				noteNavHistory: [...current.noteNavHistory, nextNoteId],
			});
		}
	}, [applyOverlaySnapshot, getOverlaySnapshot, isMobileViewport]);

	// Desktop keyboard shortcuts for note-link navigation (Alt+Left / Alt+Right).
	// These mirror browser back/forward conventions. Not wired on mobile — system gestures
	// and the explicit back button handle navigation there.
	React.useEffect(() => {
		if (shouldUseMobileOverlayHistory(isMobileViewport) || typeof window === 'undefined') return;
		const handleKeyDown = (e: KeyboardEvent) => {
			if (!e.altKey || e.ctrlKey || e.metaKey) return;
			if (e.key === 'ArrowLeft') {
				e.preventDefault();
				handleNoteNavBack();
			} else if (e.key === 'ArrowRight') {
				e.preventDefault();
				handleNoteNavForward();
			}
		};
		window.addEventListener('keydown', handleKeyDown);
		return () => window.removeEventListener('keydown', handleKeyDown);
	}, [handleNoteNavBack, handleNoteNavForward, isMobileViewport]);

	// Restore the last open note when the browser brings a page back that it had dropped to save
	// memory. Fires once per session after auth and workspace are confirmed. Skipped if overlay
	// history already restored a note. NOT when the app was closed and opened again: that starts on
	// the notes (his report, 2026-12-18), which is what pageWasRestored tells apart.
	// sessionRestoreAttemptedRef is declared next to the tracking effect above — it has to be,
	// or that effect clears the key before this one reads it.
	React.useEffect(() => {
		if (authStatus !== 'authed' || !authWorkspaceId || sessionRestoreAttemptedRef.current) return;
		sessionRestoreAttemptedRef.current = true;
		if (selectedNoteId) return;
		if (!pageWasRestored()) {
			// Opened fresh. Forget the last note too, or a refresh later on would bring it back.
			clearSessionRestoreNote();
			return;
		}
		const entry = readSessionRestoreNote(authWorkspaceId);
		if (!entry) return;
		// The document is handed to the panel as a one-shot request rather than opened from
		// here: only DocumentsPanel knows when that note's document list has actually loaded.
		// Tagged with its note so it can't survive into a different one.
		if (entry.documentId) setRestoreDocumentRequest({ noteId: entry.noteId, documentId: entry.documentId });
		openNoteEditor(entry.noteId);
	}, [authStatus, authWorkspaceId, openNoteEditor, selectedNoteId]);

	const openAttachedDrawing = React.useCallback(async (parentNoteId: string, drawingId: string) => {
		const normalizedDrawingId = ensureRelatedNoteAlias(parentNoteId, drawingId);
		if (!normalizedDrawingId) return;
		await syncAttachedDrawingAccess(parentNoteId, normalizedDrawingId);
		openNoteEditor(normalizedDrawingId, { replaceTop: true, closeAttachmentBrowser: true });
	}, [ensureRelatedNoteAlias, openNoteEditor, syncAttachedDrawingAccess]);

	const createAttachedDrawing = React.useCallback(async (noteId: string) => {
		const normalizedNoteId = String(noteId || '').trim();
		if (!normalizedNoteId) return;
		const parentDoc = manager.getDoc(normalizedNoteId);
		if (!parentDoc) return;

		// Attached drawings stay hidden from the note grid and remain local drafts
		// until Save links them into the parent note.
		const drawingId = makeNoteId('drawing-note');
		ensureRelatedNoteAlias(normalizedNoteId, drawingId);
		pendingNewNoteIdsRef.current.add(drawingId);
		markPendingNewNotesChanged();
		pendingAttachedDrawingParentsRef.current.set(drawingId, normalizedNoteId);
		setDraftNoteId(drawingId);
		const drawingDoc = await manager.getDocWithSync(drawingId);
		initDrawingNoteDoc(drawingDoc, '');
		// Where the drawing's history entry is about to go decides how closing it gets back to the
		// note. On a phone, with the note open, it goes on top of the note's own entry, or takes the
		// place of the media sheet's, which is on top of the note's: either way the note's entry is
		// right under it, and closing the drawing steps back to it. Cancel and Done used to put a copy
		// of the note in the drawing's place instead, which left the note in history twice, so the
		// note's next Done stepped back onto the first copy: it closed and opened again.
		if (shouldUseMobileOverlayHistory(isMobileViewport) && typeof window !== 'undefined') {
			const current = getOverlaySnapshot();
			const state = window.history.state;
			const noteEntryIsOnTop = isOverlayHistoryState(state) && (state as OverlayHistoryState).snapshot?.selectedNoteId === normalizedNoteId;
			if (current.selectedNoteId === normalizedNoteId && !current.isMobileSidebarOpen && !current.isFabOpen
				&& (noteEntryIsOnTop || isNoteEditorMediaDockHistoryState(state))) {
				attachedDrawingsOverNoteEntryRef.current.add(drawingId);
			}
		}
		openNoteEditor(drawingId);
	}, [ensureRelatedNoteAlias, getOverlaySnapshot, isMobileViewport, manager, markPendingNewNotesChanged, openNoteEditor]);

	// Closing a new attached drawing whose entry sits on its note's: step back to that entry (see
	// createAttachedDrawing). Only while the drawing's own entry is on top; anything else and the
	// caller puts the note back in its place as before.
	const stepBackToAttachedDrawingNote = React.useCallback((drawingId: string): boolean => {
		if (!attachedDrawingsOverNoteEntryRef.current.delete(drawingId) || typeof window === 'undefined') return false;
		const state = window.history.state;
		if (!isOverlayHistoryState(state) || (state as OverlayHistoryState).snapshot?.selectedNoteId !== drawingId) return false;
		if (!goBackIfOverlayHistory()) return false;
		recordHistoryNote('Done: stepping back from a new drawing to its note');
		setDraftNoteId((prev) => prev === drawingId ? null : prev);
		return true;
	}, [goBackIfOverlayHistory]);

	const getPendingNewNoteDisposition = React.useCallback(
		async (noteId: string): Promise<{ keep: boolean; type: 'text' | 'checklist' | 'drawing' }> => {
			// getDocReady, NOT getDoc. This function decides whether to DISCARD the user's
			// note, and it was judging that against a document that may not have loaded yet:
			// `getDoc` is synchronous, so if the room had been torn down for any reason it
			// returns a brand-new empty doc while IndexedDB hydration is still in flight.
			// Every content check below then reads empty and the note is thrown away. That is
			// how a freshly drawn attached drawing came back as "empty note discarded" - the
			// content was on disk the whole time, just not loaded yet.
			//
			// On failure we KEEP: discarding is the only irreversible outcome here.
			let doc: Y.Doc | null = null;
			try {
				doc = await manager.getDocReady(noteId);
			} catch {
				return { keep: true, type: 'text' };
			}
			if (!doc) return { keep: true, type: 'text' };
			const docId = manager.resolveRoomName(noteId);

			// New notes are created immediately so the full editor can enable attachments,
			// collaborators, reminders, and collection actions. Cleanup therefore needs to
			// treat any persisted metadata or queued media as intentional content.
			const snapshot = readNoteFromDoc(doc, noteId);
			if (snapshot.title.trim().length > 0) {
				return { keep: true, type: snapshot.type };
			}
			if (snapshot.type === 'text' && String(snapshot.content ?? '').trim().length > 0) {
				return { keep: true, type: snapshot.type };
			}
			if (snapshot.type === 'checklist' && (snapshot.items ?? []).some((item) => String(item.text ?? '').trim().length > 0)) {
				return { keep: true, type: snapshot.type };
			}
			if (snapshot.type === 'drawing' && hasDrawingContent(doc)) {
				return { keep: true, type: snapshot.type };
			}
			if (snapshot.collectionId || readReminderLookupValue(noteReminderByDocId, docId, noteId) || snapshot.labelIds.length > 0) {
				return { keep: true, type: snapshot.type };
			}
			if (getNotePreviewLinksFromDoc(doc).length > 0) {
				return { keep: true, type: snapshot.type };
			}
			if (readDrawingLinkState(doc).drawingIds.length > 0) {
				return { keep: true, type: snapshot.type };
			}

			const [storedImages, queuedImages, queuedImageDeletions, storedDocuments, queuedDocuments, collaboratorSnapshot, pendingCollaboratorQueue] = await Promise.all([
				readStoredRemoteNoteImages(docId).catch(() => []),
				authUserId ? readQueuedNoteImages(authUserId, docId).catch(() => []) : Promise.resolve([]),
				authUserId ? readQueuedNoteImageDeletions(authUserId, docId).catch(() => []) : Promise.resolve([]),
				readStoredRemoteNoteDocuments(docId).catch(() => []),
				authUserId ? readQueuedNoteDocuments(authUserId, docId).catch(() => []) : Promise.resolve([]),
				authUserId ? readCachedNoteShareCollaborators(authUserId, docId).catch(() => null) : Promise.resolve(null),
				authUserId ? readPendingCollaboratorActions(authUserId, docId).catch(() => []) : Promise.resolve([]),
			]);

			const remoteImages = storedImages.length > 0 ? storedImages : getCachedRemoteNoteImages(docId);
			if (filterRemoteNoteImagesByPendingDeletes(remoteImages, queuedImageDeletions).length + queuedImages.length > 0) {
				return { keep: true, type: snapshot.type };
			}
			if (Math.max(storedDocuments.length + queuedDocuments.length, getCachedNoteDocuments(docId).length) > 0) {
				return { keep: true, type: snapshot.type };
			}
			if ((collaboratorSnapshot?.collaborators?.length ?? 0) > 0 || (collaboratorSnapshot?.pendingInvitations?.length ?? 0) > 0 || pendingCollaboratorQueue.length > 0) {
				return { keep: true, type: snapshot.type };
			}

			return { keep: false, type: snapshot.type };
		},
		[authUserId, manager]
	);

	const finalizePendingNewNote = React.useCallback(
		async (noteId: string, mode: 'cancel' | 'save' = 'cancel'): Promise<void> => {
			if (!pendingNewNoteIdsRef.current.has(noteId) || pendingNewNoteCleanupIdsRef.current.has(noteId)) return;
			pendingNewNoteCleanupIdsRef.current.add(noteId);
			try {
				const attachedParentNoteId = pendingAttachedDrawingParentsRef.current.get(noteId) ?? null;
				const rawNoteType = String(manager.getDoc(noteId)?.getMap('metadata')?.get('type') ?? 'text');
				const noteType = rawNoteType === 'checklist'
					? 'checklist' as const
					: rawNoteType === 'drawing'
						? 'drawing' as const
						: 'text' as const;
				const disposition = mode === 'save'
					? await getPendingNewNoteDisposition(noteId)
					: { keep: false, type: noteType };
				if (disposition.keep) {
					if (attachedParentNoteId) {
						const parentDoc = manager.getDoc(attachedParentNoteId);
						addNoteDrawingId(parentDoc, noteId);
						await syncAttachedDrawingAccess(attachedParentNoteId, noteId);
					} else {
						const commitDoc = manager.getDoc(noteId);
						const title = commitDoc?.getText('title')?.toString() ?? '';
						if (commitDoc) clearNoteDocPendingNew(commitDoc);
						await manager.createNote(noteId, title);
						if (authWorkspaceId) {
							const nextSnapshotIds = [
								noteId,
								...readNoteOrderSnapshot(authWorkspaceId).filter((id) => id !== noteId),
							];
							writeNoteOrderSnapshot(authWorkspaceId, nextSnapshotIds);
							// The note is now real — release any collaborator invite that was
							// held while it was still a draft and send it for real.
							releaseCollaboratorInvitesForDoc(`${authWorkspaceId}:${noteId}`);
							if (authUserId) void flushPendingCollaboratorActions(authUserId).catch(() => undefined);
						}
					}
					pendingNewNoteIdsRef.current.delete(noteId);
					markPendingNewNotesChanged();
					pendingNewNoteCollectionSeedRef.current.delete(noteId);
					pendingAttachedDrawingParentsRef.current.delete(noteId);
					// If the draft is no longer the actively open editor note, unhide it now.
					// When the editor is still mounted we keep the pending flag until close so
					// attachment/media panels never switch into server-refresh mode mid-teardown.
					if (selectedNoteId !== noteId) {
						setDraftNoteId((prev) => prev === noteId ? null : prev);
					}
					return;
				}
				await manager.permanentlyDeleteNote(noteId).catch(() => undefined);
				// A draft's room is opened the moment the editor does, so the server has very
				// likely already persisted it by the time the user cancels. This is the single
				// largest source of the orphaned rows that were measured.
				await deleteNoteDocumentOnServer({ userId: authUserId, workspaceId: authWorkspaceId, noteId });
				if (authWorkspaceId) {
					const discardedDocId = `${authWorkspaceId}:${noteId}`;
					releaseCollaboratorInvitesForDoc(discardedDocId);
					// Drop any invite that was queued but never sent — the note it
					// pointed to no longer exists, so there's nothing left to share.
					if (authUserId) void clearPendingCollaboratorActions(authUserId, discardedDocId).catch(() => undefined);
				}
				pendingNewNoteIdsRef.current.delete(noteId);
				markPendingNewNotesChanged();
				pendingNewNoteCollectionSeedRef.current.delete(noteId);
				pendingAttachedDrawingParentsRef.current.delete(noteId);
				if (selectedNoteId !== noteId) {
					setDraftNoteId((prev) => prev === noteId ? null : prev);
				}
				if (mode === 'save') {
					showBriefDialog(
						disposition.type === 'checklist'
							? 'empty checklist discarded'
							: disposition.type === 'drawing'
								? 'empty drawing discarded'
								: 'empty note discarded'
					);
				}
			} finally {
				pendingNewNoteCleanupIdsRef.current.delete(noteId);
			}
		},
		[authUserId, authWorkspaceId, getPendingNewNoteDisposition, manager, markPendingNewNotesChanged, noteReminderByDocId, selectedNoteId, showBriefDialog, syncAttachedDrawingAccess]
	);

	const collapseEditorOverlay = React.useCallback((): void => {
		const gridSnapshot: OverlaySnapshot = {
			...getOverlaySnapshot(),
			editorMode: 'none',
			selectedNoteId: null,
			isMobileSearchOpen: false,
			isMobileSidebarOpen: false,
			isFabOpen: false,
		};
		if (shouldUseMobileOverlayHistory(isMobileViewport) && typeof window !== 'undefined' && isOverlayHistoryState(window.history.state)) {
			commitOverlaySnapshot(gridSnapshot, 'replace');
			return;
		}
		applyOverlaySnapshot(gridSnapshot);
	}, [applyOverlaySnapshot, commitOverlaySnapshot, getOverlaySnapshot, isMobileViewport]);

	const closeNoteEditor = React.useCallback(async () => {
		const closingNoteId = selectedNoteId;
		const attachedParentNoteId = closingNoteId ? pendingAttachedDrawingParentsRef.current.get(closingNoteId) ?? null : null;
		if (selectedNoteId && pendingNewNoteIdsRef.current.has(selectedNoteId)) {
			await finalizePendingNewNote(selectedNoteId, 'cancel');
		}
		if (closingNoteId) {
			void fetch(`/api/notes/${closingNoteId}/flush-mentions`, { method: 'POST' }).catch(() => {});
		}
		if (attachedParentNoteId) {
			if (closingNoteId && stepBackToAttachedDrawingNote(closingNoteId)) return;
			openNoteEditor(attachedParentNoteId, { replaceTop: true });
			return;
		}
		// When the user is deep in a note-link chain on mobile (noteNavHistory.length > 1),
		// the close/save button should exit the editor entirely rather than stepping back
		// one note at a time. history.go(-N) jumps to the root-guard entry in one step,
		// landing on EMPTY_OVERLAY_SNAPSHOT which collapses the editor via the popstate handler.
		const navHistoryDepth = currentOverlaySnapshotRef.current.noteNavHistory.length;
		if (navHistoryDepth > 1 && shouldUseMobileOverlayHistory(isMobileViewport) && typeof window !== 'undefined') {
			if (closingNoteId) {
				setDraftNoteId((prev) => prev === closingNoteId ? null : prev);
			}
			recordHistoryNote(`Done: leaving a note chain of ${navHistoryDepth}`);
			window.history.go(-navHistoryDepth);
			return;
		}
		recordHistoryNote('Done: stepping back off the editor entry');
		if (goBackIfOverlayHistory()) {
			if (closingNoteId) {
				setDraftNoteId((prev) => prev === closingNoteId ? null : prev);
			}
			// history.back() can no-op when the launch entry was never converted into a guard.
			if (typeof window !== 'undefined') {
				window.setTimeout(() => {
					isNavigatingBackRef.current = false;
					if (selectedNoteIdRef.current !== closingNoteId) {
						recordHistoryNote('Done timer: the back() had already landed');
						return;
					}
					recordHistoryNote('Done timer: back() not landed yet, closing the editor here');
					collapseEditorOverlay();
				}, 0);
			}
			return;
		}
		recordHistoryNote('Done: closed in place, no history step');
		setSelectedNoteId(null);
		setEditorMode('none');
		setPendingMentionScrollNodeId(null);
		setNoteNavForwardStack([]);
		noteNavForwardStackRef.current = [];
		if (closingNoteId) {
			setDraftNoteId((prev) => prev === closingNoteId ? null : prev);
		}
	}, [collapseEditorOverlay, finalizePendingNewNote, goBackIfOverlayHistory, isMobileViewport, openNoteEditor, selectedNoteId, stepBackToAttachedDrawingNote]);

	const saveDrawingEditor = React.useCallback(async () => {
		const closingNoteId = selectedNoteId;
		const attachedParentNoteId = closingNoteId ? pendingAttachedDrawingParentsRef.current.get(closingNoteId) ?? null : null;
		if (selectedNoteId && pendingNewNoteIdsRef.current.has(selectedNoteId)) {
			try {
				await finalizePendingNewNote(selectedNoteId, 'save');
			} catch (error) {
				console.error('Failed to save pending drawing draft', error);
				showBriefDialog('failed to save note');
				return;
			}
			// Mirrors closeNoteEditor's flush-mentions call. Without this, self-mentions
			// added during a brand-new note's first save session queue server-side but
			// are never flushed into a real inbox notification — nothing else prompts
			// the server to flush until the note's WS room disconnects (which normal
			// editor open/close never does).
			if (closingNoteId) {
				void fetch(`/api/notes/${closingNoteId}/flush-mentions`, { method: 'POST' }).catch(() => {});
			}
		}
		if (attachedParentNoteId) {
			if (closingNoteId && stepBackToAttachedDrawingNote(closingNoteId)) return;
			openNoteEditor(attachedParentNoteId, { replaceTop: true });
			return;
		}
		if (goBackIfOverlayHistory()) {
			if (closingNoteId) {
				setDraftNoteId((prev) => prev === closingNoteId ? null : prev);
			}
			if (typeof window !== 'undefined') {
				window.setTimeout(() => {
					isNavigatingBackRef.current = false;
					if (selectedNoteIdRef.current !== closingNoteId) return;
					collapseEditorOverlay();
				}, 0);
			}
			return;
		}
		setSelectedNoteId(null);
		setEditorMode('none');
		if (closingNoteId) {
			setDraftNoteId((prev) => prev === closingNoteId ? null : prev);
		}
	}, [collapseEditorOverlay, finalizePendingNewNote, goBackIfOverlayHistory, openNoteEditor, selectedNoteId, showBriefDialog, stepBackToAttachedDrawingNote]);

	const savePendingNewNoteAndClose = React.useCallback(async () => {
		const closingNoteId = selectedNoteId;
		if (selectedNoteId && pendingNewNoteIdsRef.current.has(selectedNoteId)) {
			try {
				await finalizePendingNewNote(selectedNoteId, 'save');
			} catch (error) {
				console.error('Failed to save pending note draft', error);
				showBriefDialog('failed to save note');
				return;
			}
			// Mirrors closeNoteEditor's flush-mentions call. Without this, self-mentions
			// added during a brand-new note's first save session queue server-side but
			// are never flushed into a real inbox notification — nothing else prompts
			// the server to flush until the note's WS room disconnects (which normal
			// editor open/close never does).
			if (closingNoteId) {
				void fetch(`/api/notes/${closingNoteId}/flush-mentions`, { method: 'POST' }).catch(() => {});
			}
		}
		if (goBackIfOverlayHistory()) {
			if (closingNoteId) {
				setDraftNoteId((prev) => prev === closingNoteId ? null : prev);
			}
			if (typeof window !== 'undefined') {
				window.setTimeout(() => {
					isNavigatingBackRef.current = false;
					if (selectedNoteIdRef.current !== closingNoteId) return;
					collapseEditorOverlay();
				}, 0);
			}
			return;
		}
		setSelectedNoteId(null);
		setEditorMode('none');
		if (closingNoteId) {
			setDraftNoteId((prev) => prev === closingNoteId ? null : prev);
		}
	}, [collapseEditorOverlay, finalizePendingNewNote, goBackIfOverlayHistory, selectedNoteId, showBriefDialog]);

	React.useEffect(() => {
		const previousSelectedNoteId = previousSelectedNoteIdRef.current;
		const openingPendingAttachedDrawing = Boolean(
			previousSelectedNoteId
			&& selectedNoteId
			&& pendingAttachedDrawingParentsRef.current.get(selectedNoteId) === previousSelectedNoteId
		);
		if (
			previousSelectedNoteId
			&& previousSelectedNoteId !== selectedNoteId
			&& pendingNewNoteIdsRef.current.has(previousSelectedNoteId)
			&& !openingPendingAttachedDrawing
		) {
			void finalizePendingNewNote(previousSelectedNoteId, 'cancel');
		}
		previousSelectedNoteIdRef.current = selectedNoteId;
	}, [finalizePendingNewNote, selectedNoteId]);

	const toggleFab = React.useCallback(() => {
		if (isFabOpen) {
			if (goBackIfOverlayHistory()) return;
			setIsFabOpen(false);
			return;
		}
		const current = getOverlaySnapshot();
		commitOverlaySnapshot({ ...current, isFabOpen: true }, 'push');
	}, [commitOverlaySnapshot, getOverlaySnapshot, goBackIfOverlayHistory, isFabOpen]);

	React.useEffect(() => {
		if (!isFabOpen || showMobileFab) return;
		setIsFabOpen(false);
	}, [isFabOpen, showMobileFab]);

	React.useEffect(() => {
		if (!isFabOpen || !isEditorOverlayOpen) return;
		// Opening an editor should fully supersede quick-create on mobile so the
		// FAB button/backdrop cannot linger above the editor overlay.
		const current = getOverlaySnapshot();
		commitOverlaySnapshot({ ...current, isFabOpen: false }, 'replace');
	}, [commitOverlaySnapshot, getOverlaySnapshot, isEditorOverlayOpen, isFabOpen]);

	// Block background pan/scroll while the mobile FAB menu is open without toggling
	// overflow on the scroll root — that pattern snaps iOS/PWA grids back to the top.
	React.useEffect(() => {
		if (!isFabOpen || !showMobileFab || !isMobileViewport || typeof document === 'undefined') return;
		const allowTouchTarget = (target: EventTarget | null): boolean => {
			if (!(target instanceof Element)) return false;
			// .mobile-fab-workspaces is the workspace row beside the button, which scrolls sideways;
			// cancelling its touchmove would freeze it with only the first few pills reachable.
			return Boolean(target.closest('.mobile-fab-backdrop, .mobile-fab-stack, .mobile-fab, .mobile-fab-anchor, .mobile-fab-workspaces'));
		};
		const onTouchMove = (event: TouchEvent): void => {
			if (allowTouchTarget(event.target)) return;
			if (event.cancelable) event.preventDefault();
		};
		document.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
		return () => {
			document.removeEventListener('touchmove', onTouchMove, { capture: true });
		};
	}, [isFabOpen, isMobileViewport, showMobileFab]);

	React.useEffect(() => {
		const browserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
		const shouldDeferThemeSync = authOfflineMode || browserOffline;
		applyTheme(themeId);
		persistThemeId(themeId);
		persistThemeIdForUser(authUserId, themeId);
		if (authStatus !== 'authed') return;
		if (!prefsHydrationAttempted) return;
		if (shouldDeferThemeSync) {
			// Mark theme as needing a sync push when we reconnect so the server
			// preference hydration doesn't overwrite the local offline change.
			try { window.localStorage.setItem('freemannotes.pendingThemeSync', themeId); } catch { /* best effort */ }
			return;
		}
		void (async () => {
			const updatedPref = await updateUserPreferences(deviceId, { theme: themeId });
			if (!updatedPref) return;
			try {
				const pendingTheme = window.localStorage.getItem('freemannotes.pendingThemeSync');
				if (!pendingTheme || pendingTheme === themeId) {
					window.localStorage.removeItem('freemannotes.pendingThemeSync');
				}
			} catch {
				// best effort
			}
		})();
	}, [authStatus, authOfflineMode, deviceId, prefsHydrationAttempted, themeId]);

	const primeThemeForAuthenticatedUser = React.useCallback((userId: string | null | undefined): void => {
		if (!userId) return;
		// Start from the per-user local cache so auth restore can paint a plausible
		// theme synchronously before any network preference fetch finishes.
		const nextThemeId = getStoredThemeIdForUser(userId);
		applyTheme(nextThemeId);
		persistThemeId(nextThemeId);
		persistThemeIdForUser(userId, nextThemeId);
		setThemeId((current) => (current === nextThemeId ? current : nextThemeId));
	}, []);

	const primeAuthenticatedThemeBeforeWorkspaceLoad = React.useCallback(async (userId: string | null | undefined): Promise<void> => {
		if (!userId) return;
		// Offline theme edits are queued in localStorage. Honor that choice first so a
		// reconnecting client does not briefly flash the stale server theme during auth.
		const pendingTheme = (() => {
			try {
				return window.localStorage.getItem('freemannotes.pendingThemeSync');
			} catch {
				return null;
			}
		})();
		if (pendingTheme && isUsableThemeId(pendingTheme)) {
			const nextThemeId = pendingTheme as ThemeId;
			applyTheme(nextThemeId);
			persistThemeId(nextThemeId);
			persistThemeIdForUser(userId, nextThemeId);
			setThemeId((current) => (current === nextThemeId ? current : nextThemeId));
			prefetchedAuthPreferencesRef.current = null;
			return;
		}

		primeThemeForAuthenticatedUser(userId);
		if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

		// Fetch server-backed preferences before we mark the app fully authed so the
		// correct account theme can win before workspace activation starts note loading.
		const pref = await fetchUserPreferences(deviceId);
		if (!pref || pref.userId !== userId) return;
		prefetchedAuthPreferencesRef.current = pref;
		if (pref.theme && isUsableThemeId(pref.theme)) {
			const nextThemeId = pref.theme as ThemeId;
			applyTheme(nextThemeId);
			persistThemeId(nextThemeId);
			persistThemeIdForUser(userId, nextThemeId);
			setThemeId((current) => (current === nextThemeId ? current : nextThemeId));
		}
	}, [deviceId, primeThemeForAuthenticatedUser]);

	React.useEffect(() => {
		const browserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
		const shouldDeferLanguageSync = authOfflineMode || browserOffline;
		if (authStatus !== 'authed') return;
		if (!prefsHydrationAttempted) return;
		if (shouldDeferLanguageSync) {
			try { window.localStorage.setItem('freemannotes.pendingLanguageSync', locale); } catch { /* best effort */ }
			return;
		}
		void (async () => {
			const updatedPref = await updateUserPreferences(deviceId, { language: locale });
			if (!updatedPref) return;
			try {
				const pendingLanguage = window.localStorage.getItem('freemannotes.pendingLanguageSync');
				if (!pendingLanguage || pendingLanguage === locale) {
					window.localStorage.removeItem('freemannotes.pendingLanguageSync');
				}
			} catch {
				// best effort
			}
		})();
	}, [authStatus, authOfflineMode, deviceId, locale, prefsHydrationAttempted]);

	const applyDevicePreferenceState = React.useCallback((next: {
		noteCardFontScale?: number | null;
		noteEditorFontScale?: number | null;
		editorToolbarMode?: EditorToolbarMode | null;
		noteCardMaxHeightPx?: number | null;
		noteCardBannerTitlePosition?: NoteCardBannerTitlePosition | null;
		checklistShowCompleted?: boolean;
		quickDeleteChecklist?: boolean;
		showMarkdownToggle?: boolean;
		noteCardClickOpens?: boolean;
		noteCardCheckboxInteractions?: boolean;
		noteCardLinkInteractions?: boolean;
		noteCardCompletedInteractions?: boolean;
	}) => {
		const legacyNoteCardInteractions = next.noteCardClickOpens !== false;
		setNoteCardFontScalePref(clampFontScale(next.noteCardFontScale ?? getDefaultNoteCardFontScale()));
		setNoteEditorFontScalePref(clampFontScale(next.noteEditorFontScale ?? getDefaultNoteEditorFontScale()));
		setEditorToolbarModePref(normalizeEditorToolbarMode(next.editorToolbarMode));
		setNoteCardMaxHeightPref(clampNoteCardMaxHeightPx(next.noteCardMaxHeightPx ?? getDefaultNoteCardMaxHeightPx()));
		setNoteCardBannerTitlePositionPref(normalizeNoteCardBannerTitlePosition(next.noteCardBannerTitlePosition));
		setChecklistShowCompletedPref(Boolean(next.checklistShowCompleted));
		setQuickDeleteChecklistPref(Boolean(next.quickDeleteChecklist));
		setShowMarkdownTogglePref(Boolean(next.showMarkdownToggle));
		setNoteCardClickOpensPref(legacyNoteCardInteractions);
		setNoteCardCheckboxInteractionsPref(next.noteCardCheckboxInteractions !== false && legacyNoteCardInteractions);
		setNoteCardLinkInteractionsPref(next.noteCardLinkInteractions !== false && legacyNoteCardInteractions);
		setNoteCardCompletedInteractionsPref(next.noteCardCompletedInteractions !== false && legacyNoteCardInteractions);
	}, []);

	const persistDevicePrefsLocally = React.useCallback((next: {
		noteCardFontScale?: number;
		noteEditorFontScale?: number;
		editorToolbarMode?: EditorToolbarMode;
		noteCardMaxHeightPx?: number;
		noteCardBannerTitlePosition?: NoteCardBannerTitlePosition;
		checklistShowCompleted?: boolean;
		quickDeleteChecklist?: boolean;
		showMarkdownToggle?: boolean;
		noteCardClickOpens?: boolean;
		noteCardCheckboxInteractions?: boolean;
		noteCardLinkInteractions?: boolean;
		noteCardCompletedInteractions?: boolean;
		updatedAt?: string;
	}) => {
		writeCachedDeviceAppearancePreferences({
			userId: authUserId ?? null,
			deviceId,
			noteCardFontScale: clampFontScale(next.noteCardFontScale ?? noteCardFontScalePref),
			noteEditorFontScale: clampFontScale(next.noteEditorFontScale ?? noteEditorFontScalePref),
			editorToolbarMode: normalizeEditorToolbarMode(next.editorToolbarMode ?? editorToolbarModePref),
			noteCardMaxHeightPx: clampNoteCardMaxHeightPx(next.noteCardMaxHeightPx ?? noteCardMaxHeightPref),
			noteCardBannerTitlePosition: normalizeNoteCardBannerTitlePosition(next.noteCardBannerTitlePosition ?? noteCardBannerTitlePositionPref),
			checklistShowCompleted: next.checklistShowCompleted ?? checklistShowCompletedPref,
			quickDeleteChecklist: next.quickDeleteChecklist ?? quickDeleteChecklistPref,
			showMarkdownToggle: next.showMarkdownToggle ?? showMarkdownTogglePref,
			noteCardClickOpens: next.noteCardClickOpens ?? noteCardClickOpensPref,
			noteCardCheckboxInteractions: next.noteCardCheckboxInteractions ?? noteCardCheckboxInteractionsPref,
			noteCardLinkInteractions: next.noteCardLinkInteractions ?? noteCardLinkInteractionsPref,
			noteCardCompletedInteractions: next.noteCardCompletedInteractions ?? noteCardCompletedInteractionsPref,
			updatedAt: next.updatedAt ?? new Date().toISOString(),
		});
	}, [authUserId, checklistShowCompletedPref, deviceId, editorToolbarModePref, noteCardBannerTitlePositionPref, noteCardCheckboxInteractionsPref, noteCardClickOpensPref, noteCardCompletedInteractionsPref, noteCardFontScalePref, noteCardLinkInteractionsPref, noteCardMaxHeightPref, noteEditorFontScalePref, quickDeleteChecklistPref, showMarkdownTogglePref]);

	const syncLocalDevicePrefsFromServer = React.useCallback((pref: UserDevicePreferences): void => {
		applyDevicePreferenceState(pref);
		persistDevicePrefsLocally({
			noteCardFontScale: pref.noteCardFontScale,
			noteEditorFontScale: pref.noteEditorFontScale,
			editorToolbarMode: pref.editorToolbarMode,
			noteCardMaxHeightPx: pref.noteCardMaxHeightPx ?? getDefaultNoteCardMaxHeightPx(),
			noteCardBannerTitlePosition: pref.noteCardBannerTitlePosition,
			checklistShowCompleted: pref.checklistShowCompleted,
			quickDeleteChecklist: pref.quickDeleteChecklist,
			showMarkdownToggle: pref.showMarkdownToggle,
			noteCardClickOpens: pref.noteCardClickOpens,
			noteCardCheckboxInteractions: pref.noteCardCheckboxInteractions,
			noteCardLinkInteractions: pref.noteCardLinkInteractions,
			noteCardCompletedInteractions: pref.noteCardCompletedInteractions,
			updatedAt: pref.updatedAt ?? new Date().toISOString(),
		});
	}, [applyDevicePreferenceState, persistDevicePrefsLocally]);

	// useLayoutEffect, not useEffect: authUserId is already known synchronously on
	// the very first render (seeded from cachedAuth, ~line 1307), but these 4
	// preference modules all start scoped to "guest" at module load (userId isn't
	// known at module-evaluation time) and only get re-scoped to the real user
	// here. A plain useEffect runs after paint, so on every single hard reload
	// there was a real window where color/pin/banner/heading-collapse reads
	// (all synchronous localStorage-backed module caches, not async) briefly hit
	// the wrong-user (guest, effectively empty) scope and rendered with no
	// preference applied — most visibly a note's color or pinned badge being
	// briefly wrong. Each scope-setter is itself fully synchronous (a plain
	// localStorage read + notifyListeners()), so running this in a layout effect
	// forces the correction (and the re-render it triggers via each module's
	// useSyncExternalStore subscribers) to happen before the browser paints,
	// instead of after.
	React.useLayoutEffect(() => {
		setUserNoteColorPreferenceScope(authUserId ?? null);
		setUserNoteBannerPreferenceScope(authUserId ?? null);
		setUserNotePinPreferenceScope(authUserId ?? null);
		setCollapsibleHeadingPreferenceScope(authUserId ?? null, deviceId ?? null);
	}, [authUserId, deviceId]);

	const pendingAppearanceSyncStorageKey = React.useMemo(
		() => `freemannotes.pendingAppearanceSync.v1:${authUserId ?? ''}:${deviceId}`,
		[authUserId, deviceId]
	);

	const hasPendingAppearanceSync = React.useCallback((): boolean => {
		if (typeof window === 'undefined') return false;
		try {
			return window.localStorage.getItem(pendingAppearanceSyncStorageKey) === '1';
		} catch {
			return false;
		}
	}, [pendingAppearanceSyncStorageKey]);

	const markPendingAppearanceSync = React.useCallback((): void => {
		if (typeof window === 'undefined') return;
		try {
			window.localStorage.setItem(pendingAppearanceSyncStorageKey, '1');
		} catch {
			// best effort
		}
	}, [pendingAppearanceSyncStorageKey]);

	const clearPendingAppearanceSync = React.useCallback((): void => {
		if (typeof window === 'undefined') return;
		try {
			window.localStorage.removeItem(pendingAppearanceSyncStorageKey);
		} catch {
			// best effort
		}
	}, [pendingAppearanceSyncStorageKey]);

	const syncPendingAppearancePreferences = React.useCallback(async (): Promise<void> => {
		if (authStatus !== 'authed' || !prefsHydrationAttempted) return;
		if (authOfflineMode || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
		if (!hasPendingAppearanceSync()) return;
		const localAppearanceSnapshot = readCachedDeviceAppearancePreferences(deviceId, authUserId);
		if (!localAppearanceSnapshot) {
			clearPendingAppearanceSync();
			return;
		}
		const updatedAppearance = await updateUserPreferences(deviceId, {
			noteCardFontScale: localAppearanceSnapshot.noteCardFontScale,
			noteEditorFontScale: localAppearanceSnapshot.noteEditorFontScale,
			editorToolbarMode: localAppearanceSnapshot.editorToolbarMode,
			noteCardMaxHeightPx: localAppearanceSnapshot.noteCardMaxHeightPx,
			noteCardBannerTitlePosition: localAppearanceSnapshot.noteCardBannerTitlePosition,
			checklistShowCompleted: localAppearanceSnapshot.checklistShowCompleted,
			quickDeleteChecklist: localAppearanceSnapshot.quickDeleteChecklist,
			showMarkdownToggle: localAppearanceSnapshot.showMarkdownToggle,
			noteCardClickOpens: localAppearanceSnapshot.noteCardClickOpens,
			noteCardCheckboxInteractions: localAppearanceSnapshot.noteCardCheckboxInteractions,
			noteCardLinkInteractions: localAppearanceSnapshot.noteCardLinkInteractions,
			noteCardCompletedInteractions: localAppearanceSnapshot.noteCardCompletedInteractions,
		});
		if (!updatedAppearance) return;
		clearPendingAppearanceSync();
		syncLocalDevicePrefsFromServer(updatedAppearance);
	}, [authOfflineMode, authStatus, authUserId, clearPendingAppearanceSync, deviceId, hasPendingAppearanceSync, prefsHydrationAttempted, syncLocalDevicePrefsFromServer]);

	const commitAppearancePreferencePatch = React.useCallback((patch: {
		noteCardFontScale?: number;
		noteEditorFontScale?: number;
		editorToolbarMode?: EditorToolbarMode;
		noteCardMaxHeightPx?: number;
		noteCardBannerTitlePosition?: NoteCardBannerTitlePosition;
		checklistShowCompleted?: boolean;
		quickDeleteChecklist?: boolean;
		showMarkdownToggle?: boolean;
		noteCardClickOpens?: boolean;
		noteCardCheckboxInteractions?: boolean;
		noteCardLinkInteractions?: boolean;
		noteCardCompletedInteractions?: boolean;
	}): void => {
		persistDevicePrefsLocally(patch);
		if (authStatus !== 'authed' || !prefsHydrationAttempted) return;
		const browserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
		if (authOfflineMode || browserOffline) {
			markPendingAppearanceSync();
			return;
		}
		void (async () => {
			const updated = await updateUserPreferences(deviceId, patch);
			if (!updated) {
				markPendingAppearanceSync();
				return;
			}
			clearPendingAppearanceSync();
			syncLocalDevicePrefsFromServer(updated);
		})();
	}, [authOfflineMode, authStatus, clearPendingAppearanceSync, deviceId, markPendingAppearanceSync, persistDevicePrefsLocally, prefsHydrationAttempted, syncLocalDevicePrefsFromServer]);

	const handleNoteCardFontScaleChange = React.useCallback((nextScale: number) => {
		const normalized = clampFontScale(nextScale);
		setNoteCardFontScalePref(normalized);
		persistDevicePrefsLocally({ noteCardFontScale: normalized });
	}, [persistDevicePrefsLocally]);

	const commitNoteCardFontScaleChange = React.useCallback((nextScale: number) => {
		const normalized = clampFontScale(nextScale);
		setNoteCardFontScalePref(normalized);
		commitAppearancePreferencePatch({ noteCardFontScale: normalized });
	}, [commitAppearancePreferencePatch]);

	const handleNoteEditorFontScaleChange = React.useCallback((nextScale: number) => {
		const normalized = clampFontScale(nextScale);
		setNoteEditorFontScalePref(normalized);
		persistDevicePrefsLocally({ noteEditorFontScale: normalized });
	}, [persistDevicePrefsLocally]);

	const commitNoteEditorFontScaleChange = React.useCallback((nextScale: number) => {
		const normalized = clampFontScale(nextScale);
		setNoteEditorFontScalePref(normalized);
		commitAppearancePreferencePatch({ noteEditorFontScale: normalized });
	}, [commitAppearancePreferencePatch]);

	const handleNoteCardMaxHeightChange = React.useCallback((nextHeight: number) => {
		const normalized = clampNoteCardMaxHeightPx(nextHeight);
		setNoteCardMaxHeightPref(normalized);
		persistDevicePrefsLocally({ noteCardMaxHeightPx: normalized });
	}, [persistDevicePrefsLocally]);

	const commitNoteCardMaxHeightChange = React.useCallback((nextHeight: number) => {
		const normalized = clampNoteCardMaxHeightPx(nextHeight);
		setNoteCardMaxHeightPref(normalized);
		commitAppearancePreferencePatch({ noteCardMaxHeightPx: normalized });
	}, [commitAppearancePreferencePatch]);

	const handleNoteCardBannerTitlePositionChange = React.useCallback((nextPosition: NoteCardBannerTitlePosition) => {
		const normalized = normalizeNoteCardBannerTitlePosition(nextPosition);
		setNoteCardBannerTitlePositionPref(normalized);
		persistDevicePrefsLocally({ noteCardBannerTitlePosition: normalized });
	}, [persistDevicePrefsLocally]);

	const commitNoteCardBannerTitlePositionChange = React.useCallback((nextPosition: NoteCardBannerTitlePosition) => {
		const normalized = normalizeNoteCardBannerTitlePosition(nextPosition);
		setNoteCardBannerTitlePositionPref(normalized);
		commitAppearancePreferencePatch({ noteCardBannerTitlePosition: normalized });
	}, [commitAppearancePreferencePatch]);

	const commitChecklistShowCompletedPref = React.useCallback((next: boolean) => {
		setChecklistShowCompletedPref(next);
		commitAppearancePreferencePatch({ checklistShowCompleted: next });
	}, [commitAppearancePreferencePatch]);

	const commitQuickDeleteChecklistPref = React.useCallback((next: boolean) => {
		setQuickDeleteChecklistPref(next);
		commitAppearancePreferencePatch({ quickDeleteChecklist: next });
	}, [commitAppearancePreferencePatch]);

	const commitShowMarkdownTogglePref = React.useCallback((next: boolean) => {
		setShowMarkdownTogglePref(next);
		commitAppearancePreferencePatch({ showMarkdownToggle: next });
	}, [commitAppearancePreferencePatch]);

	const commitEditorToolbarModePref = React.useCallback((next: EditorToolbarMode) => {
		const normalized = normalizeEditorToolbarMode(next);
		setEditorToolbarModePref(normalized);
		commitAppearancePreferencePatch({ editorToolbarMode: normalized });
	}, [commitAppearancePreferencePatch]);

	const commitNoteCardClickOpensPref = React.useCallback((next: boolean) => {
		setNoteCardClickOpensPref(next);
		commitAppearancePreferencePatch({ noteCardClickOpens: next });
	}, [commitAppearancePreferencePatch]);

	const commitNoteCardCheckboxInteractionsPref = React.useCallback((next: boolean) => {
		setNoteCardCheckboxInteractionsPref(next);
		commitAppearancePreferencePatch({ noteCardCheckboxInteractions: next });
	}, [commitAppearancePreferencePatch]);

	const commitNoteCardLinkInteractionsPref = React.useCallback((next: boolean) => {
		setNoteCardLinkInteractionsPref(next);
		commitAppearancePreferencePatch({ noteCardLinkInteractions: next });
	}, [commitAppearancePreferencePatch]);

	const commitNoteCardCompletedInteractionsPref = React.useCallback((next: boolean) => {
		setNoteCardCompletedInteractionsPref(next);
		commitAppearancePreferencePatch({ noteCardCompletedInteractions: next });
	}, [commitAppearancePreferencePatch]);

	const sidebarWorkspacesRef = React.useRef<readonly SidebarWorkspaceListItem[]>([]);
	const handleWorkspaceActivatedRef = React.useRef<(workspaceId: string) => void>(() => undefined);

	const refreshActiveWorkspace = React.useCallback(async () => {
		if (!authWorkspaceId) {
			setActiveWorkspaceName(null);
			setActiveWorkspaceSystemKind(null);
			return;
		}
		const localWorkspace = sidebarWorkspacesRef.current.find((workspace) => workspace.id === authWorkspaceId);
		if (localWorkspace) {
			setActiveWorkspaceName(getWorkspaceDisplayName(localWorkspace, t));
			setActiveWorkspaceSystemKind(localWorkspace.systemKind ?? null);
		}
		if (authStatus !== 'authed' || authOfflineMode) {
			return;
		}
		try {
			const res = await fetch('/api/workspace', { credentials: 'include' });
			const contentType = String(res.headers.get('content-type') || '').toLowerCase();
			if (!res.ok || !contentType.includes('application/json')) {
				return;
			}
			const body = await res.json().catch(() => null);
			// Guard: if the server returns a different workspace than the locally-selected one,
			// the server session is stale (e.g. an offline workspace switch is still being
			// activated). Skip updating the label to avoid a transient flip to the old name.
			if (body?.id && String(body.id) !== authWorkspaceId) {
				return;
			}
			if (authUserId && body?.id) {
				await cacheWorkspaceDetails({
					workspace: {
						id: String(body.id),
						name: typeof body.name === 'string' ? body.name : '',
						ownerUserId: typeof body.ownerUserId === 'string' ? body.ownerUserId : null,
						createdAt: typeof body.createdAt === 'string' ? body.createdAt : null,
						updatedAt: typeof body.updatedAt === 'string' ? body.updatedAt : null,
					},
					userId: authUserId,
					role: body?.role ? normalizeWorkspaceRole(body.role) : null,
				});
			}
			setActiveWorkspaceName(getWorkspaceDisplayName({
				name: typeof body?.name === 'string' ? body.name : null,
				ownerUserId: typeof body?.ownerUserId === 'string' ? body.ownerUserId : null,
				systemKind: typeof body?.systemKind === 'string' ? body.systemKind : null,
			}, t));
		} catch {
			// Keep the locally cached name on screen when the server is unavailable.
		}
	}, [authOfflineMode, authStatus, authUserId, authWorkspaceId, t]);

	const refreshActiveWorkspaceRef = React.useRef(refreshActiveWorkspace);

	React.useEffect(() => {
		refreshActiveWorkspaceRef.current = refreshActiveWorkspace;
	}, [refreshActiveWorkspace]);

	// Stable refs for callbacks that change identity on every preference change.
	// Using refs prevents the prefs hydration effect from re-firing every time
	// the user moves a preference slider (which would race-fetch stale server
	// values and potentially reset in-flight local changes).
	const syncLocalDevicePrefsFromServerRef = React.useRef(syncLocalDevicePrefsFromServer);
	React.useEffect(() => {
		syncLocalDevicePrefsFromServerRef.current = syncLocalDevicePrefsFromServer;
	}, [syncLocalDevicePrefsFromServer]);

	const persistDevicePrefsLocallyRef = React.useRef(persistDevicePrefsLocally);
	React.useEffect(() => {
		persistDevicePrefsLocallyRef.current = persistDevicePrefsLocally;
	}, [persistDevicePrefsLocally]);

	const syncPendingAppearancePreferencesRef = React.useRef(syncPendingAppearancePreferences);
	React.useEffect(() => {
		syncPendingAppearancePreferencesRef.current = syncPendingAppearancePreferences;
	}, [syncPendingAppearancePreferences]);

	const flushPendingReminderMutationsRef = React.useRef(flushPendingReminderMutations);
	React.useEffect(() => {
		flushPendingReminderMutationsRef.current = flushPendingReminderMutations;
	}, [flushPendingReminderMutations]);

	const confirmActivatedWorkspaceSession = React.useCallback(async (workspaceId: string): Promise<void> => {
		// Workspace activation flips the server-side session before the client should
		// reconnect Yjs rooms against the new workspace namespace.
		for (let attempt = 0; attempt < 3; attempt++) {
			try {
				// Bracketed by the same disable/enable pair in activateWorkspaceFromSidebar, and
				// three attempts are worth nothing if the first one never settles.
				const res = await fetchWithTimeout('/api/workspace', {
					credentials: 'include',
					timeoutMs: WORKSPACE_ACTIVATE_TIMEOUT_MS,
					requestName: 'workspace-session-confirm',
				});
				const contentType = String(res.headers.get('content-type') || '').toLowerCase();
				if (res.ok && contentType.includes('application/json')) {
					const body = await res.json().catch(() => null);
					if (body?.id && String(body.id) === workspaceId) {
						return;
					}
				}
			} catch {
				// Best effort only. The activation request already succeeded.
			}
			if (attempt < 2) {
				await new Promise<void>((resolve) => {
					window.setTimeout(resolve, 120);
				});
			}
		}
	}, []);

	React.useEffect(() => {
		if (authStatus !== 'authed') return;
		void refreshActiveWorkspace();
	}, [authStatus, authWorkspaceId, refreshActiveWorkspace]);

	// Reset user-scoped suggestion caches whenever the authenticated identity changes.
	// This prevents a logged-out user's cached workspace members and prior collaborators
	// from appearing in the @ mention dropdown for the next user who logs in on the same device.
	React.useEffect(() => {
		if (!authUserId) return;
		initPriorCollaboratorsForUser(authUserId);
		initMentionPeopleForUser(authUserId);
		initPendingSelfMentionsForUser(authUserId);
		setPendingSelfMentions(getPendingSelfMentions());
		initWorkspaceMembersCacheForUser(authUserId);
		// Proactively refresh in the background so the @ dropdown is ready before the user types.
		void refreshUserAvatarsCache();
		// Refresh the prior collaborators cache so note-share collaborators are available
		// offline even if the user has never opened the @ dropdown in the current session.
		void refreshPriorCollaboratorsCache();
	}, [authUserId]);

	const restoreCachedAuthSession = React.useCallback((): boolean => {
		// Offline-auth branch: reuse the last authenticated user/workspace so IndexedDB
		// notes and cached workspace metadata stay available while the backend is unreachable.
		const cached = readAuthCache();
		const cachedWorkspaceSelection = readWorkspaceSelectionCache();
		if (!cached) return false;
		const restoredWorkspaceId = cachedWorkspaceSelection?.userId === cached.userId
			? cachedWorkspaceSelection.workspaceId
			: cached.workspaceId;
		primeThemeForAuthenticatedUser(cached.userId);
		setAuthStatus('authed');
		setAuthUserId(cached.userId);
		setAuthUserRole(cached.role ?? null);
		setAuthProfileImage(cached.profileImage);
		setAuthWorkspaceId(restoredWorkspaceId);
		setAuthOfflineMode(true);
		writeWorkspaceSelectionCache({ userId: cached.userId, workspaceId: restoredWorkspaceId });
		manager.setWebsocketEnabled(false, 'restoreCachedAuthSession');
		manager.setActiveWorkspaceId(restoredWorkspaceId);
		return true;
	}, [manager, primeThemeForAuthenticatedUser]);

	// Read through a ref so probeSession doesn't change, and re-run everything that depends on it,
	// whenever the language does.
	const authRefusalTextRef = React.useRef({ t, locale });
	authRefusalTextRef.current = { t, locale };
	// Set while this device is asking the server to sign out the others. Its own sockets are closed
	// too, and the new cookie that keeps it signed in arrives with that request's answer, which on a
	// slow link can land after the close does. Asking "am I still signed in?" before then would get
	// "no" and sign this device out as well, so the question waits for the answer.
	const signingOutOtherDevicesRef = React.useRef<Promise<unknown> | null>(null);
	const probeSession = React.useCallback(
		async (opts?: { allowOfflineRestore?: boolean }) => {
			// Session probe:
			// - If authenticated, enable websocket sync.
			// - If offline and we have a cached session+workspace, restore it so the
			//   user can access their offline IndexedDB notes.
			const allowOfflineRestore = opts?.allowOfflineRestore ?? true;
			try {
				// This is the only thing that ever moves authStatus out of 'loading', and
				// while it's loading the whole app renders nothing but the splash div — a
				// stalled-but-never-rejecting fetch (the "technically online" mobile network
				// state the rest of this codebase already guards against elsewhere) used to
				// leave every user on a permanent blank screen with no way out but a reload.
				// A hard timeout turns that hang into a real rejection, which the existing
				// catch block below already handles correctly (falls back to the cached
				// offline session).
				const res = await fetchWithTimeout(`/api/auth/me?deviceId=${encodeURIComponent(deviceId)}`, {
					credentials: 'include',
					timeoutMs: 8000,
					requestName: 'auth-me-probe',
				});
				const contentType = String(res.headers.get('content-type') || '').toLowerCase();
				if (!res.ok || !contentType.includes('application/json')) {
					const isExplicitUnauth = res.status === 401 || res.status === 403;
					if (!isExplicitUnauth && allowOfflineRestore && restoreCachedAuthSession()) {
						return;
					}
					// The server's own "not signed in" (not a proxy's page): an offline start must not bring it back.
					if (saysSignedOut({ status: res.status, contentType, userId: null })) clearAuthCache();
					setAuthStatus('unauth');
					setAuthUserId(null);
					setAuthUserRole(null);
					setAuthProfileImage(null);
					setAuthWorkspaceId(null);
					setAuthOfflineMode(false);
					manager.setActiveWorkspaceId(null);
					manager.setWebsocketEnabled(false, 'probeSession');
					return;
				}

				const body = await res.json().catch(() => null);
				const userId = body?.user?.id ? String(body.user.id) : '';
				const profileImage = body?.user?.profileImage ? String(body.user.profileImage) : null;
				const role = body?.user?.role ? normalizeGlobalUserRole(body.user.role) : null;
				const workspaceId = body?.workspaceId ? String(body.workspaceId) : null;
				if (!userId) {
					// Signed out from somewhere else (a password reset, another device, an admin): say so
					// on the sign-in screen rather than just dropping them there.
					const { t: translate, locale: currentLocale } = authRefusalTextRef.current;
					const endedBecause = describeAuthRefusal(body, translate, currentLocale);
					if (endedBecause) setAuthError(endedBecause);
					// Signed out means signed out, offline too: without this the next start with no
					// connection restored the session from the cache and opened everything (attack review H3).
					if (saysSignedOut({ status: res.status, contentType, userId: null })) clearAuthCache();
					setAuthStatus('unauth');
					setAuthUserId(null);
					setAuthUserRole(null);
					setAuthProfileImage(null);
					setAuthIsSupporter(false);
					setAuthSupporterShowPublic(false);
					setAuthWorkspaceId(null);
					setAuthOfflineMode(false);
					manager.setActiveWorkspaceId(null);
					manager.setWebsocketEnabled(false, 'probeSession#2');
					return;
				}

				// Preserve the locally selected workspace (e.g. an offline switch) rather than
				// unconditionally reverting to the server's active workspace on reconnect.
				const existingSelection = readWorkspaceSelectionCache();
				const effectiveWorkspaceId =
					existingSelection?.userId === userId && existingSelection?.workspaceId
						? existingSelection.workspaceId
						: workspaceId;
				await primeAuthenticatedThemeBeforeWorkspaceLoad(userId);
				setAuthStatus('authed');
				setAuthUserId(userId);
				setAuthUserRole(role);
				setAuthProfileImage(profileImage);
				setAuthIsSupporter(body?.user?.isSupporter === true);
				setAuthSupporterShowPublic(body?.user?.supporterShowPublic === true);
				setAuthWorkspaceId(effectiveWorkspaceId);
				setAuthOfflineMode(false);
				writeAuthCache({ v: 1, userId, workspaceId: effectiveWorkspaceId, profileImage, role });
				// Your own name, for things that carry an author offline (PDF callouts and stamps).
				updateKnownUserCache([body.user]);
				// Keep the local workspace-selection cache warm even when the user never
				// explicitly switches workspaces on this device. Refresh bootstrap may
				// otherwise fall back to a transient server-side workspace cookie.
				writeWorkspaceSelectionCache({ userId, workspaceId: effectiveWorkspaceId });
				// If the local selection differs from the server's active workspace (e.g. an
				// offline switch that has not been synced yet), we MUST activate workspace B on
				// the server before enabling WebSocket sync. Enabling WS before activation
				// completes causes the server to reject the workspace B room names with
				// "forbidden namespace" errors, which triggers an infinite reconnect storm.
				if (effectiveWorkspaceId && effectiveWorkspaceId !== workspaceId) {
					// Keep WS disabled while we re-activate on the server. Only enabling WS
					// AFTER activation completes prevents "forbidden namespace" loops where
					// the client opens workspace-B rooms before the server session is updated.
					manager.setWebsocketEnabled(false, 'probeSession#3');
					// Point the manager at the intended workspace only after WS is disabled,
					// otherwise it eagerly opens the new registry rooms against the old cookie.
					manager.setActiveWorkspaceId(effectiveWorkspaceId);

					// Flush offline edits from EVERY workspace that has local IndexedDB data,
					// not just the server's current one. While offline the user may have switched
					// between many workspaces and edited notes in each. The WS auth is tied to the
					// server session, so we must activate each workspace in turn, flush its edits,
					// then move on — and finally activate the desired target workspace.
					const localWorkspaceIds = await resolveFlushableWorkspaceIds(manager, userId, deviceId);
					// Exclude the target workspace — it will sync normally once its session is active.
					const idsToFlush = localWorkspaceIds.filter((id) => id !== effectiveWorkspaceId);

					// Flush the server's currently-authorized workspace first (no activation needed).
					if (workspaceId && idsToFlush.includes(workspaceId)) {
						await manager.flushPreviousWorkspaceEdits(workspaceId, 5_000);
					}

					// For every other workspace with local data, activate on server then flush.
					let flushNetworkFailed = false;
					for (const wsId of idsToFlush.filter((id) => id !== workspaceId)) {
						try {
							const res = await fetchWithTimeout(
								`/api/workspaces/${encodeURIComponent(wsId)}/activate`,
								{
									method: 'POST',
									credentials: 'include',
									headers: { 'Content-Type': 'application/json' },
									body: JSON.stringify({ deviceId }),
									timeoutMs: WORKSPACE_ACTIVATE_TIMEOUT_MS,
									requestName: 'workspace-activate-flush',
								}
							);
							if (!res.ok) continue; // Lost access to this workspace — skip it.
						} catch {
							flushNetworkFailed = true;
							break; // Network dropped — stop flushing.
						}
						await manager.flushPreviousWorkspaceEdits(wsId, 5_000);
					}

					if (flushNetworkFailed) {
						// Network went down mid-flush — treat as offline, preserve local selection.
						setAuthOfflineMode(true);
						manager.setWebsocketEnabled(false, 'probeSession#4');
					} else {
						// All preceding workspaces flushed. Now activate the target workspace.
						let activatedWorkspaceId: string | null = effectiveWorkspaceId;
						let activationNetworkError = false;
						try {
							const activateRes = await fetchWithTimeout(
								`/api/workspaces/${encodeURIComponent(effectiveWorkspaceId)}/activate`,
								{
									method: 'POST',
									credentials: 'include',
									headers: { 'Content-Type': 'application/json' },
									body: JSON.stringify({ deviceId }),
									timeoutMs: WORKSPACE_ACTIVATE_TIMEOUT_MS,
									requestName: 'workspace-activate-target',
								}
							);
							if (!activateRes.ok) {
								// Server explicitly rejected B (403/404/etc): revert to server's workspace.
								activatedWorkspaceId = workspaceId;
							}
						} catch {
							// Network error: the server is genuinely unreachable (the /api/auth/me
							// response was likely served from the service-worker cache). Keep the
							// locally-selected workspace and go into offline mode instead of reverting
							// to the stale server workspace.
							activationNetworkError = true;
						}

						if (activationNetworkError) {
							// Treat as offline: preserve the locally-selected workspace and disable sync.
							setAuthOfflineMode(true);
							manager.setWebsocketEnabled(false, 'probeSession#5');
						} else if (activatedWorkspaceId !== effectiveWorkspaceId) {
							// Server rejected target: revert so WS rooms align with existing session.
							manager.setActiveWorkspaceId(activatedWorkspaceId);
							setAuthWorkspaceId(activatedWorkspaceId);
							writeAuthCache({ v: 1, userId, workspaceId: activatedWorkspaceId, profileImage, role });
							writeWorkspaceSelectionCache({ userId, workspaceId: activatedWorkspaceId });
							manager.setWebsocketEnabled(Boolean(activatedWorkspaceId), 'probeSession#6');
						} else {
							manager.setWebsocketEnabled(Boolean(effectiveWorkspaceId), 'probeSession#7');
						}
					}
				} else {
					manager.setActiveWorkspaceId(effectiveWorkspaceId);
					// This branch means the target workspace already matches the server's —
					// the overwhelmingly common reconnect case (nothing switched while
					// offline). But that equality alone doesn't prove every OTHER local
					// workspace is already synced: a workspace created/edited fully offline
					// and then switched away from before reconnecting has local IndexedDB
					// data yet was never activated on the server this session, so its
					// Document row is never created — anything queued against it (note
					// edits, link-preview fetches) 403s on every retry forever. Detect that
					// narrow case and reconcile it the same way the branch above does for a
					// genuine workspace switch; the common single-workspace case below skips
					// straight to enabling WS exactly as before, with no extra cost.
					const localWorkspaceIds = await resolveFlushableWorkspaceIds(manager, userId, deviceId);
					const targetWorkspaceId: string | null = effectiveWorkspaceId;
					const idsToFlush = targetWorkspaceId
						? localWorkspaceIds.filter((id) => id !== targetWorkspaceId)
						: [];
					if (!targetWorkspaceId || idsToFlush.length === 0) {
						manager.setWebsocketEnabled(Boolean(effectiveWorkspaceId), 'probeSession#8');
					} else {
						manager.setWebsocketEnabled(false, 'probeSession#9');
						let flushNetworkFailed = false;
						for (const wsId of idsToFlush) {
							try {
								const res = await fetchWithTimeout(
									`/api/workspaces/${encodeURIComponent(wsId)}/activate`,
									{
										method: 'POST',
										credentials: 'include',
										headers: { 'Content-Type': 'application/json' },
										body: JSON.stringify({ deviceId }),
										timeoutMs: WORKSPACE_ACTIVATE_TIMEOUT_MS,
										requestName: 'workspace-activate-flush',
									}
								);
								if (!res.ok) continue; // Lost access to this workspace — skip it.
							} catch {
								flushNetworkFailed = true;
								break; // Network dropped — stop flushing, try again next reconnect.
							}
							await manager.flushPreviousWorkspaceEdits(wsId, 5_000);
						}
						if (flushNetworkFailed) {
							setAuthOfflineMode(true);
							manager.setWebsocketEnabled(false, 'probeSession#10');
						} else {
							// Every activate() call above repointed the server session at a
							// DIFFERENT workspace to flush it — re-point it back at the real
							// target before re-enabling WS.
							try {
								const activateRes = await fetchWithTimeout(
									`/api/workspaces/${encodeURIComponent(targetWorkspaceId)}/activate`,
									{
										method: 'POST',
										credentials: 'include',
										headers: { 'Content-Type': 'application/json' },
										body: JSON.stringify({ deviceId }),
										timeoutMs: WORKSPACE_ACTIVATE_TIMEOUT_MS,
										requestName: 'workspace-activate-target',
									}
								);
								if (!activateRes.ok) {
									// The server refused to activate the workspace we want - 403, 404, a 5xx, or a
									// captive portal answering with HTML. Sync has to stay off either way: opening
									// this workspace's rooms against a session pointed somewhere else is exactly
									// what produces the forbidden-namespace storm.
									//
									// But "off" with nothing watching is how edits get stranded for hours. The
									// recovery probe only runs while authOfflineMode is true, and it was set false
									// much earlier in this function - so this branch used to turn sync off, return
									// normally without throwing, and leave no loop anywhere to try again. The catch
									// just below already does the right thing for a DROPPED activation; a REFUSED
									// one is no more permanent, so it gets the same treatment.
									setAuthOfflineMode(true);
								}
								manager.setWebsocketEnabled(activateRes.ok, 'probeSession#11');
								// The unconditional flushQueuedNoteLinkSync effect elsewhere fires
								// as soon as authStatus flips to 'authed' — which happens well
								// before this reconciliation loop finishes — so its one un-retried
								// attempt would still 403 against a workspace whose Document row
								// we only just created above. Retry right now that it can actually
								// succeed, instead of waiting for the next reload or online event.
								if (activateRes.ok) void flushQueuedNoteLinkSync(userId);
							} catch {
								setAuthOfflineMode(true);
								manager.setWebsocketEnabled(false, 'probeSession#12');
							}
						}
					}
				}
			} catch {
				// Treat transport failures and unreachable backends like offline mode when
				// we have a cached session, even if the browser still reports "online".
				if (allowOfflineRestore && restoreCachedAuthSession()) {
					return;
				}

				setAuthStatus('unauth');
				setAuthUserId(null);
				setAuthUserRole(null);
				setAuthProfileImage(null);
				setAuthWorkspaceId(null);
				setAuthOfflineMode(false);
				manager.setActiveWorkspaceId(null);
				manager.setWebsocketEnabled(false, 'probeSession#13');
			}
		},
		[deviceId, manager, primeAuthenticatedThemeBeforeWorkspaceLoad, restoreCachedAuthSession]
	);
	// For the metadata socket, which is set up once and mustn't be torn down just to see a new probeSession.
	const probeSessionRef = React.useRef(probeSession);
	probeSessionRef.current = probeSession;

	/**
	 * Signs out every other device on this account; this one stays in. Returns false when the server
	 * couldn't be reached or said no, and nothing changed.
	 */
	const signOutOtherDevices = React.useCallback(async (): Promise<boolean> => {
		const request = fetchWithTimeout('/api/auth/sign-out-others', {
			method: 'POST',
			credentials: 'include',
			timeoutMs: 30000,
			requestName: 'sign-out-others',
		});
		signingOutOtherDevicesRef.current = request;
		try {
			return (await request).ok;
		} catch {
			return false;
		} finally {
			if (signingOutOtherDevicesRef.current === request) signingOutOtherDevicesRef.current = null;
		}
	}, []);
	signOutOthersFromDeviceCheckRef.current = signOutOtherDevices;

	const refreshAuthenticatedProfile = React.useCallback(async (): Promise<string | null> => {
		if (authStatus !== 'authed') return null;
		try {
			const res = await fetch(`/api/auth/me?deviceId=${encodeURIComponent(deviceId)}`, {
				credentials: 'include',
			});
			const contentType = String(res.headers.get('content-type') || '').toLowerCase();
			if (!res.ok || !contentType.includes('application/json')) return null;

			const body = await res.json().catch(() => null);
			const userId = body?.user?.id ? String(body.user.id) : null;
			if (!userId) return null;
			const profileImage = body?.user?.profileImage ? String(body.user.profileImage) : null;
			const role = body?.user?.role ? normalizeGlobalUserRole(body.user.role) : null;
			const workspaceId = body?.workspaceId ? String(body.workspaceId) : null;

			const existingSelection = readWorkspaceSelectionCache();
			const effectiveWorkspaceId =
				existingSelection?.userId === userId && existingSelection?.workspaceId
					? existingSelection.workspaceId
					: workspaceId;
			setAuthUserId(userId);
			setAuthUserRole(role);
			setAuthProfileImage(profileImage);
			setAuthWorkspaceId(effectiveWorkspaceId);
			setAuthStatus('authed');
			setAuthOfflineMode(false);
			if (effectiveWorkspaceId && effectiveWorkspaceId !== workspaceId) {
				manager.setWebsocketEnabled(false, 'refreshAuthenticatedProfile');
			}
			manager.setActiveWorkspaceId(effectiveWorkspaceId);
			manager.setWebsocketEnabled(Boolean(effectiveWorkspaceId) && effectiveWorkspaceId === workspaceId, 'refreshAuthenticatedProfile#2');
			writeAuthCache({ v: 1, userId, workspaceId: effectiveWorkspaceId, profileImage, role });
			writeWorkspaceSelectionCache({ userId, workspaceId: effectiveWorkspaceId });
			updateKnownUserCache([body.user]);
			return profileImage;
		} catch {
			return null;
		}
	}, [authStatus, deviceId, manager]);

	const refreshAuthenticatedProfileRef = React.useRef(refreshAuthenticatedProfile);

	React.useEffect(() => {
		refreshAuthenticatedProfileRef.current = refreshAuthenticatedProfile;
	}, [refreshAuthenticatedProfile]);

	// The workspace is now pre-seeded at DocumentManager construction time
	// (via initialWorkspaceId in main.tsx). This avoids the race where child
	// effects (NoteGrid) start awaiting registry data before this parent
	// effect can call setActiveWorkspaceId. No eager effect needed here.

	React.useEffect(() => {
		let cancelled = false;
		(async () => {
			await probeSession({ allowOfflineRestore: true });
			if (cancelled) return;
		})();
		return () => {
			cancelled = true;
		};
	}, [probeSession]);

	React.useEffect(() => {
		if (authStatus !== 'authed') {
			setPrefsHydrationAttempted(false);
			setGridPrefsApplied(false);
			return;
		}
		if (authOfflineMode) {
			const cachedAppearance = readCachedDeviceAppearancePreferences(deviceId, authUserId);
			if (cachedAppearance) {
				applyDevicePreferenceState(cachedAppearance);
			}
			setGridPrefsApplied(true);
			setPrefsHydrationAttempted(true);
			return;
		}
		let cancelled = false;
		(async () => {
			const localSnapshotPromise = authUserId ? readCachedWorkspaceSnapshot(authUserId, deviceId).catch(() => null) : Promise.resolve(null);
			const localAppearanceSnapshot = readCachedDeviceAppearancePreferences(deviceId, authUserId);
			const prefetched = prefetchedAuthPreferencesRef.current;
			prefetchedAuthPreferencesRef.current = null;
			let pref = prefetched && prefetched.userId === authUserId
				? prefetched
				: await fetchUserPreferences(deviceId);
			if (cancelled) return;
			if (pref) {
				const localNoteColorPrefs = getUserNoteColorPrefsSnapshot();
				const localNoteBannerPrefs = getUserNoteBannerPrefsSnapshot();
				const localNotePinPrefs = getNotePinPrefsSnapshot();
				if (
					Object.keys(localNoteColorPrefs).length > 0
					&& Object.keys(pref.noteColorsByNoteId || {}).length === 0
				) {
					const updatedNoteColorPrefs = await updateUserPreferences(deviceId, {
						noteColorsByNoteId: localNoteColorPrefs,
					});
					if (cancelled) return;
					if (updatedNoteColorPrefs) {
						pref = updatedNoteColorPrefs;
					}
				}
				if (
					Object.keys(localNoteBannerPrefs).length > 0
					&& Object.keys(pref.noteBannersByNoteId || {}).length === 0
				) {
					const updatedNoteBannerPrefs = await updateUserPreferences(deviceId, {
						noteBannersByNoteId: localNoteBannerPrefs,
					});
					if (cancelled) return;
					if (updatedNoteBannerPrefs) {
						pref = updatedNoteBannerPrefs;
					}
				}
				if (
					Object.keys(localNotePinPrefs).length > 0
					&& Object.keys(pref.notePinsByDocId || {}).length === 0
				) {
					const updatedNotePinPrefs = await updateUserPreferences(deviceId, {
						notePinsByDocId: localNotePinPrefs,
					});
					if (cancelled) return;
					if (updatedNotePinPrefs) {
						pref = updatedNotePinPrefs;
					}
				}
				// The per-note preferences that change what the GRID draws, applied the moment they
				// arrive. They used to wait at the bottom of this function, behind the workspace
				// selection's IndexedDB write below, and on a fresh login that write queues behind
				// every note's own IndexedDB setup: measured, pins reached the grid 12-24s after the
				// response did. A pinned note then sat down in the grid for that long and jumped to
				// the top, shifting every card after it by a column. Nothing below changes these.
				seedNoteCardCompletedExpandedByNoteId(pref.noteCardCompletedExpandedByNoteId || {});
				replaceCollapsedRichHeadingPrefs(pref.collapsedRichHeadingIds || {});
				replaceUserNoteColorPrefs(pref.noteColorsByNoteId || {});
				replaceUserNoteBannerPrefs(pref.noteBannersByNoteId || {});
				replaceUserNotePinPrefs(pref.notePinsByDocId || {});
				// Card size and text size, straight away too, for the same reason: they decide how tall
				// every card is, and they used to wait behind the IndexedDB work below.
				const localAppearanceNewer = Boolean(
					localAppearanceSnapshot && isLocalAppearancePreferenceNewer(localAppearanceSnapshot.updatedAt, pref.updatedAt)
				);
				const pendingAppearanceSync = hasPendingAppearanceSync();
				if (localAppearanceSnapshot && (localAppearanceNewer || pendingAppearanceSync)) {
					applyDevicePreferenceState(localAppearanceSnapshot);
					const updatedAppearance = await updateUserPreferences(deviceId, {
						noteCardFontScale: localAppearanceSnapshot.noteCardFontScale,
						noteEditorFontScale: localAppearanceSnapshot.noteEditorFontScale,
						editorToolbarMode: localAppearanceSnapshot.editorToolbarMode,
						noteCardMaxHeightPx: localAppearanceSnapshot.noteCardMaxHeightPx,
						noteCardBannerTitlePosition: localAppearanceSnapshot.noteCardBannerTitlePosition,
						checklistShowCompleted: localAppearanceSnapshot.checklistShowCompleted,
						quickDeleteChecklist: localAppearanceSnapshot.quickDeleteChecklist,
						showMarkdownToggle: localAppearanceSnapshot.showMarkdownToggle,
						noteCardClickOpens: localAppearanceSnapshot.noteCardClickOpens,
						noteCardCheckboxInteractions: localAppearanceSnapshot.noteCardCheckboxInteractions,
						noteCardLinkInteractions: localAppearanceSnapshot.noteCardLinkInteractions,
						noteCardCompletedInteractions: localAppearanceSnapshot.noteCardCompletedInteractions,
					});
					if (!cancelled && updatedAppearance) {
						clearPendingAppearanceSync();
						syncLocalDevicePrefsFromServerRef.current(updatedAppearance);
					}
				} else if (pref.noteCardMaxHeightPx == null) {
					// Fresh device: server has no saved card height → apply device-aware
					// defaults and persist them so subsequent logins use the real values.
					const freshDefaults = {
						noteCardMaxHeightPx: getDefaultNoteCardMaxHeightPx(),
						noteCardFontScale: getDefaultNoteCardFontScale(),
						noteEditorFontScale: getDefaultNoteEditorFontScale(),
						noteCardBannerTitlePosition: getDefaultNoteCardBannerTitlePosition(),
					};
					applyDevicePreferenceState({ ...pref, ...freshDefaults });
					persistDevicePrefsLocallyRef.current({
						noteCardFontScale: freshDefaults.noteCardFontScale,
						noteEditorFontScale: freshDefaults.noteEditorFontScale,
						editorToolbarMode: pref.editorToolbarMode ?? 'full',
						noteCardMaxHeightPx: freshDefaults.noteCardMaxHeightPx,
						noteCardBannerTitlePosition: freshDefaults.noteCardBannerTitlePosition,
						checklistShowCompleted: pref.checklistShowCompleted ?? false,
						quickDeleteChecklist: pref.quickDeleteChecklist ?? false,
						showMarkdownToggle: pref.showMarkdownToggle ?? false,
						noteCardClickOpens: pref.noteCardClickOpens ?? true,
						noteCardCheckboxInteractions: pref.noteCardCheckboxInteractions ?? true,
						noteCardLinkInteractions: pref.noteCardLinkInteractions ?? true,
						noteCardCompletedInteractions: pref.noteCardCompletedInteractions ?? true,
						updatedAt: new Date().toISOString(),
					});
					if (!cancelled) {
						void updateUserPreferences(deviceId, freshDefaults);
					}
				} else {
					clearPendingAppearanceSync();
					syncLocalDevicePrefsFromServerRef.current(pref);
				}
				// Everything that shapes the grid is applied: the first screen may now be shown
				// (NoteGrid's preferencesReady). prefsHydrationAttempted still waits for the rest.
				setGridPrefsApplied(true);
				// Only the workspace selection below needs this device's cached copy. It was read before
				// the preferences were even looked at, and on a fresh login that read queues behind every
				// note's own IndexedDB setup: measured, it held all of the above back by 13 seconds.
				const localSnapshot = await localSnapshotPromise;
				if (cancelled) return;
				let syncedWorkspaceId = pref.activeWorkspaceId;
				let syncedActiveSharedFolder = pref.activeSharedFolder;
				const localSelectionNewer = Boolean(
					localSnapshot && isLocalWorkspaceSelectionNewer(localSnapshot.preferenceUpdatedAt, pref.updatedAt)
				);
				if (
					localSnapshot &&
					localSnapshot.activeWorkspaceId &&
					localSnapshot.activeWorkspaceId !== pref.activeWorkspaceId &&
					localSelectionNewer
				) {
					const activatedWorkspaceId = await activateWorkspace(deviceId, localSnapshot.activeWorkspaceId);
					if (!cancelled && activatedWorkspaceId) {
						syncedWorkspaceId = activatedWorkspaceId;
						handleWorkspaceActivatedRef.current(activatedWorkspaceId);
					}
				}
				if (
					localSnapshot &&
					localSelectionNewer &&
					(localSnapshot.activeSharedFolder ?? null) !== (pref.activeSharedFolder ?? null)
				) {
					const updatedPref = await updateUserPreferences(deviceId, {
						activeSharedFolder: localSnapshot.activeSharedFolder ?? null,
					});
					if (!cancelled) {
						syncedActiveSharedFolder = updatedPref?.activeSharedFolder ?? (localSnapshot.activeSharedFolder ?? null);
					}
				}
				// Not awaited: it is this device's cache for its NEXT start, and nothing below reads it.
				// Awaiting it held up everything after it by as long as IndexedDB was busy, which on a
				// fresh login is many seconds (see above).
				void cacheActiveWorkspaceSelection({
					userId: pref.userId,
					deviceId: pref.deviceId,
					activeWorkspaceId: syncedWorkspaceId,
					activeSharedFolder: syncedActiveSharedFolder,
					createdAt: pref.createdAt,
					updatedAt: syncedWorkspaceId === pref.activeWorkspaceId ? pref.updatedAt : new Date().toISOString(),
				});
				setPendingRestoredSharedFolder(syncedActiveSharedFolder ?? null);
				// If the user changed theme/language while offline, push the local
				// value to the server instead of overwriting it with the stale
				// server preference.
				const pendingTheme = (() => { try { return window.localStorage.getItem('freemannotes.pendingThemeSync'); } catch { return null; } })();
				const pendingLanguage = (() => { try { return window.localStorage.getItem('freemannotes.pendingLanguageSync'); } catch { return null; } })();
				if (pendingTheme) {
					const pendingThemeId = pendingTheme as ThemeId;
					setThemeId(pendingThemeId);
					const updatedPref = await updateUserPreferences(deviceId, { theme: pendingThemeId });
					if (updatedPref) {
						try {
							if (window.localStorage.getItem('freemannotes.pendingThemeSync') === pendingThemeId) {
								window.localStorage.removeItem('freemannotes.pendingThemeSync');
							}
						} catch {
							// best effort
						}
					}
				} else if (pref.theme) {
					setThemeId(pref.theme as ThemeId);
				}
				if (pendingLanguage) {
					const pendingLocale = pendingLanguage as LocaleCode;
					setLocale(pendingLocale);
					const updatedPref = await updateUserPreferences(deviceId, { language: pendingLocale });
					if (updatedPref) {
						try {
							if (window.localStorage.getItem('freemannotes.pendingLanguageSync') === pendingLocale) {
								window.localStorage.removeItem('freemannotes.pendingLanguageSync');
							}
						} catch {
							// best effort
						}
					}
				} else if (pref.language) {
					setLocale(pref.language as LocaleCode);
				}
				setTrashDeleteAfterDaysPref(pref.deleteAfterDays ?? null);
				// (The per-note preferences that shape the grid are applied further up, as soon as
				// the response is in hand.)
				setBubbleWorkspaceColorOverrides(pref.bubbleWorkspaceColors || {});
				// Merge the server-backed dismissed IDs with the local offline cache so
				// users keep dismissals made on other devices without losing any that
				// were created locally while offline or before the server sync landed.
				const serverDismissedFailedLinkIds = new Set(
					Object.entries(pref.dismissedFailedLinkIds || {})
						.filter(([, dismissed]) => dismissed)
						.map(([id]) => id)
				);
				const mergedDismissedFailedLinkIds = new Set([
					...serverDismissedFailedLinkIds,
					...dismissedFailedLinkIdsRef.current,
				]);
				dismissedFailedLinkIdsRef.current = mergedDismissedFailedLinkIds;
				if (authUserId && typeof window !== 'undefined') {
					try {
						window.localStorage.setItem(
							`freemannotes.dismissedFailedLinks.v2:${authUserId}`,
							JSON.stringify([...mergedDismissedFailedLinkIds])
						);
					} catch {
						// Best effort only.
					}
				}
				if (!cancelled && mergedDismissedFailedLinkIds.size !== serverDismissedFailedLinkIds.size) {
					void updateUserPreferences(deviceId, {
						dismissedFailedLinkIds: Object.fromEntries(
							[...mergedDismissedFailedLinkIds].map((id) => [id, true] as const)
						),
					});
				}
				if (!cancelled && mergedDismissedFailedLinkIds.size > 0) {
					void refreshNoteShareStateRef.current();
				}
			}
			// No preferences to apply (the request failed): the grid has waited for nothing.
			setGridPrefsApplied(true);
			setPrefsHydrationAttempted(true);
		})();
		return () => {
			cancelled = true;
		};
	}, [applyDevicePreferenceState, authOfflineMode, authStatus, authUserId, deviceId, setLocale]);

	React.useEffect(() => {
		if (authStatus !== 'authed' || !authUserId) return;
		let cancelled = false;
		(async () => {
			const snapshot = await readCachedWorkspaceSnapshot(authUserId, deviceId);
			if (cancelled) return;
			if (snapshot.workspaces.length > 0) {
				setSidebarWorkspaces(snapshot.workspaces);
				setSidebarWorkspacesError(null);
				writeWorkspaceListLocalCache(authUserId, snapshot.workspaces);
			}
			// The workspace selection cache (localStorage) is written on every switch and is
			// authoritative at startup. Only fall back to the IndexedDB snapshot if no
			// workspace is set at all — never override an already-determined workspace,
			// as the snapshot can lag behind the latest offline switch.
			const shouldHydrateFromSnapshot = Boolean(
				snapshot.activeWorkspaceId && !authWorkspaceId
			);
			if (shouldHydrateFromSnapshot && snapshot.activeWorkspaceId) {
				setAuthWorkspaceId(snapshot.activeWorkspaceId);
				manager.setWebsocketEnabled(false, 'hydrateWorkspaceFromIdbSnapshot');
				manager.setActiveWorkspaceId(snapshot.activeWorkspaceId);
				setPendingRestoredSharedFolder(snapshot.activeSharedFolder ?? null);
				writeAuthCache({
					v: 1,
					userId: authUserId,
					workspaceId: snapshot.activeWorkspaceId,
					profileImage: authProfileImage,
					role: authUserRole,
				});
				writeWorkspaceSelectionCache({
					userId: authUserId,
					workspaceId: snapshot.activeWorkspaceId,
					activeSharedFolder: snapshot.activeSharedFolder ?? null,
				});
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [authOfflineMode, authProfileImage, authStatus, authUserId, authWorkspaceId, deviceId, manager]);

	React.useEffect(() => {
		if (authStatus !== 'authed' || !authUserId || typeof window === 'undefined') return;
		let running = false;
		// Each step is awaited in order on purpose (probeSession has to follow the workspace
		// activation above it), but one throw used to abandon every step after it — the whole tail
		// of the reconnect, session probe and preference flushes included, silently skipped because
		// an IndexedDB read hiccuped (readPendingWorkspaceMutations and readCachedWorkspaceSnapshot
		// both sit outside their own function's try block, so this was not hypothetical). Isolate each
		// step instead: a failure costs that one thing, and whatever retry it already has, nothing else.
		const step = async (label: string, run: () => Promise<unknown> | unknown): Promise<void> => {
			try {
				await run();
			} catch (error) {
				debugLog('reconnect-step-failed', { label, message: error instanceof Error ? error.message : String(error) });
			}
		};
		const onOnline = () => {
			if (running) return;
			running = true;
			void (async () => {
				try {
					// Flush a pending avatar upload queued while offline.
					await step('avatar', async () => {
						const pendingAvatarUrl = await attemptPendingAvatarUpload(authUserId);
						if (!pendingAvatarUrl) return;
						setAuthProfileImage(pendingAvatarUrl);
						setLiveUserAvatar(authUserId, pendingAvatarUrl);
						const cached = readAuthCache();
						writeAuthCache({
							v: 1,
							userId: authUserId,
							workspaceId: cached?.workspaceId ?? null,
							profileImage: pendingAvatarUrl,
							role: cached?.role ?? null,
						});
					});
					await step('workspace-mutations', () => syncPendingWorkspaceMutationsRef.current());
					await step('share-links', () => flushPendingShareLinkRequests(authUserId));
					await step('sidebar-workspaces', () => loadSidebarWorkspacesRef.current());
					await step('active-workspace', () => refreshActiveWorkspaceRef.current());
					// Always probe the session when going back online to ensure the server JWT
					// is aligned with the locally-selected workspace. Workspace switches made
					// while offline need server-side activation regardless of whether authOfflineMode
					// is true (started offline) or false (was online, went offline, switched workspace).
					// probeSession only enables WebSocket AFTER activation completes.
					await step('session-probe', () => probeSession({ allowOfflineRestore: true }));
					await step('user-preferences', () => flushUserPreferences(deviceId));
					await step('appearance-preferences', () => syncPendingAppearancePreferencesRef.current());
					await step('reminders', () => flushPendingReminderMutationsRef.current());
					// After the session is fully established, kick off a background preload
					// so any workspaces the user has not visited on this device are pulled
					// into IndexedDB and available offline. Fire-and-forget — errors are
					// swallowed inside the callback.
					void backgroundPreloadAllWorkspacesRef.current();
					// Populate the banner list cache so the picker works offline even when
					// it has never been opened on this device/browser profile before.
					warmNoteBannerCache();
				} finally {
					running = false;
				}
			})();
		};
		window.addEventListener('online', onOnline);
		if (navigator.onLine) {
			onOnline();
		}
		return () => {
			window.removeEventListener('online', onOnline);
		};
	}, [authStatus, authUserId, deviceId, manager, probeSession]);

	React.useEffect(() => {
		if (authStatus !== 'authed' || !authUserId || !authOfflineMode || typeof window === 'undefined') return;
		// Deliberately NOT gated on navigator.onLine. It used to return here when the browser
		// said offline, and because this effect's deps carry no connectivity signal it then
		// never re-armed - the only way back in was a real `online` event, and this file's own
		// notes record that those do not always come (a backend restart never fires one, and a
		// radio that recovers quietly does not either). Being in offline mode is the whole
		// condition; whether the radio happens to be up right now only decides whether THIS
		// tick bothers to probe. Arm regardless, and let the ticks sort it out.

		let cancelled = false;
		let running = false;
		let timer: ReturnType<typeof window.setTimeout> | null = null;

		const schedule = (delayMs: number): void => {
			if (cancelled) return;
			if (timer !== null) window.clearTimeout(timer);
			timer = window.setTimeout(() => {
				timer = null;
				void attemptRecovery();
			}, delayMs);
		};

		const attemptRecovery = async (): Promise<void> => {
			if (cancelled || running) return;
			running = true;
			try {
				// Inside the try on purpose, so the `finally` below still reschedules. This check
				// used to sit above `running = true` and return outright, which meant a single
				// moment of the radio being down did not skip one probe - it ENDED the loop, for
				// the life of the page, with nothing anywhere to restart it. That is the shape of
				// "edits sat on the phone for hours and only a force-close fixed it": skipping a
				// tick is fine, stopping is not.
				if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
				await probeSession({ allowOfflineRestore: true });
			} finally {
				running = false;
				if (!cancelled && authOfflineModeRef.current) {
					// Server restarts do not fire the browser `online` event because the
					// device never lost network connectivity. Keep probing while the app
					// is in offline-restored mode so Chrome/PWA sessions recover on their
					// own as soon as the backend is reachable again.
					schedule(5_000);
				}
			}
		};

		schedule(2_000);
		return () => {
			cancelled = true;
			if (timer !== null) window.clearTimeout(timer);
		};
	}, [authOfflineMode, authStatus, authUserId, probeSession]);

	// Trigger an initial background preload when the user is online and authenticated
	// with a workspace list. This covers the case where the user logs in while already
	// online (the onOnline handler above fires immediately via navigator.onLine, but by
	// the time loadSidebarWorkspaces completes the sidebarWorkspaces state update is
	// async, so this effect is the reliable trigger once data lands). Uses a 5-second
	// delay so the active workspace is fully connected before we start cycling sessions.
	React.useEffect(() => {
		if (authStatus !== 'authed' || authOfflineMode || sidebarWorkspaces.length <= 1) return;
		if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
		const timer = window.setTimeout(() => {
			void backgroundPreloadAllWorkspacesRef.current();
		}, 5_000);
		return () => window.clearTimeout(timer);
	// Re-run only when workspace count changes or auth/offline state changes.
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [authOfflineMode, authStatus, sidebarWorkspaces.length]);

	// A workspace switch cancels any preload in flight (handleWorkspaceActivated), so pick it back
	// up afterwards, skipping what this session already pulled down. Once every workspace is done
	// this returns straight away and cycles no server sessions at all. Same 5 s settle as the
	// start-up run above, for the same reason: the preload re-points the server session at each
	// workspace in turn, and the one just switched to should have its rooms open first. Too short on
	// a slow link and a room opened mid-cycle is refused and retries; too long and the snapshot for
	// a not-yet-visited workspace just lands later. A rapid run of switches resets the timer.
	const preloadResumeWorkspaceRef = React.useRef<string | null>(authWorkspaceId);
	React.useEffect(() => {
		const previous = preloadResumeWorkspaceRef.current;
		preloadResumeWorkspaceRef.current = authWorkspaceId;
		if (!previous || !authWorkspaceId || previous === authWorkspaceId) return;
		if (authStatus !== 'authed' || authOfflineMode || sidebarWorkspaces.length <= 1) return;
		if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
		const timer = window.setTimeout(() => {
			void backgroundPreloadAllWorkspacesRef.current({ resume: true });
		}, 5_000);
		return () => window.clearTimeout(timer);
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [authWorkspaceId]);

	// refreshNoteShareState's own prefetch of every OTHER Shared-With-Me
	// workspace's placements (inside it, keyed off sidebarWorkspacesRef) needs
	// the exact same retry as backgroundPreloadAllWorkspaces above, and for the
	// same reason: on a freshly cleared cache, refreshNoteShareState's first
	// run (fired by the effect on authWorkspaceId) happens before
	// loadSidebarWorkspaces has had a chance to populate sidebarWorkspaces, so
	// it silently prefetches nothing for any workspace it doesn't know about
	// yet — including Shared With Me — and nothing asked it to try again once
	// the list landed. Confirmed 2026-08-20: switching to a never-visited
	// Shared With Me workspace while offline showed zero notes as a result.
	React.useEffect(() => {
		if (authStatus !== 'authed' || sidebarWorkspaces.length <= 1) return;
		if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
		const timer = window.setTimeout(() => {
			void refreshNoteShareStateRef.current();
		}, 500);
		return () => window.clearTimeout(timer);
	// Re-run only when workspace count changes or auth state changes.
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [authStatus, sidebarWorkspaces.length]);

	React.useEffect(() => {
		if (authStatus !== 'authed' || !authUserId || authOfflineMode) {
			cancelSyncOutboxWorker(authUserId);
			return;
		}
		if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
		void flushSyncOutbox(authUserId);
		void scheduleSyncOutboxFlush(authUserId);
		void flushPendingShareLinkRequests(authUserId);
		return () => {
			cancelSyncOutboxWorker(authUserId);
		};
	}, [authOfflineMode, authStatus, authUserId, deviceId]);

	React.useEffect(() => {
		if (typeof window === 'undefined') return;
		const eventName = getWorkspaceInviteConflictEventName();
		const onConflict = (event: Event): void => {
			const detail = (event as CustomEvent<{ message?: string }>).detail;
			showBriefDialog(detail?.message || 'An offline workspace access change was rejected because the server state changed.');
		};
		window.addEventListener(eventName, onConflict as EventListener);
		return () => {
			window.removeEventListener(eventName, onConflict as EventListener);
		};
	}, [showBriefDialog]);

	React.useEffect(
		() => onDroppedSharingChange((change) => showBriefDialog(describeDroppedSharingChange(change, t), 10_000)),
		[showBriefDialog, t]
	);

	const dismissPwaInstallPrompt = React.useCallback((accepted: boolean) => {
		if (authUserId && typeof localStorage !== 'undefined') {
			try {
				localStorage.setItem(`freemannotes.pwaInstallPrompted.v1:${authUserId}`, accepted ? 'accepted' : 'dismissed');
			} catch { /* ignore */ }
		}
		setShowPwaInstallPrompt(false);
	}, [authUserId]);

	const handlePwaInstallNow = React.useCallback(async () => {
		dismissPwaInstallPrompt(true);
		try {
			const outcome = await promptInstallApp();
			if (outcome === 'accepted') {
				showBriefDialog(t('prefs.installAcceptedToast'));
			}
		} catch { /* ignore */ }
	}, [dismissPwaInstallPrompt, showBriefDialog, t]);

	const signOut = React.useCallback(async (options?: { alreadySignedOutOnServer?: boolean }) => {
		// Logout is best-effort: even if the request fails (offline), we clear local
		// auth state and disable websocket sync.
		let loggedOutOnServer = false;
		try {
			const response = await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
			loggedOutOnServer = response.ok;
		} catch {
			// ignore
		}
		// Removing this device from the person's encrypted-workspace devices already signed its browser
		// out on the server, so the logout above may have been refused as signed out.
		if (options?.alreadySignedOutOnServer === true) loggedOutOnServer = true;
		// The fingerprint lock's copy of the setting goes only when the server really signed this
		// device out. Otherwise the sign-in cookie survives, and the next start must still find the
		// lock on rather than open straight into the notes.
		if (authUserId && loggedOutOnServer) {
			clearCachedAppLock(authUserId);
			forgetPasskeyCopies(authUserId);
			forgetCachedOwnDevices(authUserId);
			forgetLockedWorkspaces(authUserId);
		}
		setAuthStatus('unauth');
		setAuthMode('login');
		setAuthUserId(null);
		setAuthUserRole(null);
		setAuthProfileImage(null);
		setAuthWorkspaceId(null);
		setAuthOfflineMode(false);
		// fn_view_mode_v1 is a single device-wide key, not scoped per-user — reset it
		// on logout so the next account to sign in on this device doesn't inherit
		// whatever view the previous account left active (e.g. Inbox).
		setViewMode('card');
		saveViewMode('card');
		clearAuthCache();
		manager.setActiveWorkspaceId(null);
		manager.setWebsocketEnabled(false, 'signOut');
		manager.forgetEncryptedWorkspaces();
		cancelSyncOutboxWorker(authUserId);
		setIsUserOpen(false);
		setUserModalBusy(false);
		setUserModalError(null);
		setIsUserManagementOpen(false);
		setIsPreferencesOpen(false);
		setIsAppearanceOpen(false);
		setIsSendInviteOpen(false);
		setSendInviteContext(null);
		setIsWorkspaceSwitcherOpen(false);
		setActiveWorkspaceName(null);
		setActiveWorkspaceSystemKind(null);
		setSidebarWorkspaces([]);
		setSidebarWorkspacesError(null);
		// Clear the localStorage workspace-list cache so a different user logging in
		// on this device starts with a clean sidebar (no stale entries from previous session).
		clearWorkspaceListLocalCache(authUserId ?? '');
		clearSharedPlacementsCache(authUserId);
		clearActiveWorkspaceSharedPlacementsCache(authUserId, authWorkspaceId);
		clearCachedReminderStates(authUserId ?? '');
		clearPriorCollaboratorsCache();
		clearMentionPeopleCache();
		clearPendingSelfMentionsStore();
		setPendingSelfMentions([]);
		invalidateWorkspaceMembersCache();
		clearSessionRestoreNote();
		clearUserIdentityCache();
		clearUserAvatarCache();
		// Holds other people's user ids against note ids, so it goes with the identity caches.
		clearAllPendingNoteChanges();
		clearDrawingThumbnailLocalCache();
		resetAttachedDrawingAccessRecovery();
		clearWorkspaceOfflineEditMarkers();
		clearRoomOfflineEditMarkers();
		clearPendingNoteDocumentDeletes();
		// Digest shells carry note titles and content previews, so they go with everything else
		// that would otherwise be sitting there for whoever signs in next on this device.
		clearAllNoteDigestShells();
		clearNoteDigestCursors();
		clearAdminUserCache();
		void clearPrivateServiceWorkerCaches();
		clearPdfViewerPositions();
		// Downloaded document files, photo thumbnails, link previews and their cached lists used
		// to survive sign-out, sitting in storage for whoever signed in next. Unsent uploads stay put.
		void clearNoteDocumentDeviceDataForLogout();
		// PDF markup copies (and their waiting-to-upload flags) go too; the server has the real copy.
		void clearMarkupDeviceDataForLogout();
		void clearNoteMediaDeviceDataForLogout();
		void clearNoteLinkDeviceDataForLogout();
		setSharedPlacements([]);
		setActiveWorkspaceSharedPlacements([]);
		setActiveSharedFolder(null);
		setPendingRestoredSharedFolder(false);
		setPendingSharedFolderReveal(null);
		setPendingShareNotificationCount(0);
		setCollaboratorModalState(null);
		setNoteGridCollaboratorFilter(null);
	}, [authUserId, manager]);

	// A chosen sign-out with encrypted workspaces here says what it takes off the device first
	// (canvas board 5); from the fingerprint lock, its screen is drawn inside the lock.
	const encryptedSignOut = useEncryptedSignOut({
		t,
		userId: authUserId,
		deviceId,
		online: !authOfflineMode && connection.state !== 'offline',
		keysHere: deviceChecks.keysHere,
		encryptedWorkspaces: encryptedWorkspaceChoices,
		rooms: manager,
		signOut,
	});
	const startEncryptedSignOut = encryptedSignOut.start;

	// Offline uploads survive sign-out (they only send for the same person), but they won't
	// go anywhere until that person is back, so say so before signing out.
	const confirmAndSignOut = React.useCallback(async (options?: { fromLock?: boolean }) => {
		if (authUserId) {
			const waiting = await Promise.all([
				hasQueuedNoteImageUploads(authUserId).catch(() => false),
				hasQueuedNoteDocumentWork(authUserId).catch(() => false),
				hasQueuedNoteLinkSync(authUserId).catch(() => false),
			]);
			if (waiting.some(Boolean) && !window.confirm(t('prefs.signOutPendingUploadsConfirm'))) return;
			// Unlike uploads, PDF markup doesn't wait on the device for next time: sign-out removes it
			// (the server holds the real copy). Anything that hasn't gone up would be lost, so try once,
			// then say so plainly if it's still waiting.
			if (hasUnsyncedMarkup()) {
				await Promise.race([
					flushUnsyncedMarkup().catch(() => undefined),
					new Promise((resolve) => setTimeout(resolve, 5000)),
				]);
				if (hasUnsyncedMarkup() && !window.confirm(t('prefs.signOutUnsyncedMarkupConfirm'))) return;
			}
		}
		await startEncryptedSignOut({ fromLock: options?.fromLock === true });
	}, [authUserId, startEncryptedSignOut, t]);

	const clearActiveWorkspaceState = React.useCallback(
		(opts?: { preserveAuthCache?: boolean }) => {
			// Centralized workspace-loss reset used by local deletes, remote deletes, and
			// auth/session drift. Clearing these pieces together prevents stale editors,
			// note selections, and websocket rooms from surviving after workspace removal.
			setAuthWorkspaceId(null);
			manager.setActiveWorkspaceId(null);
			manager.setWebsocketEnabled(false, 'clearActiveWorkspaceState');
			setSelectedNoteId(null);
			setOpenDoc(null);
			setOpenDocId(null);
			setEditorMode('none');
			setActiveWorkspaceName(null);
			setActiveWorkspaceSystemKind(null);
			setSharedPlacements([]);
			setActiveWorkspaceSharedPlacements([]);
			setActiveSharedFolder(null);
			setPendingRestoredSharedFolder(false);
			setPendingSharedFolderReveal(null);
			setCollaboratorModalState(null);
			if (authUserId) {
				void cacheActiveWorkspaceSelection({
					userId: authUserId,
					deviceId,
					activeWorkspaceId: null,
					activeSharedFolder: null,
				});
				writeWorkspaceSelectionCache({ userId: authUserId, workspaceId: null, activeSharedFolder: null });
				if (opts?.preserveAuthCache) {
					writeAuthCache({ v: 1, userId: authUserId, workspaceId: null, profileImage: authProfileImage, role: authUserRole });
				}
			} else {
				clearWorkspaceSelectionCache();
			}
		},
		[authProfileImage, authUserId, authUserRole, deviceId, manager]
	);

	const handleWorkspaceActivated = React.useCallback(
		(workspaceId: string) => {
			// NoteGrid remounts (key changes) when the workspace changes; the new
			// instance resets allDocsLoaded and shows skeleton cards during hydration.
			setAuthWorkspaceId(workspaceId);
			manager.setActiveWorkspaceId(workspaceId);
			setSelectedNoteId(null);
			setOpenDoc(null);
			setOpenDocId(null);
			setEditorMode('none');
			setActiveSharedFolder(null);
			// Reset shared placements to whatever was last resolved specifically FOR this
			// workspace (session-scoped, see sharedPlacementsSnapshotByWorkspaceRef's own
			// comment) rather than blanking to [] outright. A blind [] is what originally
			// stopped the previous workspace's placements from bleeding into the new one
			// via visibleSharedPlacements's folderName-only filtering (SharedNotePlacement
			// has no field indicating which workspace it's displayed in for the viewer) —
			// but it also meant every switch showed genuinely-present shared notes as
			// absent until refreshNoteShareState's fetch resolved, then they all popped in
			// at once (confirmed 2026-08-22). Restoring from the per-workspace cache keeps
			// the original fix intact (an entry can only ever contain data resolved while
			// THAT workspace was active, so the old workspace's data can never leak in)
			// while closing that gap for any workspace already visited this session.
			setActiveWorkspaceSharedPlacements(activeWorkspaceSharedPlacementsSnapshotByWorkspaceRef.current.get(workspaceId) ?? []);
			setSharedPlacements(sharedPlacementsSnapshotByWorkspaceRef.current.get(workspaceId) ?? []);
			// Cancel any in-progress background preload so it cannot re-activate a
			// previous workspace and clobber the user's intentional switch.
			backgroundPreloadAbortRef.current++;
			backgroundPreloadRunningRef.current = false;
			const cachedAuth = readAuthCache();
			const cacheUserId = authUserId || cachedAuth?.userId || null;
			const cacheProfileImage = authProfileImage ?? cachedAuth?.profileImage ?? null;
			const cacheRole = authUserRole ?? cachedAuth?.role ?? null;
			if (cacheUserId) {
				writeAuthCache({ v: 1, userId: cacheUserId, workspaceId, profileImage: cacheProfileImage, role: cacheRole });
				writeWorkspaceSelectionCache({ userId: cacheUserId, workspaceId, activeSharedFolder: null });
			}
			if (authUserId) {
				void cacheActiveWorkspaceSelection({
					userId: authUserId,
					deviceId,
					activeWorkspaceId: workspaceId,
					activeSharedFolder: null,
				});
			}
			void refreshActiveWorkspace();
		},
		[authProfileImage, authUserId, deviceId, manager, refreshActiveWorkspace]
	);

	const persistSharedWorkspaceSelection = React.useCallback(
		async (workspaceId: string, folderName: string | null): Promise<void> => {
			const normalizedFolder = typeof folderName === 'string' && folderName.trim() ? folderName.trim() : null;
			if (authUserId) {
				await cacheActiveWorkspaceSelection({
					userId: authUserId,
					deviceId,
					activeWorkspaceId: workspaceId,
					activeSharedFolder: normalizedFolder,
				});
				writeWorkspaceSelectionCache({ userId: authUserId, workspaceId, activeSharedFolder: normalizedFolder });
			}
			if (authStatus !== 'authed' || authOfflineMode || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
				return;
			}
			// updateUserPreferences queues this behind a ~1s debounce by default — its
			// own returned promise only resolves once that debounce actually fires, so
			// simply awaiting it here still leaves up to ~1s where a page refresh kills
			// the pending timer before the server ever sees the new folder. A refresh
			// shortly after switching folders is a completely ordinary thing to do (not
			// an edge case), and losing the pending write silently reverted the active
			// folder back to whatever the server last had on reload — infuriating to
			// debug because it looks like a data-sync bug and is actually just "we forgot
			// to hit send." Same fix pattern as handleBubbleWorkspaceColorChange elsewhere
			// in this file: queue, then flush immediately instead of waiting out the
			// debounce. If you add another preference write that a user might plausibly
			// refresh right after, it needs this too — check first, don't assume.
			void updateUserPreferences(deviceId, { activeSharedFolder: normalizedFolder });
			await flushUserPreferences(deviceId);
		},
		[authOfflineMode, authStatus, authUserId, deviceId]
	);

	React.useEffect(() => {
		// Workspace invites are accepted as a post-login side effect. This keeps the
		// invite token flow resilient across reloads: the token stays in the URL until
		// the user is authenticated, online, and the workspace activation succeeds.
		if (externalRoute?.kind !== 'invite') {
			setInviteRouteState({ status: 'idle', message: null });
			return;
		}
		if (authStatus !== 'authed') return;
		if (authOfflineMode || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
			setInviteRouteState({ status: 'error', message: t('invite.acceptOfflineUnavailable') });
			return;
		}
		let cancelled = false;
		setInviteRouteState({ status: 'accepting', message: null });
		void (async () => {
			try {
				const res = await fetch('/api/invites/accept', {
					method: 'POST',
					credentials: 'include',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ token: externalRoute.token }),
				});
				const body = await res.json().catch(() => null);
				if (!res.ok) {
					const message = body && typeof body.error === 'string' ? body.error : t('invite.acceptFailed');
					throw new Error(message);
				}
				const workspaceId = body?.workspaceId ? String(body.workspaceId) : '';
				if (workspaceId) {
					const activatedWorkspaceId = await activateWorkspace(deviceId, workspaceId);
					const resolvedWorkspaceId = activatedWorkspaceId || workspaceId;
					// Confirm the server session has switched workspaces before the grid mounts
					// the new Yjs rooms. Without this follow-up, freshly accepted workspaces can
					// render an empty grid until a full refresh refreshes the auth cookie state.
					await confirmActivatedWorkspaceSession(resolvedWorkspaceId);
					await loadSidebarWorkspacesRef.current();
					handleWorkspaceActivated(resolvedWorkspaceId);
				}
				if (cancelled) return;
				showBriefDialog(t('invite.accepted'));
				handleExitExternalRoute();
			} catch (err) {
				if (cancelled) return;
				setInviteRouteState({
					status: 'error',
					message: err instanceof Error ? err.message : t('invite.acceptFailed'),
				});
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [authOfflineMode, authStatus, confirmActivatedWorkspaceSession, deviceId, externalRoute, handleExitExternalRoute, handleWorkspaceActivated, inviteAttemptKey, manager, showBriefDialog, t]);

	// Tracks workspace IDs that were deleted by the local user and whose switch is in progress.
	// Used by handleRemoteWorkspaceDeletedEvent to skip the metadata-WebSocket echo that arrives
	// on the same connection during the async gap in handleWorkspaceDeleted — without this guard,
	// the stale authWorkspaceId closure in the remote handler matches the deleted workspace and
	// calls clearActiveWorkspaceState, which disables WebSocket sync before handleWorkspaceActivated
	// can set up the new workspace providers.
	const locallyDeletingWorkspaceIdsRef = React.useRef<Set<string>>(new Set());

	const handleWorkspaceDeleted = React.useCallback(
		async (deletedWorkspaceId: string, nextActiveWorkspaceId: string | null) => {
			// Ensure the workspace is in the suppression set even if handleBeforeWorkspaceDelete
			// was already called (idempotent add).
			locallyDeletingWorkspaceIdsRef.current.add(deletedWorkspaceId);
			try {
				setSidebarWorkspaces((prev) => prev.filter((workspace) => workspace.id !== deletedWorkspaceId));
				if (nextActiveWorkspaceId) {
					if (nextActiveWorkspaceId !== authWorkspaceId) {
						handleWorkspaceActivated(nextActiveWorkspaceId);
					}
					// Re-enable WebSocket sync explicitly.  The metadata-WS echo may have
					// raced ahead of this fetch response and called clearActiveWorkspaceState
					// (which sets websocketEnabled=false).  The DELETE response already
					// carries the new JWT session cookie, so it is safe to enable WS now.
					manager.setWebsocketEnabled(true, 'handleWorkspaceDeleted');
				} else {
					clearActiveWorkspaceState({ preserveAuthCache: true });
				}
				// Cache cleanup is async-only; runs after the switch is committed.
				if (authUserId) {
					await removeCachedWorkspace({ workspaceId: deletedWorkspaceId, userId: authUserId, deviceId });
				}
			} finally {
				locallyDeletingWorkspaceIdsRef.current.delete(deletedWorkspaceId);
			}
		},
		[authUserId, authWorkspaceId, clearActiveWorkspaceState, deviceId, handleWorkspaceActivated, manager]
	);

	// Called by WorkspaceSwitcherModal BEFORE the HTTP DELETE request is sent so we
	// can suppress the metadata-WebSocket echo that races against the fetch response.
	// On fast/local connections the server publishes the echo right after sending the
	// HTTP response; the browser can process the WS message macrotask BEFORE the fetch
	// Promise resolves, causing handleRemoteWorkspaceDeletedEvent to fire before
	// handleWorkspaceDeleted — when locallyDeletingWorkspaceIdsRef is still empty.
	const handleBeforeWorkspaceDelete = React.useCallback((workspaceId: string) => {
		locallyDeletingWorkspaceIdsRef.current.add(workspaceId);
		// Safety valve: remove after 10 s in case the request fails and
		// handleWorkspaceDeleted (which cleans up in finally) is never called.
		if (typeof window !== 'undefined') {
			window.setTimeout(() => {
				locallyDeletingWorkspaceIdsRef.current.delete(workspaceId);
			}, 10_000);
		}
	}, []);
	// The locked panel deletes a workspace Start over locked the way the Workspaces window deletes any.
	deleteWorkspaceFromDeviceCheckRef.current = {
		before: handleBeforeWorkspaceDelete,
		after: (deletedWorkspaceId, next) => void handleWorkspaceDeleted(deletedWorkspaceId, next),
	};

	const handleRemoteWorkspaceRemoval = React.useCallback(
		(args: { nextActiveWorkspaceId: string | null; hasOtherWorkspaces: boolean }) => {
			if (args.nextActiveWorkspaceId) {
				if (args.nextActiveWorkspaceId !== authWorkspaceId) {
					handleWorkspaceActivatedRef.current(args.nextActiveWorkspaceId);
				}
			} else {
				clearActiveWorkspaceState({ preserveAuthCache: true });
			}
			setWorkspaceDeletedNotice({ hasOtherWorkspaces: args.hasOtherWorkspaces });
		},
		[authWorkspaceId, clearActiveWorkspaceState]
	);

	const handleRemoteWorkspaceDeletedEvent = React.useCallback(
		(deletedWorkspaceId: string) => {
			// Remote delete flow: another tab/device/user action removed the workspace we are
			// currently in. Clear the active workspace immediately and show the recovery notice.
			//
			// Two guards prevent the metadata-WS echo from the local delete action from
			// incorrectly calling clearActiveWorkspaceState after the workspace switch:
			//
			// Guard 1 (fast path): the ref-based set captures the window while
			//   handleWorkspaceDeleted is still executing.
			//
			// Guard 2 (reliable fallback): manager.setActiveWorkspaceId(nextId) runs
			//   synchronously inside handleWorkspaceActivated, BEFORE any await.  So by
			//   the time any async callback fires, getActiveWorkspaceId() already returns
			//   the new workspace — even when the React authWorkspaceId closure is stale.
			if (locallyDeletingWorkspaceIdsRef.current.has(deletedWorkspaceId)) return;
			if (manager.getActiveWorkspaceId() !== deletedWorkspaceId) return;
			const hasOtherWorkspaces = sidebarWorkspacesRef.current.some((workspace) => workspace.id !== deletedWorkspaceId);
			setSidebarWorkspaces((prev) => prev.filter((workspace) => workspace.id !== deletedWorkspaceId));
			clearActiveWorkspaceState({ preserveAuthCache: true });
			setWorkspaceDeletedNotice({ hasOtherWorkspaces });
		},
		[clearActiveWorkspaceState, manager]
	);
	const handleRemoteWorkspaceDeletedEventRef = React.useRef(handleRemoteWorkspaceDeletedEvent);

	React.useEffect(() => {
		handleRemoteWorkspaceDeletedEventRef.current = handleRemoteWorkspaceDeletedEvent;
	}, [handleRemoteWorkspaceDeletedEvent]);

	const syncPendingWorkspaceMutations = React.useCallback(async (): Promise<void> => {
		if (authStatus !== 'authed' || !authUserId) return;
		// Mutation replay is online-only. While offline we keep the queue intact and let the
		// optimistic IndexedDB view continue to drive the workspace picker/sidebar.
		if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

		const pending = await readPendingWorkspaceMutations(authUserId, deviceId);
		if (pending.length === 0) return;

		for (const mutation of pending) {
			try {
				if (mutation.kind === 'create' && mutation.encrypted) {
					// The device's own queue says encrypted, which settles it (encryptedWorkspaceSet.ts).
					rememberEncryptedWorkspaces([mutation.workspaceId], authUserId);
					// Rebuilt from this device's keys, which give the same workspace key every time
					// (encrypted-workspaces-plan.md, decision 40), so the server gets the key the notes use.
					const outcome = await sendEncryptedCreate({
						store: deviceKeyStore(),
						userId: authUserId,
						workspaceId: mutation.workspaceId,
						name: mutation.workspaceName || '',
						appDeviceId: deviceId,
						queued: true,
					});
					if (outcome.kind === 'identity-exists') {
						// Another device set up first, while this one was offline. Its notes are under keys only this
						// device has, so it stays, queued and readable here, until the device is set up, which carries
						// it over (Preferences > Encryption says so too). Said once a session, not on every reconnect.
						const noticeKey = `freemannotes.queuedSupersededNotice.v1:${authUserId}:${mutation.workspaceId}`;
						let said = true;
						try {
							said = Boolean(sessionStorage.getItem(noticeKey));
							if (!said) sessionStorage.setItem(noticeKey, '1');
						} catch {
							said = false;
						}
						if (!said) showBriefDialog(t('encrypt.queuedSuperseded').split('{name}').join(listNames([mutation.workspaceName || t('workspace.unnamed')])), 12000);
						throw new Error(outcome.kind);
					}
					// Not made yet, but in use here: it stays queued, keys and notes with it.
					if (outcome.kind === 'unreachable' || outcome.kind === 'refused' || outcome.kind === 'recovery-changed') {
						throw new Error(outcome.kind === 'refused' ? outcome.message : outcome.kind);
					}
					if (outcome.kind === 'created') {
						await cacheWorkspaceDetails({
							workspace: {
								id: mutation.workspaceId,
								name: typeof outcome.workspace.name === 'string' ? outcome.workspace.name : mutation.workspaceName || '',
								ownerUserId: authUserId,
								encrypted: true,
								createdAt: typeof outcome.workspace.createdAt === 'string' ? outcome.workspace.createdAt : mutation.createdAt,
								updatedAt: typeof outcome.workspace.updatedAt === 'string' ? outcome.workspace.updatedAt : mutation.updatedAt,
							},
							userId: authUserId,
							role: 'OWNER',
						});
					} else {
						// This device can't make it any more: its keys are gone (signed out since). It never reached
						// the server, so it leaves the list.
						console.warn('[workspace] queued encrypted workspace dropped:', outcome.kind);
						await removeCachedWorkspace({ workspaceId: mutation.workspaceId, userId: authUserId, deviceId });
						// Said, not just done: a workspace vanishing from the list with no word is exactly
						// the kind of thing people come back asking about.
						showBriefDialog(t('encrypt.queuedDropped').split('{name}').join(mutation.workspaceName || t('workspace.unnamed')), 9000);
					}
					await removePendingWorkspaceMutation({ userId: authUserId, deviceId, workspaceId: mutation.workspaceId, kind: 'create' });
					continue;
				}
				if (mutation.kind === 'create') {
					const res = await fetch('/api/workspaces', {
						method: 'POST',
						credentials: 'include',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ id: mutation.workspaceId, name: mutation.workspaceName || '' }),
					});
					const body = await res.json().catch(() => null);
					if (!res.ok) {
						const message = body && typeof body.error === 'string' ? body.error : `Request failed (${res.status})`;
						throw new Error(message);
					}
					if (body?.workspace) {
						await cacheWorkspaceDetails({
							workspace: {
								id: String(body.workspace.id),
								name: typeof body.workspace.name === 'string' ? body.workspace.name : mutation.workspaceName || '',
								ownerUserId: typeof body.workspace.ownerUserId === 'string' ? body.workspace.ownerUserId : authUserId,
								createdAt: typeof body.workspace.createdAt === 'string' ? body.workspace.createdAt : mutation.createdAt,
								updatedAt: typeof body.workspace.updatedAt === 'string' ? body.workspace.updatedAt : mutation.updatedAt,
							},
							userId: authUserId,
							role: 'OWNER',
						});
					}
					await removePendingWorkspaceMutation({
						userId: authUserId,
						deviceId,
						workspaceId: mutation.workspaceId,
						kind: 'create',
					});
					continue;
				}

				if (mutation.kind === 'rename') {
					const res = await fetch(`/api/workspaces/${encodeURIComponent(mutation.workspaceId)}`, {
						method: 'PATCH',
						credentials: 'include',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ name: mutation.workspaceName || '' }),
					});
					const body = await res.json().catch(() => null);
					if (!res.ok && res.status !== 404 && res.status !== 403) {
						const message = body && typeof body.error === 'string' ? body.error : `Request failed (${res.status})`;
						throw new Error(message);
					}
					if (body?.workspace) {
						await cacheWorkspaceDetails({
							workspace: {
								id: String(body.workspace.id),
								name: typeof body.workspace.name === 'string' ? body.workspace.name : mutation.workspaceName || '',
								ownerUserId: typeof body.workspace.ownerUserId === 'string' ? body.workspace.ownerUserId : authUserId,
							},
							userId: authUserId,
							role: mutation.role || 'OWNER',
						});
					}
					await removePendingWorkspaceMutation({
						userId: authUserId,
						deviceId,
						workspaceId: mutation.workspaceId,
						kind: 'rename',
					});
					continue;
				}

				const res = await fetch(`/api/workspaces/${encodeURIComponent(mutation.workspaceId)}`, {
					method: 'DELETE',
					credentials: 'include',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ deviceId }),
				});
				const body = await res.json().catch(() => null);
				if (!res.ok && res.status !== 404 && res.status !== 403) {
					const message = body && typeof body.error === 'string' ? body.error : `Request failed (${res.status})`;
					throw new Error(message);
				}
				await removePendingWorkspaceMutation({
					userId: authUserId,
					deviceId,
					workspaceId: mutation.workspaceId,
					kind: 'delete',
				});
				await removeCachedWorkspace({ workspaceId: mutation.workspaceId, userId: authUserId, deviceId });
			} catch {
				// Stop on the first failed mutation so later queue entries do not replay against
				// a server state that is already diverging from the local mutation order.
				break;
			}
		}

		// Re-read the merged snapshot after replay so active workspace resolution uses the
		// final local cache state, including any queued mutations still left behind.
		const mergedSnapshot = await readCachedWorkspaceSnapshot(authUserId, deviceId);
		if (mergedSnapshot.activeWorkspaceId) {
			const activatedWorkspaceId = await activateWorkspace(deviceId, mergedSnapshot.activeWorkspaceId);
			if (activatedWorkspaceId && activatedWorkspaceId !== authWorkspaceId) {
				handleWorkspaceActivated(activatedWorkspaceId);
			}
		} else if (authWorkspaceId && !mergedSnapshot.workspaces.some((workspace) => workspace.id === authWorkspaceId)) {
			clearActiveWorkspaceState({ preserveAuthCache: true });
		}
	}, [authStatus, authUserId, deviceId, authWorkspaceId, handleWorkspaceActivated, clearActiveWorkspaceState, showBriefDialog, t]);

	const syncPendingWorkspaceMutationsRef = React.useRef(syncPendingWorkspaceMutations);

	React.useEffect(() => {
		syncPendingWorkspaceMutationsRef.current = syncPendingWorkspaceMutations;
	}, [syncPendingWorkspaceMutations]);

	React.useEffect(() => {
		handleWorkspaceActivatedRef.current = handleWorkspaceActivated;
	}, [handleWorkspaceActivated]);

	// ── Background preload ────────────────────────────────────────────────────
	// When the user is online and authenticated, pre-populate IndexedDB for every
	// workspace so data is available offline WITHOUT the user having to visit each
	// workspace first. This runs as a fire-and-forget background task.
	//
	// The server enforces per-session workspace isolation for WS connections, so
	// we must briefly activate each workspace on the server, sync its rooms, then
	// restore the user's current session. Existing WS connections for the active
	// workspace are NOT affected by the session switch (the server only checks auth
	// at connection time, not per-message).
	//
	// An abort-ID mechanism cancels the loop if the user manually switches workspace
	// during a preload cycle (to prevent the "restore" activation from clobbering
	// the user's intentional switch).
	const backgroundPreloadAbortRef = React.useRef(0);
	const backgroundPreloadRunningRef = React.useRef(false);
	// Workspaces a background preload finished pulling down this session; see its `resume` option.
	const preloadedWorkspaceIdsThisSessionRef = React.useRef<Set<string>>(new Set());
	const authWorkspaceIdRef = React.useRef(authWorkspaceId);
	authWorkspaceIdRef.current = authWorkspaceId;
	// refreshNoteShareState has 18+ call sites (workspace switch, WS reconnect,
	// metadata events, etc.) that can fire in quick succession for the SAME
	// workspace. The authWorkspaceIdRef check below only guards against a call
	// from a workspace the user has since switched AWAY from — it does nothing
	// if two overlapping calls both target the still-active workspace but
	// resolve out of order (e.g. an earlier call is slow due to transient
	// backend latency and its correct result lands after a later, faster call
	// already committed). Without this, the later call's result — which can be
	// incomplete if ITS OWN fetch happened to hit that same latency — silently
	// overwrites the correct data from the earlier call. Bumped at the top of
	// every refreshNoteShareState invocation; each state-committing block below
	// checks it still matches before writing, discarding results from any call
	// that's since been superseded by a newer one.
	const refreshNoteShareStateCallIdRef = React.useRef(0);
	/**
	 * Workspaces whose placement reconciliation has run to completion at least once this session,
	 * INCLUDING the pruning half. Until then its writes are cleanup and must announce nothing -
	 * see NOTE_ORDER_INITIAL_RECONCILE_ORIGIN.
	 *
	 * Only recorded when pruning actually happened: a cycle skipped because the device was offline
	 * or the fetch failed has not reconciled anything, and treating it as done would let the real
	 * first prune arrive later looking like news.
	 */
	const placementReconciledWorkspacesRef = React.useRef<Set<string>>(new Set());

	// Same supersession pattern as refreshNoteShareStateCallIdRef, for InboxView's
	// onOpenNote handler below. A rapid second inbox-card click (a different card,
	// since InboxView itself now guards against re-entrant clicks on its own) could
	// still race a workspace switch / access-check / refreshNoteShareState await
	// against an earlier still-in-flight call, letting the earlier call's delayed
	// openNoteEditor/activateWorkspaceFromSidebar land after the newer call already
	// changed the active workspace or sharedPlacements — producing a false "no longer
	// have access" overlay and/or stacking redundant history entries. Bumped at the
	// top of every call; checked after every await before touching shared state.
	const openNoteFromActivityCallIdRef = React.useRef(0);

	/**
	 * Iterate every workspace the user belongs to (except the current one) and pull
	 * its full dataset (registry + all notes) into IndexedDB via temporary Yjs
	 * providers. This ensures every workspace is available offline even if the user
	 * has never visited it on this device.
	 *
	 * Sequence per workspace:
	 *   1. POST /activate to align the server session with this workspace.
	 *   2. Call DocumentManager.preloadWorkspaceFromServer() — syncs registry + notes.
	 *   3. Continue to next workspace.
	 * Finally: restore the server session to the user's actual current workspace.
	 *
	 * The loop is aborted immediately if the user manually switches workspace
	 * (backgroundPreloadAbortRef is incremented by handleWorkspaceActivated).
	 */
	const backgroundPreloadAllWorkspaces = React.useCallback(async (options?: { resume?: boolean }): Promise<void> => {
		if (backgroundPreloadRunningRef.current) return;
		if (authStatus !== 'authed' || !authUserId || authOfflineMode) return;
		if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

		const workspaces = sidebarWorkspacesRef.current;
		const currentWorkspaceId = authWorkspaceIdRef.current;
		if (!currentWorkspaceId || workspaces.length <= 1) return;

		// `resume` picks up after a run that a workspace switch cancelled, skipping whatever this
		// session already pulled down. Without it, switching early (one tap from the + button) left
		// every workspace the first run hadn't reached yet with no render snapshot for the rest of
		// the session. The start-up and back-online runs stay full, as they always were.
		const otherWorkspaces = workspaces.filter((w) => w.id !== currentWorkspaceId
			&& !(options?.resume && preloadedWorkspaceIdsThisSessionRef.current.has(w.id)));
		if (otherWorkspaces.length === 0) return;

		backgroundPreloadRunningRef.current = true;
		const preloadId = ++backgroundPreloadAbortRef.current;
		const aborted = (): boolean => backgroundPreloadAbortRef.current !== preloadId;
		let lastActivatedId = currentWorkspaceId;

		try {
			for (const workspace of otherWorkspaces) {
				if (aborted()) break;
				if (typeof navigator !== 'undefined' && navigator.onLine === false) break;
				try {
					const res = await fetch(
						`/api/workspaces/${encodeURIComponent(workspace.id)}/activate`,
						{
							method: 'POST',
							credentials: 'include',
							headers: { 'Content-Type': 'application/json' },
							body: JSON.stringify({ deviceId }),
						}
					);
					if (!res.ok) continue; // lost access — skip without aborting
					lastActivatedId = workspace.id;
				} catch {
					break; // network gone
				}
				if (aborted()) break;
				// Leave a render snapshot behind for a workspace this device has never drawn, so a
				// later switch to it (one tap from the + button now) shows cards instead of the
				// splash. Shared With Me is skipped: its notes are all placement aliases, which
				// buildPreloadedWorkspaceSnapshot leaves out anyway, so it would only be an empty
				// snapshot that promises "no notes" there.
				const wantsSnapshot = (workspace.systemKind || '').toUpperCase() !== 'SHARED_WITH_ME'
					&& !hasWorkspaceRenderSnapshot(workspace.id);
				await manager.preloadWorkspaceFromServer(
					workspace.id,
					8_000,
					wantsSnapshot
						? (synced) => {
							// The user may have switched INTO this workspace meanwhile, in which case
							// NoteGrid is writing a fuller snapshot of it and must not be overwritten.
							if (aborted() || authWorkspaceIdRef.current === workspace.id) return;
							if (hasWorkspaceRenderSnapshot(workspace.id)) return;
							const snapshot = buildPreloadedWorkspaceSnapshot({
								workspaceId: workspace.id,
								orderedNoteIds: synced.orderedNoteIds,
								docsByNoteId: synced.docsByNoteId,
								userId: authUserId,
							});
							writeWorkspaceRenderSnapshot({ workspaceId: workspace.id, ...snapshot });
						}
						: undefined
				);
				// Only counts as done once it left the snapshot it was meant to. A registry that timed
				// out on a slow link wrote none, and gets another go on the next resume.
				if (!aborted() && (!wantsSnapshot || hasWorkspaceRenderSnapshot(workspace.id))) {
					preloadedWorkspaceIdsThisSessionRef.current.add(workspace.id);
				}
			}
		} finally {
			backgroundPreloadRunningRef.current = false;
			// Restore the session to whatever workspace the user currently has active.
			// Read from the ref so we use the up-to-date value even if the user
			// switched workspaces during the preload loop.
			const restoreId = authWorkspaceIdRef.current ?? currentWorkspaceId;
			if (!aborted() && lastActivatedId !== restoreId && restoreId) {
				try {
					await fetch(
						`/api/workspaces/${encodeURIComponent(restoreId)}/activate`,
						{
							method: 'POST',
							credentials: 'include',
							headers: { 'Content-Type': 'application/json' },
							body: JSON.stringify({ deviceId }),
						}
					);
				} catch {
					// best effort
				}
			}
		}
	}, [authOfflineMode, authStatus, authUserId, deviceId, manager]);

	const backgroundPreloadAllWorkspacesRef = React.useRef(backgroundPreloadAllWorkspaces);
	React.useEffect(() => {
		backgroundPreloadAllWorkspacesRef.current = backgroundPreloadAllWorkspaces;
	}, [backgroundPreloadAllWorkspaces]);

	React.useEffect(() => {
		sidebarWorkspacesRef.current = sidebarWorkspaces;
		if (!authWorkspaceId) {
			setActiveWorkspaceName(null);
			setActiveWorkspaceSystemKind(null);
			return;
		}
		const match = sidebarWorkspaces.find((workspace) => workspace.id === authWorkspaceId);
		if (match) {
			setActiveWorkspaceName(getWorkspaceDisplayName(match, t));
			setActiveWorkspaceSystemKind(match.systemKind ?? null);
		}
	}, [authWorkspaceId, sidebarWorkspaces, t]);

	const sharedFolderNames = React.useMemo(() => {
		// Sidebar folders are derived from accepted placements rather than from a
		// separate folder table. A blank folderName means the note belongs directly
		// to the Shared With Me workspace root.
		const names = new Set<string>();
		for (const placement of sharedPlacements) {
			const folderName = String(placement.folderName || '').trim();
			if (!folderName) continue;
			names.add(folderName);
		}
		return Array.from(names).sort((left, right) => left.localeCompare(right));
	}, [sharedPlacements]);

	React.useEffect(() => {
		if (activeWorkspaceSystemKind !== 'SHARED_WITH_ME') {
			setActiveSharedFolder(null);
			return;
		}
		if (activeSharedFolder && !sharedFolderNames.includes(activeSharedFolder)) {
			setActiveSharedFolder(null);
		}
	}, [activeSharedFolder, activeWorkspaceSystemKind, sharedFolderNames]);

	const visibleSharedPlacements = React.useMemo(() => {
		// For non-SHARED_WITH_ME workspaces, use only the active workspace's placements
		// so personal-workspace shared notes appear without injecting other workspace notes.
		// For SHARED_WITH_ME, filter by the selected folder.
		if (activeWorkspaceSystemKind !== 'SHARED_WITH_ME') return activeWorkspaceSharedPlacements;
		if (!activeSharedFolder) {
			return sharedPlacements.filter((placement) => !String(placement.folderName || '').trim());
		}
		return sharedPlacements.filter((placement) => String(placement.folderName || '').trim() === activeSharedFolder);
	}, [activeSharedFolder, activeWorkspaceSystemKind, activeWorkspaceSharedPlacements, sharedPlacements]);

	const resolvedActiveWorkspace = React.useMemo(() => {
		if (!authWorkspaceId) return null;
		return sidebarWorkspaces.find((workspace) => workspace.id === authWorkspaceId) ?? null;
	}, [authWorkspaceId, sidebarWorkspaces]);

	const resolvedActiveWorkspaceName = React.useMemo(() => {
		if (resolvedActiveWorkspace) {
			return getWorkspaceDisplayName(resolvedActiveWorkspace, t);
		}
		return activeWorkspaceName;
	}, [activeWorkspaceName, resolvedActiveWorkspace, t]);

	const resolvedActiveWorkspaceSystemKind = resolvedActiveWorkspace?.systemKind ?? activeWorkspaceSystemKind;

	const activeWorkspaceSidebarPath = React.useMemo(() => {
		const workspaceLabel = resolvedActiveWorkspaceName || t('workspace.unnamed');
		if (resolvedActiveWorkspaceSystemKind === 'SHARED_WITH_ME' && activeSharedFolder) {
			return `${workspaceLabel} / ${activeSharedFolder}`;
		}
		return workspaceLabel;
	}, [activeSharedFolder, resolvedActiveWorkspaceName, resolvedActiveWorkspaceSystemKind, t]);

	React.useEffect(() => {
		setNoteGridCollaboratorFilter(null);
		setActiveCollectionId(null);
		setActiveLabelIds([]);
		setActiveReminderFilter('all');
		setActiveSortMode('manual');
		setActiveSortGrouping('none');
	}, [activeSharedFolder, authWorkspaceId, sidebarView]);

	React.useEffect(() => {
		if (authStatus !== 'authed' || !authUserId || !authWorkspaceId) {
			setWorkspaceCollaborators([]);
			setWorkspaceCollaboratorsBusy(false);
			return;
		}
		let cancelled = false;
		const loadWorkspaceCollaborators = async (): Promise<void> => {
			setWorkspaceCollaboratorsBusy(true);
			const noteOrder = await manager.getNoteOrder().catch(() => null);
			if (cancelled) return;
			const localDocIds = noteOrder && noteOrder.length > 0
				? noteOrder.toArray().filter((noteId) => !noteId.startsWith('shared-placement:')).map((noteId) => manager.resolveRoomName(noteId)).filter(Boolean)
				: startupHydration.noteOrderIds.filter((noteId) => !noteId.startsWith('shared-placement:')).map((noteId) => manager.resolveRoomName(noteId)).filter(Boolean);
			const sharedDocIds = activeWorkspaceSharedPlacements.map((placement) => String(placement.roomId || '').trim()).filter(Boolean);
			const docIds = [...new Set([...localDocIds, ...sharedDocIds])];
			if (docIds.length === 0) {
				if (!cancelled) {
					setWorkspaceCollaborators([]);
					setWorkspaceCollaboratorsBusy(false);
				}
				return;
			}
			const cachedSnapshots = await Promise.all(docIds.map((docId) => readCachedNoteShareCollaborators(authUserId, docId).catch(() => null)));
			if (cancelled) return;
			setWorkspaceCollaborators(buildWorkspaceCollaboratorEntries(cachedSnapshots));
			if (authOfflineMode || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
				setWorkspaceCollaboratorsBusy(false);
				return;
			}
			const syncedSnapshots = await Promise.all(docIds.map((docId) => syncNoteShareCollaborators(authUserId, docId, { suppressError: true }).catch(() => null)));
			if (cancelled) return;
			setWorkspaceCollaborators(buildWorkspaceCollaboratorEntries(syncedSnapshots.map((snapshot, index) => snapshot ?? cachedSnapshots[index] ?? null)));
			setWorkspaceCollaboratorsBusy(false);
		};
		void loadWorkspaceCollaborators();
		return () => {
			cancelled = true;
		};
	}, [activeWorkspaceSharedPlacements, authOfflineMode, authStatus, authUserId, authWorkspaceId, collaborationRefreshToken, manager, startupHydration.noteOrderIds]);

	// Background-warms the collaborator cache for every shared note across every
	// workspace — not just the active one. The effect above only covers
	// activeWorkspaceSharedPlacements, and NoteGrid's own per-visible-note
	// collaborator sync only runs for notes actually rendered on screen — so a
	// workspace that's never been switched into while online (e.g. Shared With
	// Me on a fresh login that goes offline before it's ever opened) has zero
	// cached collaborator data for any of its notes. That's exactly what made
	// the "manage collaborators" modal show nobody offline, confirmed
	// 2026-08-20. Keyed on a stable roomId signature (not the sharedPlacements
	// array reference) so this only re-runs when the actual set of shared docs
	// changes, not on every unrelated refreshNoteShareState invocation.
	const sharedPlacementRoomIdsSignature = React.useMemo(
		() => [...new Set(sharedPlacements.map((placement) => String(placement.roomId || '').trim()).filter(Boolean))].sort().join('|'),
		[sharedPlacements]
	);
	React.useEffect(() => {
		if (authStatus !== 'authed' || !authUserId) return;
		if (authOfflineMode || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
		const docIds = sharedPlacementRoomIdsSignature ? sharedPlacementRoomIdsSignature.split('|') : [];
		if (docIds.length === 0) return;
		let cancelled = false;
		void (async () => {
			for (let start = 0; start < docIds.length; start += 6) {
				if (cancelled) return;
				const batch = docIds.slice(start, start + 6);
				await Promise.all(batch.map((docId) => syncNoteShareCollaborators(authUserId, docId, { suppressError: true }).catch(() => null)));
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [authOfflineMode, authStatus, authUserId, sharedPlacementRoomIdsSignature]);

	React.useEffect(() => {
		if (!noteGridCollaboratorFilter) return;
		const next = workspaceCollaborators.find((entry) => entry.key === noteGridCollaboratorFilter.key);
		if (!next) return;
		if (
			next.label === noteGridCollaboratorFilter.label &&
			next.email === noteGridCollaboratorFilter.email &&
			next.avatar === noteGridCollaboratorFilter.avatar
		) {
			return;
		}
		setNoteGridCollaboratorFilter({
			key: next.key,
			userId: next.userId,
			label: next.label,
			email: next.email,
			avatar: next.avatar,
		});
	}, [noteGridCollaboratorFilter, workspaceCollaborators]);

	const collectionTree = React.useMemo(() => buildCollectionTree(collections), [collections]);
	const collectionPathById = React.useMemo(() => buildCollectionPathMap(collections), [collections]);
	const collectionParentById = React.useMemo(() => new Map(collections.map((collection) => [collection.id, collection.parentId] as const)), [collections]);
	const activeCollection = React.useMemo(
		() => collections.find((collection) => collection.id === activeCollectionId) ?? null,
		[activeCollectionId, collections]
	);
	const activeLabels = React.useMemo(
		() => labels.filter((label) => activeLabelIds.includes(label.id)),
		[activeLabelIds, labels]
	);
	const activeSortDirection = React.useMemo<SortDirection | undefined>(() => {
		if (!isToggleableSortMode(activeSortMode)) return undefined;
		return sortDirectionByMode[activeSortMode];
	}, [activeSortMode, sortDirectionByMode]);
	const activeFilterChips = React.useMemo(() => {
		const chips: Array<{ key: string; title?: string; value: string; label: string; onClear: () => void; onPrimaryAction?: () => void; primaryAriaLabel?: string }> = [];
		if (noteGridCollaboratorFilter) {
			chips.push({
				key: `collaborator:${noteGridCollaboratorFilter.key}`,
				label: `${t('app.withFilterPrefix')}: ${noteGridCollaboratorFilter.label}`,
				title: `${t('app.withFilterPrefix')}:`,
				value: noteGridCollaboratorFilter.label,
				onClear: () => setNoteGridCollaboratorFilter(null),
			});
		}
		if (activeCollection) {
			const collectionLabel = collectionPathById.get(activeCollection.id) ?? activeCollection.name;
			chips.push({
				key: `collection:${activeCollection.id}`,
				label: `${t('search.collectionPrefix')} ${collectionLabel}`,
				title: t('search.collectionPrefix'),
				value: collectionLabel,
				onClear: () => setActiveCollectionId(null),
			});
		}
		for (const label of activeLabels) {
			chips.push({
				key: `label:${label.id}`,
				label: `${t('search.labelPrefix')} ${label.name}`,
				title: t('search.labelPrefix'),
				value: label.name,
				onClear: () => setActiveLabelIds((current) => current.filter((entry) => entry !== label.id)),
			});
		}
		if (activeReminderFilter !== 'all') {
			const reminderLabels: Record<ReminderFilterMode, string> = {
				all: t('app.sidebarAll'),
				'has-reminder': t('app.sidebarAll'),
				'past-due': t('app.sidebarPastDue'),
				'later-today': t('app.sidebarToday'),
				tomorrow: t('reminders.tomorrow'),
				'next-week': t('app.sidebarNextWeek'),
				'due-soon': t('app.sidebarDueSoon'),
			};
			chips.push({
				key: `reminder:${activeReminderFilter}`,
				label: `${t('app.sidebarReminders')}: ${reminderLabels[activeReminderFilter]}`,
				title: `${t('app.sidebarReminders')}:`,
				value: reminderLabels[activeReminderFilter],
				onClear: () => setActiveReminderFilter('all'),
			});
		}
		if (activeSortMode !== 'manual') {
			const sortLabels: Record<NoteSortMode, string> = {
				manual: 'Manual',
				'date-created': t('app.sidebarDateCreated'),
				'date-updated': t('app.sidebarDateUpdated'),
				alphabetical: t('app.sidebarAlphabetical'),
				'least-accessed': t('app.sidebarLeastAccessed'),
				'most-edited': t('app.sidebarMostEdited'),
			};
			const sortDirectionSuffix = isToggleableSortMode(activeSortMode)
				? `  ${getSortDirectionMarker(sortDirectionByMode[activeSortMode])}`
				: '';
			chips.push({
				key: `sort:${activeSortMode}`,
				label: `${t('app.sidebarSorting')}: ${sortLabels[activeSortMode]}${sortDirectionSuffix}`,
				title: `${t('app.sidebarSorting')}:`,
				value: `${sortLabels[activeSortMode]}${sortDirectionSuffix}`,
				onClear: () => setActiveSortMode('manual'),
				// Sort chips can toggle direction in-place to avoid reopening sidebar menus.
				onPrimaryAction: isToggleableSortMode(activeSortMode)
					? () => {
						setSortDirectionByMode((current) => ({
							...current,
							[activeSortMode]: current[activeSortMode] === 'asc' ? 'desc' : 'asc',
						}));
					}
					: undefined,
				primaryAriaLabel: isToggleableSortMode(activeSortMode)
					? `Toggle sort direction for ${sortLabels[activeSortMode]}`
					: undefined,
			});
		}
		if (activeSortGrouping !== 'none') {
			const groupingLabels: Record<NoteGroupingMode, string> = {
				none: t('app.sidebarClear'),
				week: t('app.sidebarByWeek'),
				month: t('app.sidebarByMonth'),
			};
			chips.push({
				key: `grouping:${activeSortGrouping}`,
				label: `${t('app.sidebarGroupBy')}: ${groupingLabels[activeSortGrouping]}`,
				title: `${t('app.sidebarGroupBy')}:`,
				value: groupingLabels[activeSortGrouping],
				onClear: () => setActiveSortGrouping('none'),
			});
		}
		return chips;
	}, [activeCollection, activeLabels, activeReminderFilter, activeSortGrouping, activeSortMode, collectionPathById, noteGridCollaboratorFilter, sortDirectionByMode, t]);

	const noteGridEmptyStateLabel = React.useMemo(() => {
		// Distinguish "we don't know yet" from "genuinely empty" — without this, a
		// Shared With Me workspace that's never been opened online before going
		// offline shows the exact same "No notes yet." as a workspace that's fully
		// synced and truly has zero notes, with no way to tell the difference.
		// Both flags are required, not just sharedPlacementsHydrated: that one flips
		// true on the very first placements read regardless of whether the broader
		// workspace list was known yet, so alone it can't tell "we searched every
		// Shared-With-Me workspace and found none" apart from "we searched blind,
		// before the workspace list even loaded." sharedWorkspacesPrefetchInformed
		// is the one that actually answers that. See both flags' own declarations.
		if (
			activeWorkspaceSystemKind === 'SHARED_WITH_ME'
			&& connection.state === 'offline'
			&& !(sharedPlacementsHydrated && sharedWorkspacesPrefetchInformed)
			&& sidebarView === 'notes'
		) {
			return t('grid.workspaceNotYetSyncedOffline');
		}
		if (activeCollection) return 'No notes in this collection.';
		if (activeFilterChips.length > 0) return 'No notes match current filters.';
		if (sidebarView === 'archive') return t('grid.archiveEmpty');
		if (sidebarView === 'trash') return 'Trash is empty.';
		return 'No notes yet.';
	}, [activeCollection, activeFilterChips.length, activeWorkspaceSystemKind, connection.state, sharedPlacementsHydrated, sharedWorkspacesPrefetchInformed, sidebarView, t]);

	const noteGridScopeLabel = React.useMemo(() => {
		if (sidebarView === 'images') {
			return `${t('app.sidebarImages')} / ${activeWorkspaceSidebarPath}`;
		}
		if (sidebarView === 'documents') {
			return `${t('app.sidebarDocuments')} / ${activeWorkspaceSidebarPath}`;
		}
		if (viewMode === 'bubble') {
			return 'All Workspaces';
		}
		if (sidebarView === 'archive') {
			return `${t('app.sidebarArchive')} / ${activeWorkspaceSidebarPath}`;
		}
		if (sidebarView === 'trash') {
			return `${t('app.sidebarTrash')} / ${activeWorkspaceSidebarPath}`;
		}
		return activeWorkspaceSidebarPath;
	}, [activeWorkspaceSidebarPath, sidebarView, t, viewMode]);

	// The X on the Documents / Images / Archive / Trash chip: back to the notes grid, closing anything
	// opened on top of the view (the search bar) with it.
	//
	// On a phone the view has history entries of its own: [grid] [Documents], plus [Documents +
	// search] once search is open. This used to repaint only the top one as "notes, search still
	// open", so the search bar stayed up and the [Documents] entry under it survived: closing the
	// search, or pressing Back, landed on it and the gallery came straight back. Now it steps back
	// off every one of the view's entries until it reaches the grid's, the way Back would, and the
	// popstate handler skips drawing the entries it passes (no gallery flash on the way).
	const exitSpecialSidebarView = React.useCallback(() => {
		const current = getOverlaySnapshot();
		const state = typeof window !== 'undefined' ? window.history.state : null;
		if (shouldUseMobileOverlayHistory(isMobileViewport) && isOverlayHistoryState(state) && state.kind !== 'root') {
			exitingSpecialViewRef.current = { steps: 0 };
			recordHistoryNote(`Exit ${current.sidebarView}: stepping back off its entries`);
			if (goBackIfOverlayHistory()) return;
			exitingSpecialViewRef.current = null;
		}
		replaceActiveOverlaySnapshot({
			...current,
			sidebarView: 'notes',
			isMobileSearchOpen: false,
			isMobileSidebarOpen: false,
			isFabOpen: false,
		});
	}, [getOverlaySnapshot, goBackIfOverlayHistory, isMobileViewport, replaceActiveOverlaySnapshot]);

	const selectedNoteSharedPlacement = React.useMemo(
		() => selectedNoteId ? sharedPlacements.find((placement) => placement.aliasId === selectedNoteId) ?? null : null,
		[selectedNoteId, sharedPlacements]
	);

	const applySharedPlacementMetadataLocally = React.useCallback((placementId: string, patch: { collectionId?: string | null; labelIds?: readonly string[]; updatedAt?: string }) => {
		const applyPatch = (placements: readonly SharedNotePlacement[]): readonly SharedNotePlacement[] => placements.map((placement) => {
			if (placement.id !== placementId) return placement;
			return {
				...placement,
				collectionId: patch.collectionId !== undefined ? patch.collectionId : placement.collectionId,
				labelIds: patch.labelIds !== undefined ? [...patch.labelIds] : placement.labelIds,
				updatedAt: patch.updatedAt ?? new Date().toISOString(),
			};
		});
		setSharedPlacements((current) => applyPatch(current));
		setActiveWorkspaceSharedPlacements((current) => applyPatch(current));
		if (authUserId) {
			void patchCachedSharedNotePlacement(authUserId, placementId, patch).catch(() => undefined);
		}
	}, [authUserId]);

	const saveSharedPlacementMetadata = React.useCallback(async (placement: SharedNotePlacement, patch: { collectionId?: string | null; labelIds?: readonly string[] }): Promise<void> => {
		const previousCollectionId = placement.collectionId;
		const previousLabelIds = [...placement.labelIds];
		const optimisticUpdatedAt = new Date().toISOString();
		applySharedPlacementMetadataLocally(placement.id, {
			collectionId: patch.collectionId !== undefined ? patch.collectionId : placement.collectionId,
			labelIds: patch.labelIds !== undefined ? patch.labelIds : placement.labelIds,
			updatedAt: optimisticUpdatedAt,
		});
		const queueForRetry = (): void => {
			if (!authUserId) return;
			queuePlacementMetadataAction({
				id: `${placement.id}:${Date.now()}`,
				userId: authUserId,
				placementId: placement.id,
				collectionId: patch.collectionId,
				labelIds: patch.labelIds,
				createdAt: optimisticUpdatedAt,
			});
		};
		// 'connecting', not just a confirmed 'offline', still counts — that's the whole
		// state a flaky connection likes to sit in while the request below hangs
		// instead of politely failing. Don't even bother trying; straight to the
		// queue. Same fix as the collaborator modal, same bug, different button.
		if (connection.state !== 'connected') {
			queueForRetry();
			return;
		}
		try {
			const result = await updateSharedNotePlacementMetadata({
				placementId: placement.id,
				collectionId: patch.collectionId,
				labelIds: patch.labelIds,
			});
			applySharedPlacementMetadataLocally(result.placement.id, {
				collectionId: result.placement.collectionId,
				labelIds: result.placement.labelIds,
				updatedAt: result.placement.updatedAt,
			});
		} catch (error) {
			if (isNetworkUnavailableError(error)) {
				// The whole point of offline-first: the change you just made should stick,
				// not vanish because the server didn't answer in time. Leave the optimistic
				// state exactly where it is, queue it, and let it sync quietly later instead
				// of rolling back and slapping an error dialog on someone who did nothing wrong.
				queueForRetry();
				return;
			}
			applySharedPlacementMetadataLocally(placement.id, {
				collectionId: previousCollectionId,
				labelIds: previousLabelIds,
				updatedAt: placement.updatedAt,
			});
			showBriefDialog(error instanceof Error ? error.message : 'Unable to update shared note metadata.');
		}
	}, [applySharedPlacementMetadataLocally, authUserId, connection.state, showBriefDialog]);

	const noteCollectionDoc = React.useMemo(
		() => noteCollectionModalState ? (noteCollectionModalState.doc ?? manager.getDoc(noteCollectionModalState.docId || noteCollectionModalState.noteId)) : null,
		[manager, noteCollectionModalState]
	);
	const noteCollectionPlacement = React.useMemo(
		() => noteCollectionModalState ? sharedPlacements.find((placement) => placement.aliasId === noteCollectionModalState.noteId) ?? null : null,
		[noteCollectionModalState, sharedPlacements]
	);
	const noteLabelsDoc = React.useMemo(
		() => noteLabelsModalState ? (noteLabelsModalState.doc ?? manager.getDoc(noteLabelsModalState.docId || noteLabelsModalState.noteId)) : null,
		[manager, noteLabelsModalState]
	);
	const noteLabelsPlacement = React.useMemo(
		() => noteLabelsModalState ? sharedPlacements.find((placement) => placement.aliasId === noteLabelsModalState.noteId) ?? null : null,
		[noteLabelsModalState, sharedPlacements]
	);
	const noteCollectionMetadata = useEffectiveNoteMetadataSnapshot(noteCollectionDoc, noteCollectionPlacement);
	const noteLabelsMetadata = useEffectiveNoteMetadataSnapshot(noteLabelsDoc, noteLabelsPlacement);
	const selectedNoteMetadata = useEffectiveNoteMetadataSnapshot(editorMode === 'none' && selectedNoteId ? openDoc : null, selectedNoteSharedPlacement);

	React.useEffect(() => {
		if (!activeCollectionId) return;
		const nextOpenState: Record<string, boolean> = { collections: true };
		let cursor = collectionParentById.get(activeCollectionId) ?? null;
		while (cursor) {
			nextOpenState[`collection-node:${cursor}`] = true;
			cursor = collectionParentById.get(cursor) ?? null;
		}
		setSidebarGroupsOpen((prev) => ({ ...prev, ...nextOpenState }));
	}, [activeCollectionId, collectionParentById]);
	const handleCreateCollection = React.useCallback((args: { name: string; parentId: string | null }): string | null => {
		if (!collectionsDoc) return;
		return createCollection(collectionsDoc, args)?.id ?? null;
	}, [collectionsDoc]);
	const handleRenameCollection = React.useCallback((collectionId: string, nextName: string): boolean => {
		if (!collectionsDoc) return false;
		return updateCollection(collectionsDoc, collectionId, { name: nextName });
	}, [collectionsDoc]);
	const handleDeleteCollection = React.useCallback((collectionId: string) => {
		if (!collectionsDoc) return;
		deleteCollection(collectionsDoc, collectionId);
		// Clean up all currently-loaded note docs.
		void manager.getNoteOrder().then((noteOrder) => {
			for (const noteId of noteOrder.toArray()) {
				const doc = manager.peekDoc(noteId);
				if (!doc) continue;
				if (readNoteMetadataState(doc).collectionId === collectionId) {
					assignNoteToCollection(doc, null);
				}
			}
		}).catch(() => undefined);
		// Shared placement for the note open in the collection modal.
		if (noteCollectionPlacement && noteCollectionMetadata.collectionId === collectionId) {
			void saveSharedPlacementMetadata(noteCollectionPlacement, { collectionId: null });
		}
		setActiveCollectionId((current) => current === collectionId ? null : current);
	}, [collectionsDoc, manager, noteCollectionMetadata.collectionId, noteCollectionPlacement, saveSharedPlacementMetadata]);
	const handleCreateLabel = React.useCallback((args: { name: string; color?: string | null }): string | null => {
		if (!labelsDoc) return null;
		return createLabel(labelsDoc, args)?.id ?? null;
	}, [labelsDoc]);
	const handleUpdateLabel = React.useCallback((labelId: string, patch: { name?: string; color?: string | null }): boolean => {
		if (!labelsDoc) return false;
		return updateLabel(labelsDoc, labelId, patch);
	}, [labelsDoc]);
	const handleDeleteLabel = React.useCallback((labelId: string) => {
		if (!labelsDoc) return;
		deleteLabel(labelsDoc, labelId);
		// Clean up all currently-loaded note docs.
		void manager.getNoteOrder().then((noteOrder) => {
			for (const noteId of noteOrder.toArray()) {
				const doc = manager.peekDoc(noteId);
				if (!doc) continue;
				const current = readNoteMetadataState(doc).labelIds;
				if (current.includes(labelId)) {
					assignNoteLabels(doc, current.filter((entry) => entry !== labelId));
				}
			}
		}).catch(() => undefined);
		// Shared placement for the note open in the labels modal.
		if (noteLabelsPlacement && noteLabelsMetadata.labelIds.includes(labelId)) {
			void saveSharedPlacementMetadata(noteLabelsPlacement, {
				labelIds: noteLabelsMetadata.labelIds.filter((entry) => entry !== labelId),
			});
		}
		setActiveLabelIds((current) => current.filter((entry) => entry !== labelId));
	}, [labelsDoc, manager, noteLabelsMetadata.labelIds, noteLabelsPlacement, saveSharedPlacementMetadata]);
	const handleSelectNoteCollection = React.useCallback((collectionId: string | null) => {
		if (noteCollectionPlacement) {
			void saveSharedPlacementMetadata(noteCollectionPlacement, { collectionId });
			return;
		}
		if (!noteCollectionDoc) return;
		assignNoteToCollection(noteCollectionDoc, collectionId);
	}, [noteCollectionDoc, noteCollectionPlacement, saveSharedPlacementMetadata]);

	// Lazy cleanup: when a note doc is opened, prune any label/collection IDs that no
	// longer exist in the registry (e.g. the note was offline when a label was deleted).
	const labelIds = React.useMemo(() => new Set(labels.map((l) => l.id)), [labels]);
	const collectionIds = React.useMemo(() => new Set(collections.map((c) => c.id)), [collections]);
	React.useEffect(() => {
		if (!openDoc) return;
		// Skip shared notes (cross-workspace docs). The labelIds / collectionId in a
		// shared Yjs doc belong to the owner's registries, not the current user's.
		// Pruning them would permanently clear the owner's metadata for all collaborators.
		if (!openDocId || !authWorkspaceId || !openDocId.startsWith(`${authWorkspaceId}:`)) return;
		const meta = readNoteMetadataState(openDoc);
		const nextLabelIds = meta.labelIds.filter((id) => labelIds.has(id));
		if (nextLabelIds.length !== meta.labelIds.length) {
			assignNoteLabels(openDoc, nextLabelIds);
		}
		if (meta.collectionId && !collectionIds.has(meta.collectionId)) {
			assignNoteToCollection(openDoc, null);
		}
	}, [openDoc, openDocId, authWorkspaceId, labelIds, collectionIds]);

	const handleToggleNoteLabel = React.useCallback((labelId: string) => {
		const current = noteLabelsMetadata.labelIds;
		const nextLabelIds = current.includes(labelId)
			? current.filter((entry) => entry !== labelId)
			: [...current, labelId];
		if (noteLabelsPlacement) {
			void saveSharedPlacementMetadata(noteLabelsPlacement, { labelIds: nextLabelIds });
			return;
		}
		if (!noteLabelsDoc) return;
		assignNoteLabels(noteLabelsDoc, nextLabelIds);
	}, [noteLabelsDoc, noteLabelsMetadata.labelIds, noteLabelsPlacement, saveSharedPlacementMetadata]);
	const handleSaveNoteReminder = React.useCallback((reminderAt: string | null) => {
		if (!noteReminderModalState) return;
		const { docId, noteId, title } = noteReminderModalState;
		persistNoteReminderState({
			docId,
			noteId,
			workspaceId: authWorkspaceId ?? '',
			reminderAt,
			noteTitle: title || undefined,
		});
		setNoteReminderModalState(null);
	}, [authWorkspaceId, noteReminderModalState, persistNoteReminderState]);

	// Clears a reminder directly (no modal) — used by the overdue-reminder
	// prompt in the note editor and by the Inbox Reminders tab's "Mark done"
	// action. Clearing counts as "done": there's no separate resolved/dismissed
	// state, just whether reminderAt is still set.
	const handleMarkReminderDone = React.useCallback((noteId: string, docId: string, title: string) => {
		persistNoteReminderState({
			docId,
			noteId,
			workspaceId: authWorkspaceId ?? '',
			reminderAt: null,
			noteTitle: title || undefined,
		});
	}, [authWorkspaceId, persistNoteReminderState]);

	React.useEffect(() => {
		if (authStatus !== 'authed' || !authUserId) {
			setNoteReminderByDocId({});
			setNoteReminderFiredByDocId({});
			return;
		}
		const cachedReminders = readCachedReminderStates(authUserId);
		const cachedLookup = applyPendingReminderMutations(buildReminderLookup(cachedReminders));
		if (Object.keys(cachedLookup).length > 0) {
			setNoteReminderByDocId(cachedLookup);
			setNoteReminderFiredByDocId(buildReminderFiredLookup(cachedReminders));
		}
		if (authOfflineMode) return;
		let cancelled = false;
		// Reminder filtering now uses the server scheduler state instead of the
		// editor metadata field so every surface sees the same reminder source.
		void fetchNoteReminderStates()
			.then((data) => {
				if (cancelled) return;
				writeCachedReminderStates(authUserId, data.reminders);
				setNoteReminderByDocId((current) => applyServerReminderStates(current, data.reminders));
				setNoteReminderFiredByDocId(buildReminderFiredLookup(data.reminders));
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, [applyPendingReminderMutations, applyServerReminderStates, authOfflineMode, authStatus, authUserId]);

	React.useEffect(() => {
		if (authStatus !== 'authed' || authOfflineMode) return;
		if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
		void flushPendingReminderMutations();
	}, [authOfflineMode, authStatus, authUserId, flushPendingReminderMutations]);

	React.useEffect(() => {
		if (authStatus !== 'authed' || authOfflineMode || typeof window === 'undefined') return;
		if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
		if (readPendingReminderMutations().length === 0) return;

		let cancelled = false;
		let timer: ReturnType<typeof window.setTimeout> | null = null;

		const attemptFlush = async (): Promise<void> => {
			if (cancelled) return;
			await flushPendingReminderMutationsRef.current().catch(() => undefined);
			if (cancelled) return;
			if (readPendingReminderMutations().length > 0) {
				timer = window.setTimeout(() => {
					timer = null;
					void attemptFlush();
				}, 5_000);
			}
		};

		void attemptFlush();
		return () => {
			cancelled = true;
			if (timer !== null) window.clearTimeout(timer);
		};
	}, [authOfflineMode, authStatus, authUserId, pendingReminderMutationVersion, readPendingReminderMutations]);

	React.useEffect(() => {
		if (authStatus !== 'authed' || !authWorkspaceId) return;
		let cancelled = false;
		void (async () => {
			const noteOrder = await manager.getNoteOrder().catch(() => null);
			if (cancelled) return;
			const localDocIds = noteOrder && noteOrder.length > 0
				? noteOrder.toArray().filter((noteId) => !noteId.startsWith('shared-placement:')).map((noteId) => manager.resolveRoomName(noteId)).filter(Boolean)
				: startupHydration.noteOrderIds.filter((noteId) => !noteId.startsWith('shared-placement:')).map((noteId) => manager.resolveRoomName(noteId)).filter(Boolean);
			const sharedDocIds = visibleSharedPlacements.map((placement) => String(placement.roomId || '').trim()).filter(Boolean);
			const docIds = [...new Set([...localDocIds, ...sharedDocIds])];
			if (docIds.length === 0) return;
			await Promise.all([
				warmWorkspaceImageMetadata(docIds, { onlineRefreshLimit: 24, minIntervalMs: 1500 }),
				// Hydrate the synchronous queued-count cache so the grid's chip-row gate
				// already knows about offline-queued images on warm boot.
				warmQueuedImageCounts(authUserId, docIds),
			]);
		})();
		return () => {
			cancelled = true;
		};
	}, [authStatus, authWorkspaceId, manager, startupHydration.noteOrderIds, visibleSharedPlacements]);

	/**
	 * When startup last made ANY measurable progress.
	 *
	 * The splash's give-up timer used to be a fixed budget, which cannot tell "slow but working"
	 * from "stuck" — so on a genuinely slow connection it fired while data was still arriving and
	 * dumped the user onto an empty grid. This is the clock it uses instead: it resets on every
	 * forward move, so the only thing that ends the wait is real silence.
	 *
	 * `digestShellCount` is in the signature on purpose. Before the registry syncs, nothing else
	 * here changes at all, so without it the first stage of a cold boot would look stalled from
	 * the very first tick.
	 */
	const startupProgressSignature = `${startupSyncStatus.registrySynced}|${startupSyncStatus.totalOrdered}|${startupSyncStatus.loaded}|${startupSyncStatus.digestShellCount}|${startupSyncStatus.connectionState}`;
	const lastStartupProgressAtRef = React.useRef<number>(Date.now());
	React.useEffect(() => {
		lastStartupProgressAtRef.current = Date.now();
	}, [startupProgressSignature]);

	// The reassurance line appears when the count has STOPPED MOVING, not after a fixed wait.
	//
	// A fixed budget cannot tell "slow but working" from "stuck", and on a cold boot it is always
	// still working - so the line fired every time and said something false about the user's
	// connection. Watching the progress signature instead means it only appears when there is
	// genuinely nothing happening, which is the only case worth saying anything about.
	React.useEffect(() => {
		if (typeof window === 'undefined') return;
		if (splashGone || gridReady) {
			setStartupLooksSlow(false);
			return;
		}
		setStartupLooksSlow(false);
		const intervalId = window.setInterval(() => {
			setStartupLooksSlow(Date.now() - lastStartupProgressAtRef.current > STARTUP_STALL_NOTICE_MS);
		}, 1000);
		return () => window.clearInterval(intervalId);
	}, [splashGone, gridReady, startupProgressSignature]);

	/**
	 * Watch the note list and record what other people change.
	 *
	 * Driven by the LOCAL Yjs array rather than by the server event, which is deliberate: a
	 * registry event is only a prompt, not a description. Measured during development - registry
	 * writes arrive for reasons that have nothing to do with notes being added or removed, so
	 * reacting to the event directly would count phantom changes and claim "2 new notes" when
	 * nothing was added. The diff decides what happened; the event only says who did it.
	 */
	React.useEffect(() => {
		if (authStatus !== 'authed' || !authWorkspaceId) return;
		let cancelled = false;
		let detach = (): void => {};
		void (async () => {
			const noteOrder = await manager.getNoteOrder().catch(() => null);
			if (cancelled || !noteOrder) return;
			const readIds = (): string[] => noteOrder.toArray().filter((value): value is string => typeof value === 'string');
			lastSeenNoteIdsRef.current = readIds();
			const onChange = (event: Y.YArrayEvent<string>): void => {
				const next = readIds();
				/**
				 * The initial reconciliation is NO LONGER suppressed here, and that reversal is
				 * deliberate.
				 *
				 * It was suppressed to stop cold-start catch-up being announced as news - but that
				 * mechanism was inferred from reading the code, never observed, and suppressing it
				 * broke something real: the flag that says "this workspace has reconciled" is only
				 * set when a pass completes, and on a slow link (measured: socket handshake p50
				 * 15s, last room synced at 37s) a placement fetch can fail, leave the flag unset,
				 * and send the NEXT pass - carrying a genuine trashing - down the suppressed path.
				 * The note vanished with no chip at all.
				 *
				 * It also had the failure direction backwards. This whole feature treats an
				 * unattributed change as somebody else's precisely because deferring is the less
				 * intrusive mistake; silence is the intrusive one.
				 *
				 * The origin is still tagged, and the trace below reports it. If cold-start
				 * tombstones reappear, the trace will name the initial reconcile as their source
				 * and the mechanism will be confirmed instead of assumed.
				 */
				// Until the first paint is done, follow the list without judging it.
				if (!pendingChangesArmedRef.current) {
					lastSeenNoteIdsRef.current = next;
					return;
				}
				const { added, removed } = diffNoteIds(lastSeenNoteIdsRef.current, next);
				if (added.length === 0 && removed.length === 0) {
					lastSeenNoteIdsRef.current = next;
					return;
				}
				recordPendingChangeTrace('list-diff', {
					added: added.length,
					removed: removed.length,
					ids: [...added, ...removed].slice(0, 4),
					local: event.transaction.local,
					origin: event.transaction.origin === NOTE_ORDER_INITIAL_RECONCILE_ORIGIN
						? 'initial-reconcile'
						: event.transaction.origin === NOTE_ORDER_RECONCILE_ORIGIN
							? 'reconcile'
							: 'other',
				});
				// `transaction.local` is what makes creating a note instant. A local write fires
				// this observer immediately, while its attribution event is 10s behind it, so
				// waiting for the server to say "that was you" withheld every note the user made
				// from the user who made it. See resolveNoteListChangeAuthor.
				const now = Date.now();
				const byUserId = resolveNoteListChangeAuthor({
					isLocalTransaction: event.transaction.local,
					isServerReconcile: event.transaction.origin === NOTE_ORDER_RECONCILE_ORIGIN,
					userInitiatedAt: userInitiatedPlacementChangeAtRef.current,
					userActionWindowMs: USER_INITIATED_PLACEMENT_WINDOW_MS,
					authUserId: authUserId ?? null,
					attribution: noteOrderAttributionRef.current,
					now,
					windowMs: NOTE_CHANGE_ATTRIBUTION_WINDOW_MS,
				});
				recordPendingChangeTrace('list-diff-author', { resolved: byUserId ?? 'UNKNOWN', me: authUserId ?? '-' });
				setPendingNoteChanges((state) => applyNoteListDiff(state, {
					added,
					removed,
					byUserId,
					at: now,
					authUserId: authUserId ?? null,
					// Mirroring server state rather than carrying out something done here. The
					// server still sees THIS user writing the registry and will name them as the
					// actor, so the entry has to be marked or retractOwnNoteListChanges will throw
					// it away ten seconds later - which is exactly what happened to the tombstone
					// for a revoked share.
					viaReconcile: event.transaction.origin === NOTE_ORDER_RECONCILE_ORIGIN,
				}));
				// Accounted for, so the next diff measures from here.
				lastSeenNoteIdsRef.current = next;
			};
			noteOrder.observe(onChange);
			detach = () => noteOrder.unobserve(onChange);
		})();
		return () => {
			cancelled = true;
			detach();
		};
	}, [authStatus, authWorkspaceId, authUserId, manager]);

	/**
	 * Arm the pending set once this workspace's note list has stopped filling in.
	 *
	 * **This effect is the SINGLE owner of `pendingChangesArmedRef`.** It used to be two effects -
	 * one arming on `gridReady`, one disarming on a workspace switch - and that combination had a
	 * bug that disabled the whole feature:
	 *
	 * On a switch into a workspace with a warm render snapshot, the splash code calls
	 * `setGridReady(true)` when it is ALREADY true. React bails out, `gridReady` never changes
	 * value, and so the arming effect (whose only dependency it was) never re-ran - while the
	 * switch effect had already set the flag to false. One switch into a previously-visited
	 * workspace and nothing was ever withheld again for the rest of the session. It looked
	 * intermittent because a COLD workspace does toggle gridReady and does re-arm.
	 *
	 * The gate is now the registry being synced plus the list being quiet, which is what "the
	 * startup fill-in has finished" actually means. `totalOrdered` is in the dependencies on
	 * purpose: every change in the note count restarts the settle timer, so a slow trickle of
	 * notes keeps deferring the arm instead of being counted as arrivals.
	 */
	React.useEffect(() => {
		// Disarm first, unconditionally. A workspace switch re-runs this, and until the new
		// workspace has settled its fill-in must not be mistaken for other people's work.
		pendingChangesArmedRef.current = false;
		recordPendingChangeTrace('disarm', {
			gridReady,
			registrySynced: startupSyncStatus.registrySynced,
			totalOrdered: startupSyncStatus.totalOrdered,
		});
		if (typeof window === 'undefined') return;
		if (!gridReady || !startupSyncStatus.registrySynced) return;
		const timer = window.setTimeout(() => {
			pendingChangesArmedRef.current = true;
			recordPendingChangeTrace('ARMED');
		}, PENDING_CHANGES_ARM_SETTLE_MS);
		return () => window.clearTimeout(timer);
	}, [gridReady, authWorkspaceId, startupSyncStatus.registrySynced, startupSyncStatus.totalOrdered]);

	// A workspace switch is a flush point, and the pending set is per workspace anyway. Arming is
	// NOT touched here - the effect above owns that flag.
	const prevPendingWorkspaceRef = React.useRef<string | null>(authWorkspaceId);
	React.useEffect(() => {
		if (prevPendingWorkspaceRef.current === authWorkspaceId) return;
		prevPendingWorkspaceRef.current = authWorkspaceId;
		noteOrderAttributionRef.current = null;
		lastSeenNoteIdsRef.current = [];
		setPendingNoteChanges((state) => clearPendingNoteChanges(state));
	}, [authWorkspaceId]);

	// ── Surviving a reload ────────────────────────────────────────────────────────────────────
	//
	// Which (user, workspace) the pending set in state currently belongs to. STATE, not a ref, and
	// that is load-bearing: refs mutate synchronously during an effect pass, so a ref would let the
	// save effect below fire in the same pass as a workspace switch, see the key already updated to
	// the NEW workspace but `pendingNoteChanges` still holding the OLD one, and write one
	// workspace's chips into the other's key. State updates batch, so the save effect only ever
	// sees a scope and a set from the same render.
	const [pendingChangesScope, setPendingChangesScope] = React.useState<string | null>(null);
	const pendingChangesStorageKey = authStatus === 'authed' && authUserId && authWorkspaceId
		? `${authUserId}::${authWorkspaceId}`
		: null;

	React.useEffect(() => {
		if (!pendingChangesStorageKey) {
			// Signed out: forget the scope so signing back in rehydrates rather than trusting a
			// set that belongs to the previous session.
			setPendingChangesScope((current) => (current === null ? current : null));
			return;
		}
		if (pendingChangesScope === pendingChangesStorageKey) return;
		const restored = loadPendingEditedChanges(authUserId, authWorkspaceId);
		setPendingChangesScope(pendingChangesStorageKey);
		if (restored.size === 0) return;
		setPendingNoteChanges((state) => {
			// A live entry that arrived this session is fresher than anything on disk, so it wins.
			const next = new Map(state);
			for (const [noteId, change] of restored) {
				if (!next.has(noteId)) next.set(noteId, change);
			}
			return next;
		});
	}, [authUserId, authWorkspaceId, pendingChangesScope, pendingChangesStorageKey]);

	React.useEffect(() => {
		if (!pendingChangesStorageKey) return;
		if (pendingChangesScope !== pendingChangesStorageKey) return;
		savePendingEditedChanges(authUserId, authWorkspaceId, pendingNoteChanges);
	}, [authUserId, authWorkspaceId, pendingChangesScope, pendingChangesStorageKey, pendingNoteChanges]);

	const [isPendingChangesOpen, setIsPendingChangesOpen] = React.useState(false);
	const pendingChipWrapRef = React.useRef<HTMLDivElement | null>(null);
	const pendingChipRef = React.useRef<HTMLDivElement | null>(null);
	const pendingPanelRef = React.useRef<HTMLDivElement | null>(null);
	/**
	 * Where to draw the popover, measured from the chip and clamped to the viewport.
	 *
	 * The panel is PORTALLED to document.body rather than nested under the chip. Nested, it was
	 * invisible on a phone and there was no way to tell which ancestor was responsible: the chip
	 * lives in a WRAPPING chip row inside a sticky header, so `top: 100%` and `left: 0` resolve
	 * against whatever happens to be the nearest positioned ancestor, and a 200px panel anchored
	 * to a chip that wrapped right of centre runs off a narrow screen anyway. Measuring and
	 * clamping removes the entire question. Same approach as the bubble colour picker below.
	 */
	const [pendingChangesPanelPos, setPendingChangesPanelPos] = React.useState<{ top: number; left: number; width: number } | null>(null);

	const measurePendingChangesPanel = React.useCallback(() => {
		if (typeof window === 'undefined') return;
		const rect = pendingChipRef.current?.getBoundingClientRect();
		if (!rect) return;
		const width = Math.min(300, Math.max(200, window.innerWidth - 24));
		const left = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - width - 12));
		// Below the chip when there is room, otherwise above it.
		const estimatedHeight = 128;
		const below = rect.bottom + 6;
		const top = below + estimatedHeight <= window.innerHeight - 12
			? below
			: Math.max(12, rect.top - estimatedHeight - 6);
		setPendingChangesPanelPos({ top, left, width });
	}, []);

	const togglePendingChangesPanel = React.useCallback(() => {
		setIsPendingChangesOpen((open) => {
			if (!open) measurePendingChangesPanel();
			return !open;
		});
	}, [measurePendingChangesPanel]);

	/**
	 * The chip is a plain div with onClick, exactly like the filter chips beside it.
	 *
	 * It once carried a delegated touchend handler, on the theory that a tap in a scrollable row
	 * can be denied a click (a real and recurring hazard here - see the media-sheet notes in
	 * CLAUDE.md). It was unnecessary: the filter chips in this same row are built identically with
	 * no touch handling and have always worked, and instrumenting the chip on a phone showed
	 * React's onClick firing on the first tap. What was actually broken was the popover's
	 * POSITION, not the tap.
	 *
	 * The delegate was removed rather than left in, because it has to preventDefault() on touchend
	 * to avoid double-firing, and suppressing the synthetic click is itself a bug this codebase has
	 * hit three times. It also caused one here: the ghost-click window it opened swallowed the very
	 * click it dispatched.
	 */
	/**
	 * Close the popover on a click anywhere else, and on Escape.
	 *
	 * `pointerdown` rather than `click`, so it closes on the press that begins an interaction
	 * elsewhere instead of waiting for a click that may never arrive - a drag, or a tap the browser
	 * decides was the start of a scroll and never synthesises a click for. That second case is a
	 * documented trap in this codebase (see the media-sheet notes in CLAUDE.md), and a popover that
	 * refuses to close is exactly how it shows up.
	 *
	 * The listener is only attached while the popover is open, so it costs nothing the rest of the
	 * time. It is NOT on capture, so a control inside the popover handles its own press first.
	 */
	React.useEffect(() => {
		if (!isPendingChangesOpen) return;
		if (typeof document === 'undefined') return;
		const handlePointerDown = (event: PointerEvent | MouseEvent | TouchEvent): void => {
			const target = event.target;
			if (!(target instanceof Node)) return;
			// The panel is portalled to body, so it is NOT inside the wrapper - checking only the
			// wrapper would close the popover the instant anybody pressed a control inside it.
			if (pendingChipWrapRef.current?.contains(target)) return;
			if (pendingPanelRef.current?.contains(target)) return;
			setIsPendingChangesOpen(false);
		};
		const handleKeyDown = (event: KeyboardEvent): void => {
			if (event.key === 'Escape') setIsPendingChangesOpen(false);
		};
		document.addEventListener('pointerdown', handlePointerDown);
		document.addEventListener('keydown', handleKeyDown);
		// Fixed positioning means scrolling or resizing would leave it behind.
		window.addEventListener('scroll', measurePendingChangesPanel, true);
		window.addEventListener('resize', measurePendingChangesPanel);
		return () => {
			document.removeEventListener('pointerdown', handlePointerDown);
			document.removeEventListener('keydown', handleKeyDown);
			window.removeEventListener('scroll', measurePendingChangesPanel, true);
			window.removeEventListener('resize', measurePendingChangesPanel);
		};
	}, [isPendingChangesOpen, measurePendingChangesPanel]);

	/** Apply everything that was held back. */
	const flushPendingNoteChanges = React.useCallback(() => {
		setPendingNoteChanges((state) => clearPendingNoteChanges(state));
	}, []);

	const pendingNoteChangeSummary = React.useMemo(
		() => summarisePendingNoteChanges(pendingNoteChanges),
		[pendingNoteChanges]
	);
	const withheldNoteIds = React.useMemo(
		() => pendingAddedNoteIds(pendingNoteChanges),
		[pendingNoteChanges]
	);
	// Edited and removed notes are the opposite case to withheld ones: both are ON the grid and
	// marked, rather than being kept off it. All the grid needs is what happened and who did it, so
	// it can explain a card that grew or shrank on its own, or one that is no longer there.
	const pendingCardChanges = React.useMemo(
		() => pendingCardNoteChanges(pendingNoteChanges),
		[pendingNoteChanges]
	);
	/**
	 * Notes that have LEFT - trashed by somebody else, permanently deleted, or shared access
	 * revoked - and are being held on the grid as dimmed tombstones until the user applies it.
	 *
	 * Letting them simply vanish is what closes the gap up and slides everything below them, which
	 * is the same complaint as a note appearing unannounced, just in the other direction.
	 */
	const heldRemovedNoteIds = React.useMemo(
		() => pendingRemovedNoteIds(pendingNoteChanges),
		[pendingNoteChanges]
	);

	/**
	 * Somebody else trashed a note that is on the grid.
	 *
	 * Reported by NoteGrid's metadata observer rather than derived from the note list, because
	 * `trashNote` writes `metadata.trashed` and never touches `noteOrder` - so a trashing is
	 * invisible to the note-list diff. It cannot wait for the server's announcement either: that is
	 * debounced 10s, by which time the card has already gone, and holding it afterwards would bring
	 * it back from the dead. See the observer for the full reasoning.
	 *
	 * Attribution is resolved the same way a note-list change is, which means it is almost always
	 * null at this point - the name arrives later via `attributeNoteRemoval`.
	 */
	const handleNoteTrashedRemotely = React.useCallback((
		noteId: string,
		context: { isLocalTransaction: boolean; origin: unknown; actorUserId: string | null }
	) => {
		if (!pendingChangesArmedRef.current) {
			// The single most useful line in the trace: a real change arrived and was dropped
			// because a 1.2s settle timer had re-opened. See PENDING_CHANGES_ARM_SETTLE_MS.
			recordPendingChangeTrace('trash-DROPPED-not-armed', { note: noteId.slice(0, 8) });
			return;
		}
		const now = Date.now();
		/**
		 * If the note says who trashed it, that settles it - no window, no correlation.
		 *
		 * Two things fall out of trusting it. The tombstone can name somebody immediately instead
		 * of waiting ~10s for `attributeNoteRemoval` to fill it in; and when the actor turns out to
		 * be the signed-in user, `applyNoteRemoved` discards the entry outright, so trashing a note
		 * on one device no longer leaves a tombstone on your other one.
		 *
		 * Notes trashed before the field existed read null and fall through to the old path.
		 */
		const byUserId = context.actorUserId ?? resolveNoteListChangeAuthor({
			isLocalTransaction: context.isLocalTransaction,
			isServerReconcile: context.origin === NOTE_ORDER_RECONCILE_ORIGIN,
			userInitiatedAt: userInitiatedPlacementChangeAtRef.current,
			userActionWindowMs: USER_INITIATED_PLACEMENT_WINDOW_MS,
			authUserId: authUserId ?? null,
			attribution: noteOrderAttributionRef.current,
			now,
			windowMs: NOTE_CHANGE_ATTRIBUTION_WINDOW_MS,
		});
		recordPendingChangeTrace('trash-handled', {
			note: noteId.slice(0, 8),
			resolved: byUserId ?? 'UNKNOWN',
			// 'note' means the actor came off the note itself; 'inferred' means we fell back to
			// matching a debounced event by time, which is the old behaviour.
			source: context.actorUserId ? 'note' : 'inferred',
			own: byUserId != null && byUserId === authUserId,
		});
		setPendingNoteChanges((state) => applyNoteRemoved(state, {
			noteId,
			byUserId,
			at: now,
			authUserId: authUserId ?? null,
			reason: 'trashed',
			// This device saw the key flip on a remote update; it did not write it as a reconcile.
			viaReconcile: context.origin === NOTE_ORDER_RECONCILE_ORIGIN,
		}));
	}, [authUserId]);

	/**
	 * A note came back out of the trash, so nothing marked on it is news any more.
	 *
	 * Reported: a note carrying two collaborators' edit chips was trashed - which ended the
	 * collaboration - and restored, and the chips came back naming two people who no longer had
	 * access to it. Trashing already clears the entry (see onDeleteSelectedNote), so this is the
	 * backstop that also covers notes trashed before that existed, a remote restore, and the
	 * bubble-view modal's direct `setNoteTrashed` call.
	 */
	const handleNoteRestored = React.useCallback((noteId: string) => {
		setPendingNoteChanges((state) => {
			const next = resolveNoteChange(state, noteId);
			if (next !== state) recordPendingChangeTrace('cleared-by-restore', { note: noteId.slice(0, 8) });
			return next;
		});
	}, []);

	/**
	 * Somebody else added or removed an attachment - an image, a document, or a link preview.
	 *
	 * This is the gap he found by observation: adding a link or a drawing darkened the card for
	 * collaborators and adding an image or a document did not. Nothing to do with the kind of
	 * attachment. Drawings write `drawingIds` into the note's Yjs doc and a link's URL goes into
	 * its text, so both produce a Yjs update, which is what becomes `note-changed`. Images and
	 * documents are uploaded over REST into SQL and never touch the document, so nothing fired.
	 * The mark was tracking "did the Yjs document change" rather than "did somebody change this".
	 *
	 * An event with no actor is deliberately ignored. The server attaches one only to things a
	 * PERSON did, so OCR completing, a preview being generated and a format conversion all stay
	 * silent - nobody did those, and they can arrive minutes later. Keeping the test here as
	 * "is there an actor" rather than a list of reason strings means a background event added
	 * later is silent without anyone remembering to update this.
	 *
	 * `applyNoteEdited` drops your own changes, so uploading something does not mark your own card.
	 */
	const recordRemoteNoteMediaEdit = React.useCallback((docId: string, actorUserId: string | null) => {
		if (!actorUserId) return;
		if (!pendingChangesArmedRef.current) return;
		// The grid keys a note shared WITH you by its placement alias, not by the room it lives
		// in - that room belongs to the owner's workspace. Same translation the note-changed
		// branch does.
		const aliasForRoom = sharedPlacementsRef.current.find(
			(placement) => String(placement.roomId || '') === docId
		);
		const separatorIndex = docId.indexOf(':');
		const gridNoteId = aliasForRoom
			? aliasForRoom.aliasId
			: (separatorIndex > 0 ? docId.slice(separatorIndex + 1) : '');
		if (!gridNoteId) return;
		recordPendingChangeTrace('media-edit', {
			note: gridNoteId.slice(0, 8),
			by: actorUserId.slice(0, 8),
		});
		setPendingNoteChanges((state) => applyNoteEdited(state, {
			noteId: gridNoteId,
			byUserId: actorUserId,
			at: Date.now(),
			authUserId: authUserId ?? null,
		}));
	}, [authUserId]);
	const recordRemoteNoteMediaEditRef = React.useRef(recordRemoteNoteMediaEdit);
	recordRemoteNoteMediaEditRef.current = recordRemoteNoteMediaEdit;

	/**
	 * A held note turned out to be one the signed-in user made, according to the note itself.
	 *
	 * This is the replacement for the 15s retraction window on the path that actually matters. The
	 * retraction had to guess which held entries a debounced, id-less event explained; this names
	 * one specific note and fires when its data arrives, so it works the same on any connection.
	 */
	const handleWithheldNoteResolved = React.useCallback((
		noteId: string,
		info: { authorUserId: string | null; trashed: boolean }
	) => {
		setPendingNoteChanges((state) => {
			/**
			 * Obsolete beats whose-it-is. A held note that has since been trashed is not worth
			 * offering whoever made it: applying it would show the card and then hide it again,
			 * moving the grid twice to say nothing. Same conclusion the added-then-removed rule
			 * already reaches when both halves happen to arrive as list changes.
			 */
			if (info.trashed) {
				const next = dropObsoleteWithheldNote(state, noteId);
				if (next !== state) {
					recordPendingChangeTrace('withheld-dropped-trashed', { note: noteId.slice(0, 8) });
				}
				return next;
			}
			if (!info.authorUserId) return state;
			const next = resolveOwnPendingAdd(state, {
				noteId,
				authorUserId: info.authorUserId,
				authUserId: authUserId ?? null,
			});
			if (next !== state) {
				recordPendingChangeTrace('released-by-author', { note: noteId.slice(0, 8) });
			}
			return next;
		});
	}, [authUserId]);

	/**
	 * Somebody revoked this user's access to a shared note.
	 *
	 * Handled from the event rather than from the alias prune that follows it, for one reason worth
	 * stating: `note-share-revoked` is published directly by `noteShareRouter` and is NOT put
	 * through the 10s note-change notifier, so it carries the actor's id and arrives at once. That
	 * makes revocation the only one of the three removal causes that can name somebody immediately.
	 *
	 * The event names the OWNER's room, so it has to be translated into this user's alias. It still
	 * resolves here because this handler is upstream of `refreshNoteShareState` - the placement has
	 * not been pruned yet when we look.
	 */
	const handleNoteShareRevokedRef = React.useRef<(docId: string, byUserId: string | null) => void>(() => {});
	const handleNoteShareRevoked = React.useCallback((docId: string, byUserId: string | null) => {
		if (!pendingChangesArmedRef.current) {
			recordPendingChangeTrace('revoke-DROPPED-not-armed', { doc: docId.slice(-8) });
			return;
		}
		const aliasForRoom = sharedPlacementsRef.current.find(
			(placement) => String(placement.roomId || '') === docId
		);
		if (!aliasForRoom) {
			// The event names the OWNER's room; without a placement there is nothing to translate
			// it to. If this shows up, the placement was pruned before the event was handled.
			recordPendingChangeTrace('revoke-NO-PLACEMENT', { doc: docId.slice(-8) });
			return;
		}
		recordPendingChangeTrace('revoke-handled', {
			note: aliasForRoom.aliasId.slice(-8),
			by: byUserId ?? 'UNKNOWN',
		});
		setPendingNoteChanges((state) => applyNoteRemoved(state, {
			noteId: aliasForRoom.aliasId,
			byUserId,
			at: Date.now(),
			authUserId: authUserId ?? null,
			reason: 'revoked',
			// The prune that follows is this device's own reconcile write, and the server will
			// report THIS USER as the actor for it. Marking the entry keeps
			// retractOwnNoteListChanges from throwing the tombstone away ten seconds later.
			viaReconcile: true,
		}));
	}, [authUserId]);
	handleNoteShareRevokedRef.current = handleNoteShareRevoked;

	/**
	 * Keep DocumentManager's acting user in step with auth, so anything it writes on the user's
	 * behalf can record who did it. See setActingUserId.
	 */
	React.useEffect(() => {
		manager.setActingUserId(authStatus === 'authed' ? (authUserId ?? null) : null);
	}, [manager, authStatus, authUserId]);

	const sharedWithMeWorkspaceId = React.useMemo(() => {
		const sharedWorkspace = sidebarWorkspaces.find((workspace) => workspace.systemKind === 'SHARED_WITH_ME');
		return sharedWorkspace?.id ?? null;
	}, [sidebarWorkspaces]);

	React.useEffect(() => {
		if (typeof window === 'undefined') return;
		if (authStatus !== 'authed' || splashGone || gridReady) return;
		if (!authWorkspaceId && sidebarWorkspacesBusy) return;
		// The hard cap exists so a dead WS, a vanished note doc, or a server that never answers
		// cannot strand the user on the splash forever. It is NOT meant to be the normal way the
		// splash goes away — and at 2.2s/4.2s it was exactly that on any slow connection, which is
		// the bug: it dismissed the splash without checking whether the grid had anything to show,
		// so the user got an empty grid and a long silent wait while data trickled in.
		//
		// Now it is a genuine last resort, and the splash reports progress while it waits, so a
		// long wait is legible instead of looking broken.
		//
		// 30s rather than something longer: if the cap fires, what the user gets is either a grid
		// of real cards or an honest "Loading your notes…" line, neither of which is a disaster.
		// A splash that sits there for the best part of a minute, by contrast, just looks broken.
		// So the cost of firing too early is now low and the cost of firing too late is high —
		// which is the opposite of the trade-off at 4.2s, when firing early meant an empty grid.
		//
		// The short "warm" cap has to be judged against the workspace actually being shown, not
		// the one the app started in. `hasWarmStartupCache` is computed once, for the startup
		// workspace — so switching to a workspace this device has never rendered still took the
		// 2.2s path and dismissed the splash into an empty grid. That is the reported
		// "switch to Personal, spinner, then an empty notes grid": a warm cap applied to a cold
		// workspace.
		const hasWarmCacheForVisibleWorkspace = authWorkspaceId
			? hasWorkspaceRenderSnapshot(authWorkspaceId)
			: hasWarmStartupCache;
		const dismiss = (reason: string, stalledForMs: number) => {
			void logClientEvent('APP_SPLASH_FALLBACK_DISMISS', {
				reason,
				stalledForMs,
				hasWarmStartupCache,
				hasWarmCacheForVisibleWorkspace,
				authWorkspaceId,
				registrySynced: startupSyncStatus.registrySynced,
				totalOrdered: startupSyncStatus.totalOrdered,
				pending: startupSyncStatus.pending,
				digestShellCount: startupSyncStatus.digestShellCount,
				sidebarWorkspacesCount: sidebarWorkspaces.length,
				sidebarWorkspacesBusy,
				sharedWithMeWorkspaceId,
				activeWorkspaceSystemKind,
				isMobileViewport,
			});
			setGridReady(true);
			if (splashGoneRef.current) return;
			clearTimeout(splashTimerRef.current);
			splashTimerRef.current = window.setTimeout(() => setSplashGone(true), 500);
		};

		// A warm start has a cached render to fall back on, so a short fixed budget is right: it is
		// not waiting on a network to have something to show.
		if (hasWarmCacheForVisibleWorkspace) {
			const timerId = window.setTimeout(() => dismiss('warm-cache-budget', 2200), 2200);
			return () => window.clearTimeout(timerId);
		}

		// A COLD start gets a stall watchdog instead of a budget.
		//
		// A fixed cap cannot tell "slow but working" from "stuck", and on a genuinely slow
		// connection it fired while data was still arriving — dismissing the splash onto an empty
		// grid, which is the whole bug. So the only thing that ends the wait is real silence:
		// the clock resets on every forward move (registry sync, note count, pending count,
		// digest shells), and this gives up only after nothing at all has happened for 20s.
		//
		// That is bounded without being a deadline: a slow-but-progressing boot can take as long
		// as it needs, while a genuinely dead connection still releases in 20s.
		const STARTUP_STALL_MS = 20000;
		const timerId = window.setInterval(() => {
			const stalledForMs = Date.now() - lastStartupProgressAtRef.current;
			if (stalledForMs < STARTUP_STALL_MS) return;
			window.clearInterval(timerId);
			dismiss('no-progress', stalledForMs);
		}, 1000);
		return () => {
			window.clearInterval(timerId);
		};
	}, [
		activeWorkspaceSystemKind,
		authStatus,
		authWorkspaceId,
		gridReady,
		hasWarmStartupCache,
		isMobileViewport,
		sharedWithMeWorkspaceId,
		sidebarWorkspaces.length,
		sidebarWorkspacesBusy,
		splashGone,
		startupSyncStatus,
	]);

	const loadSidebarWorkspaces = React.useCallback(async (): Promise<void> => {
		if (sidebarWorkspacesBusy) return;
		if (authStatus !== 'authed') return;
		setSidebarWorkspacesBusy(true);
		setSidebarWorkspacesError(null);
		let hasCachedWorkspaces = false;
		if (authUserId) {
			const cached = await readCachedWorkspaceSnapshot(authUserId, deviceId);
			if (cached.workspaces.length > 0) {
				hasCachedWorkspaces = true;
				setSidebarWorkspaces(cached.workspaces);
			}
			if (typeof navigator !== 'undefined' && navigator.onLine === false) {
				setSidebarWorkspacesBusy(false);
				return;
			}
		}
		try {
			const res = await fetch(`/api/workspaces?deviceId=${encodeURIComponent(deviceId)}`,
				{ credentials: 'include' }
			);
			const body = await res.json().catch(() => null);
			if (!res.ok) {
				const msg = body && typeof body.error === 'string' ? body.error : `Request failed (${res.status})`;
				throw new Error(msg);
			}
			const next = mapWorkspaceList(body && Array.isArray(body.workspaces) ? body.workspaces : []);
			const nextActiveWorkspaceId = body && typeof body.activeWorkspaceId === 'string' ? String(body.activeWorkspaceId) : null;
			let resolvedWorkspaces = next;
			let resolvedActiveWorkspaceId = nextActiveWorkspaceId;
			if (authUserId) {
				// Prefer the locally-selected workspace (authWorkspaceId) over the server's
				// stale activeWorkspaceId when the server's list contains the local selection.
				// Without this guard, loadSidebarWorkspaces overwrites IndexedDB with the
				// server's old workspace A, causing the prefs-hydration effect to see a
				// "newer" local selection of A and revert an offline switch to B.
				const localActiveWorkspaceId =
					authWorkspaceId && next.some((w) => w.id === authWorkspaceId)
						? authWorkspaceId
						: nextActiveWorkspaceId;
				await cacheWorkspaceSnapshot({
					userId: authUserId,
					deviceId,
					activeWorkspaceId: localActiveWorkspaceId,
					workspaces: next,
				});
				const merged = await readCachedWorkspaceSnapshot(authUserId, deviceId);
				resolvedWorkspaces = merged.workspaces;
				resolvedActiveWorkspaceId = merged.activeWorkspaceId;
				setSidebarWorkspaces(merged.workspaces);
				writeWorkspaceListLocalCache(authUserId, merged.workspaces);
			} else {
				setSidebarWorkspaces(next);
				writeWorkspaceListLocalCache(authUserId ?? '', next);
			}
			const activeWorkspaceMissing = Boolean(
				authWorkspaceId && !resolvedWorkspaces.some((workspace) => workspace.id === authWorkspaceId)
			);
			if (activeWorkspaceMissing) {
				handleRemoteWorkspaceRemoval({
					nextActiveWorkspaceId: resolvedActiveWorkspaceId,
					hasOtherWorkspaces: resolvedWorkspaces.length > 0,
				});
			} else if (!authWorkspaceId && resolvedActiveWorkspaceId) {
				handleWorkspaceActivatedRef.current(resolvedActiveWorkspaceId);
			}
		} catch (err) {
			if (!hasCachedWorkspaces) {
				setSidebarWorkspacesError(err instanceof Error ? err.message : t('workspace.loadFailed'));
			}
		} finally {
			setSidebarWorkspacesBusy(false);
		}
	}, [authStatus, authUserId, authWorkspaceId, deviceId, handleRemoteWorkspaceRemoval, sidebarWorkspacesBusy, t]);

	const loadSidebarWorkspacesRef = React.useRef(loadSidebarWorkspaces);

	React.useEffect(() => {
		loadSidebarWorkspacesRef.current = loadSidebarWorkspaces;
		// Let in to an encrypted workspace: the list says so, and its rooms try their keys again.
		maybeLetInRef.current = () => {
			if (authUserId) manager.setEncryptedRoomKeyResolver(createRoomKeyResolver(deviceKeyStore(), authUserId, createBecomeDeviceApi()));
			void loadSidebarWorkspaces().catch(() => undefined);
		};
	}, [authUserId, loadSidebarWorkspaces, manager]);

	React.useEffect(() => {
		if (typeof window === 'undefined') return;
		const eventName = getWorkspaceMetadataChangedEventName();
		const onWorkspaceMetadataChanged = (): void => {
			const browserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
			if (!authOfflineMode && !browserOffline) {
				return;
			}
			void loadSidebarWorkspacesRef.current();
		};
		window.addEventListener(eventName, onWorkspaceMetadataChanged as EventListener);
		return () => {
			window.removeEventListener(eventName, onWorkspaceMetadataChanged as EventListener);
		};
	}, [authOfflineMode]);

	const refreshNoteShareStateImpl = React.useCallback(async (): Promise<void> => {
		// This is the single reconciliation point for collaboration UI state:
		// - replay queued accept/decline actions once connectivity returns
		// - refresh the notification badge/modal contents
		// - refresh alias-mounted shared note placements for the grid/sidebar
		if (authStatus !== 'authed' || !authUserId) {
			setSharedPlacements([]);
			setActiveWorkspaceSharedPlacements([]);
			setSharedPlacementsHydrated(false);
			setSharedPlacementsRefreshFailed(false);
			setSharedWorkspacesPrefetchInformed(false);
			setFailedLinkNotifications([]);
			setPendingShareNotificationCount(0);
			setPendingReminderNotificationCount(0);
			setFiredReminders([]);
			return;
		}
		const callId = ++refreshNoteShareStateCallIdRef.current;
		const superseded = (): boolean => refreshNoteShareStateCallIdRef.current !== callId;
		const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
		// This closure's own target workspace. refreshNoteShareState is re-invoked
		// by an effect keyed on authWorkspaceId (so switching workspaces always
		// triggers a fresh call), but nothing cancels an older call already
		// in-flight from a previous workspace. Without checking this before each
		// workspace-scoped state write below, a slow IDB read or network fetch
		// closured to the OLD workspace can resolve after the switch and silently
		// overwrite the new workspace's correct placements with stale ones — seen
		// as notes from the previous workspace flashing in the grid before the
		// next refresh corrects it. sharedPlacements ("all placements") is NOT
		// actually workspace-independent despite the name: its network-refreshed
		// value below is built from listSharedNotePlacements(authWorkspaceId), i.e.
		// the closure's own captured workspace, so it needs the exact same guard as
		// activeWorkspaceSharedPlacements — a prior version of this comment claimed
		// otherwise and that was the reason the flash-then-correct bug survived an
		// earlier fix pass that only guarded activeWorkspaceSharedPlacements.
		const requestedWorkspaceId = authWorkspaceId;
		if (authUserId) {
			// Seed from IndexedDB first so Shared With Me behaves like the rest of the
			// offline-first workspace shell, then let the network refresh replace it.
			const [cachedAllPlacements, cachedActivePlacements] = await Promise.all([
				readCachedSharedNotePlacements(authUserId).catch(() => [] as SharedNotePlacement[]),
				authWorkspaceId
					? readCachedSharedNotePlacementsForWorkspace(authUserId, authWorkspaceId).catch(() => [] as SharedNotePlacement[])
					: Promise.resolve([] as SharedNotePlacement[]),
			]);
			if (!superseded() && authWorkspaceIdRef.current === requestedWorkspaceId) {
				setSharedPlacements(cachedAllPlacements);
				writeSharedPlacementsCache(authUserId, cachedAllPlacements);
				setActiveWorkspaceSharedPlacements(cachedActivePlacements);
				writeActiveWorkspaceSharedPlacementsCache(authUserId, requestedWorkspaceId, cachedActivePlacements);
				// Flips once per login, on the first real (even if cache-only, even if
				// empty) read — not gated on network success, since the whole point is to
				// tell "we checked" apart from "we haven't checked yet" even fully offline.
				setSharedPlacementsHydrated(true);
				// Same staleness guard as the state writes above, and for the same
				// reason: cachedAllPlacements is scoped to this closure's own
				// requestedWorkspaceId. Calling this unconditionally let a slow
				// call for a workspace the user already switched away from
				// silently evict the now-active workspace's already-cached shared-
				// note doc (DocumentManager.setExternalRoomAliases destroys any
				// room no longer present in the new alias set) — undoing
				// DocumentManager's own "keep docs alive across switches for an
				// instant revisit" optimization and forcing a real (if usually
				// modest) IndexedDB re-hydration the next time that workspace
				// became active again, felt as the shared note "appearing late".
				manager.setExternalRoomAliases(mergeExternalRoomAliases(cachedAllPlacements));
			}
		}
		const lastKnownSharedPlacements = sharedPlacementsRef.current;
		const lastKnownActiveWorkspacePlacements = activeWorkspaceSharedPlacementsRef.current;
		if (!offline) {
			try {
				await flushPendingCollaboratorActions(authUserId);
			} catch {
				// Keep collaborator queue failures isolated from the rest of the share refresh.
			}
			try {
				await flushPendingNoteShareActions(authUserId);
			} catch {
				// Keep the queue intact if a replay request fails.
			}
			try {
				// Without this, an offline label/collection edit on a shared note (queued
				// via queuePlacementMetadataAction) only got replayed when the PWA's
				// Background Sync event fired (flushPwaOfflineQueues) — unsupported on
				// iOS Safari and some desktop browsers. The plain `online` listener and
				// the WS-metadata reconnect path both call this function directly without
				// flushing that queue first, so on those platforms the server's stale
				// (pre-edit) placement data below would win the race and clobber the
				// optimistic local edit, making it look reverted. Flushing here covers
				// every caller of refreshNoteShareState, not just the background-sync path.
				await flushPendingPlacementMetadataActions(authUserId);
			} catch {
				// Keep the queue intact if a replay request fails.
			}
			try {
				// Attached-drawing access grants that were dropped while offline. Same reasoning
				// as the placement queue right above: flush here so every caller of
				// refreshNoteShareState benefits, not just the Background Sync path that iOS
				// Safari and some desktop browsers never fire.
				await flushPendingAttachedDrawingAccessActions(authUserId);
			} catch {
				// Keep the queue intact if a replay request fails.
			}
		}
		try {
			let activePlacementFetchFailed = false;
			const [invitationData, placementData, workspaceInviteData, failedLinkData, pendingReminderCount, firedRemindersData] = await Promise.all([
				listNoteShareInvitations().catch(() => ({ invitations: [], pendingCount: 0 })),
				listAllSharedNotePlacements().catch(() => {
					activePlacementFetchFailed = true;
					return { placements: [] as SharedNotePlacement[] };
				}),
				listWorkspacePendingInvites().catch(() => ({ invites: [] })),
				listFailedNoteLinks().catch(() => ({ failures: [], count: 0 })),
				fetchPendingReminderCount().catch(() => 0),
				fetchFiredReminders().catch(() => ({ reminders: [] })),
			]);

			// One request now returns every placement this user holds, in every workspace they
			// filed one into (scope=all — see server/noteShareRouter.js). This used to be a walk:
			// fetch the active workspace, then work out which OTHER workspaces to ask about from
			// the sidebar list (falling back to the IDB workspace cache when that hadn't loaded
			// yet), and ask each of them. That walk only ever considered SHARED_WITH_ME
			// workspaces, so a note accepted into Personal while working elsewhere was fetched by
			// nobody: present on the server, genuinely accessible, and absent from every list this
			// client held — which left the viewer unable to resolve its room, and opening it drew a
			// blank screen. Asking for "all of mine" removes the entire class of bug, because
			// there is no longer a list of workspaces that can be incomplete.
			const fetchedAllPlacements: SharedNotePlacement[] = placementData.placements;
			// "We've seen the whole picture" is now simply "the request worked" — it no longer
			// depends on the workspace list having loaded first, which is what
			// sharedWorkspacesPrefetchInformed originally existed to second-guess.
			if (!activePlacementFetchFailed && !superseded() && authWorkspaceIdRef.current === requestedWorkspaceId) {
				setSharedWorkspacesPrefetchInformed(true);
				writeSharedWorkspacesPrefetchInformedCache(authUserId, true);
			}
			// A `.catch()` above silently turns a failed/timed-out fetch into "zero
			// placements" — the same shape as a real "you have no shares" response.
			// navigator.onLine alone isn't reliable enough to distinguish these (it
			// can still read true during a captive portal, DNS failure, or a
			// connection that drops mid-request), so also fall back to last-known
			// state whenever the fetch itself reported failure.
			const anyPlacementFetchFailed = activePlacementFetchFailed;
			const resolvedAllPlacements = (offline || anyPlacementFetchFailed) && fetchedAllPlacements.length === 0 && lastKnownSharedPlacements.length > 0
				? lastKnownSharedPlacements
				: fetchedAllPlacements;
			// The active workspace's own subset is a filter of that same list now, rather than its
			// own request — one source of truth, so the two can't disagree with each other.
			const fetchedActiveWorkspacePlacements = requestedWorkspaceId
				? fetchedAllPlacements.filter((placement) => placement.targetWorkspaceId === requestedWorkspaceId)
				: [];
			const resolvedActiveWorkspacePlacements = (offline || activePlacementFetchFailed) && fetchedActiveWorkspacePlacements.length === 0 && lastKnownActiveWorkspacePlacements.length > 0
				? lastKnownActiveWorkspacePlacements
				: fetchedActiveWorkspacePlacements;

			// Filter out failures the user has already dismissed so they don't
			// re-appear on every metadata event refresh.
			const dismissedIds = dismissedFailedLinkIdsRef.current;
			const filteredFailures = dismissedIds.size > 0
				? failedLinkData.failures.filter((f) => !dismissedIds.has(f.id))
				: failedLinkData.failures;
			const dismissedCount = failedLinkData.failures.length - filteredFailures.length;
			setFailedLinkNotifications(filteredFailures);
			setPendingShareNotificationCount(invitationData.pendingCount + workspaceInviteData.invites.length + failedLinkData.count - dismissedCount);
			setPendingReminderNotificationCount(pendingReminderCount);
			setFiredReminders(firedRemindersData.reminders);
			// Store ALL placements (active workspace + every other SHARED_WITH_ME workspace)
			// so that lookups and alias registration work for bubbles from any workspace.
			// visibleSharedPlacements filters what the NoteGrid actually displays.
			// resolvedAllPlacements includes placementData.placements, which came from
			// listSharedNotePlacements(authWorkspaceId) above — i.e. it's built from this
			// closure's captured workspace, not necessarily the one active right now — so
			// it needs the same staleness guard as activeWorkspaceSharedPlacements, or a
			// slow request from a workspace the user already switched away from can
			// silently overwrite the new workspace's correct placements.
			//
			// !superseded() guards a DIFFERENT race than the workspace check above: two
			// overlapping calls can both target the SAME still-active workspace and
			// still resolve out of order (e.g. an earlier call is slow due to transient
			// backend latency and lands after a later, faster call already committed).
			// Without it, the later call's result — which can itself be incomplete if
			// ITS fetch hit that same latency — silently overwrites the correct data
			// from the earlier call. This was the actual cause of two consistently
			// unresolvable "shared-placement:" ids stuck as permanent skeleton cards:
			// the underlying fetch always had the right data (verified directly against
			// the API), but a superseded call's worse result kept winning the race.
			if (!superseded() && authWorkspaceIdRef.current === requestedWorkspaceId) {
				setSharedPlacementsRefreshFailed(anyPlacementFetchFailed);
				setSharedPlacements(resolvedAllPlacements);
				writeSharedPlacementsCache(authUserId, resolvedAllPlacements);
				setActiveWorkspaceSharedPlacements(resolvedActiveWorkspacePlacements);
				writeActiveWorkspaceSharedPlacementsCache(authUserId, requestedWorkspaceId, resolvedActiveWorkspacePlacements);
				if (requestedWorkspaceId) {
					sharedPlacementsSnapshotByWorkspaceRef.current.set(requestedWorkspaceId, resolvedAllPlacements);
					activeWorkspaceSharedPlacementsSnapshotByWorkspaceRef.current.set(requestedWorkspaceId, resolvedActiveWorkspacePlacements);
				}
				// Reconcile shared-note references directly into the active workspace's
				// real noteOrder, instead of only injecting them at render time — a
				// workspace now "contains references" (own notes + accepted shares), not
				// just owned notes, so an accepted share behaves identically to a real
				// note: first position on accept, freely draggable, persisted, synced
				// across this user's own devices via normal Yjs sync. This also
				// self-heals the one gap where nothing pushes a live event to a note-
				// share recipient (workspace deletion cascades access away with no
				// per-recipient notification) — the next reconciliation trigger (next
				// load, workspace switch, or any note-share-* metadata event) prunes it.
				void (async () => {
					if (!requestedWorkspaceId) return;
					try {
						const noteOrder = await manager.getNoteOrder();
						// Re-check right before writing — this is now a write, not just a
						// state read, so a workspace switch mid-flight landing in the
						// wrong workspace's noteOrder would be real corruption, not just
						// a stale render. Also re-check supersession: getNoteOrder()'s
						// await gives a newer call for this same workspace time to finish
						// and commit its own (possibly better) result first.
						if (superseded() || authWorkspaceIdRef.current !== requestedWorkspaceId) return;
						// First pass for this workspace? Then everything below is catch-up, and the
						// origin says so. Read BEFORE any write, because the observer that cares
						// about it fires inside those writes.
						const reconcileOrigin = placementReconciledWorkspacesRef.current.has(requestedWorkspaceId)
							? NOTE_ORDER_RECONCILE_ORIGIN
							: NOTE_ORDER_INITIAL_RECONCILE_ORIGIN;
						const currentRefs = noteOrder.toArray().filter((id) => id.startsWith('shared-placement:'));
						const currentRefSet = new Set(currentRefs);
						const expected = [...resolvedActiveWorkspacePlacements].sort(
							(a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
						);
						const expectedIdSet = new Set(expected.map((p) => p.aliasId));
						const missing = expected.filter((p) => !currentRefSet.has(p.aliasId)).map((p) => p.aliasId);
						// Tagged as a RECONCILE: this runs on every device the user has open, so writing
						// it here does not mean the user accepted the share here. See
						// NOTE_ORDER_RECONCILE_ORIGIN - without this, a note accepted on one device
						// appeared instantly on all of them instead of being announced on the others.
						if (missing.length > 0) await manager.addNoteReferences(missing, { origin: reconcileOrigin });
						// Never prune refs on a cycle where the placements fetch was
						// unreliable (offline, or the request itself failed/timed out —
						// see anyPlacementFetchFailed above). A prior version trusted an
						// empty "fetch failed" result as ground truth here and deleted
						// every shared note from noteOrder whenever the request merely
						// failed (even with navigator.onLine still reporting true), then
						// re-added them on the next successful reconciliation — the
						// "shared notes vanish offline, reappear online" bug. Skipping is
						// safe: this reconciliation is already eventual/self-healing via
						// repeated triggers (see comment above this IIFE).
						if (!offline && !activePlacementFetchFailed) {
							const stale = currentRefs.filter((id) => !expectedIdSet.has(id));
							if (stale.length > 0) {
								await manager.removeNoteReferences(stale, { origin: reconcileOrigin });
								// Color preferences are keyed by alias id, not the stable
								// underlying docId (unlike pins, which key off docId and are
								// safe to leave orphaned) — a re-share always mints a new
								// alias id, so a color set here can never be reclaimed later.
								for (const id of stale) setUserNoteColorToken(id, null);
							}
							// Pruning ran, so this workspace is reconciled: from here on a prune is
							// a real removal the user should hear about. Marked AFTER the writes,
							// since the observer reads the origin they carried.
							placementReconciledWorkspacesRef.current.add(requestedWorkspaceId);
						}
					} catch {
						// Best-effort — the next reconciliation trigger retries.
					}
				})();
				// Same staleness guard as the state writes above, and for the same
				// reason: resolvedAllPlacements is scoped to this closure's own
				// requestedWorkspaceId. Calling this unconditionally let a slow
				// call for a workspace the user already switched away from
				// silently evict the now-active workspace's already-cached shared-
				// note doc (DocumentManager.setExternalRoomAliases destroys any
				// room no longer present in the new alias set) — undoing
				// DocumentManager's own "keep docs alive across switches for an
				// instant revisit" optimization and forcing a real (if usually
				// modest) IndexedDB re-hydration the next time that workspace
				// became active again, felt as the shared note "appearing late".
				manager.setExternalRoomAliases(mergeExternalRoomAliases(resolvedAllPlacements));
			}
			if (authUserId && !superseded()) {
				const workspacePlacementWrites: Promise<void>[] = [];
				if (authWorkspaceId) {
					// Cache the resolved (fallback-aware) value, not the raw fetch
					// result — otherwise a failed fetch persists an incorrectly empty
					// list to IndexedDB, corrupting the offline-first seed read at the
					// top of this function on the next cold start. The supersede check
					// keeps a superseded call from persisting its (possibly worse)
					// result over a newer call's already-cached correct data.
					workspacePlacementWrites.push(cacheSharedNotePlacements(authUserId, authWorkspaceId, resolvedActiveWorkspacePlacements));
				}
				// Same reasoning as the active workspace above — only persist when the fetch
				// actually worked, so a failed request can't overwrite a good cache with nothing.
				if (!activePlacementFetchFailed) {
					const placementsByWorkspace = new Map<string, SharedNotePlacement[]>();
					for (const placement of resolvedAllPlacements) {
						const workspaceId = String(placement.targetWorkspaceId || '').trim();
						if (!workspaceId || workspaceId === requestedWorkspaceId) continue;
						const bucket = placementsByWorkspace.get(workspaceId);
						if (bucket) bucket.push(placement);
						else placementsByWorkspace.set(workspaceId, [placement]);
					}
					for (const [workspaceId, placements] of placementsByWorkspace) {
						workspacePlacementWrites.push(cacheSharedNotePlacements(authUserId, workspaceId, placements));
					}
				}
				await Promise.all(workspacePlacementWrites).catch(() => undefined);
			}
		} catch {
			// A stale call's failure must not wipe out state a newer, already-
			// resolved call for the current workspace has since populated.
			if (!superseded() && authWorkspaceIdRef.current === requestedWorkspaceId) {
				// Deliberately keeps the last known placements, their room aliases and the
				// notification counts rather than clearing them. This block used to blank all
				// of it whenever navigator.onLine still read true — which is exactly the
				// poor-signal case — and since an open shared note with no placement reads as
				// "revoked", the user got a full-screen "you no longer have access to this
				// note" for a note they still have, because one request threw. Same mistake
				// class CLAUDE.md records for shared notes vanishing from the grid offline.
				// Every fetch inside the try already degrades to an empty result on its own,
				// so landing here means something unexpected threw and we know nothing at
				// all; the honest answer is to keep what we had and retry on the next trigger.
				setSharedPlacementsRefreshFailed(true);
			}
		}
	}, [authStatus, authUserId, authWorkspaceId, manager]);

	// Thin wrapper purely so the in-flight count is exact — try/finally rather than
	// bookkeeping at each exit, because a throw anywhere above must not leave the count
	// stuck above zero (that would suppress the access-lost overlay for the rest of the
	// session).
	const refreshNoteShareState = React.useCallback(async (): Promise<void> => {
		sharedPlacementsRefreshInFlightRef.current += 1;
		try {
			await refreshNoteShareStateImpl();
		} finally {
			sharedPlacementsRefreshInFlightRef.current = Math.max(0, sharedPlacementsRefreshInFlightRef.current - 1);
		}
	}, [refreshNoteShareStateImpl]);

	const flushPwaOfflineQueues = React.useCallback(async (): Promise<void> => {
		if (authStatus !== 'authed' || !authUserId || authOfflineMode) return;
		await flushPendingNoteMoves(authUserId).catch(() => undefined);
		await syncPendingWorkspaceMutationsRef.current().catch(() => undefined);
		await flushSyncOutbox(authUserId).catch(() => undefined);
		await scheduleSyncOutboxFlush(authUserId).catch(() => undefined);
		await flushPendingShareLinkRequests(authUserId).catch(() => undefined);
		await scheduleQueuedNoteImageFlush(authUserId).catch(() => undefined);
		await scheduleQueuedNoteDocumentFlush(authUserId).catch(() => undefined);
		await flushQueuedNoteLinkSync(authUserId).catch(() => undefined);
		await flushPendingCollaboratorActions(authUserId).catch(() => undefined);
		await flushPendingNoteShareActions(authUserId).catch(() => undefined);
		await flushPendingPlacementMetadataActions(authUserId).catch(() => undefined);
		await flushPendingAttachedDrawingAccessActions(authUserId).catch(() => undefined);
		await loadSidebarWorkspacesRef.current().catch(() => undefined);
		await refreshActiveWorkspaceRef.current().catch(() => undefined);
		await refreshNoteShareState().catch(() => undefined);
	}, [authOfflineMode, authStatus, authUserId, refreshNoteShareState]);

	React.useEffect(() => {
		if (typeof window === 'undefined') return;
		const onPwaSyncRequest = (): void => {
			void flushPwaOfflineQueues();
		};
		window.addEventListener(PWA_SYNC_REQUEST_EVENT, onPwaSyncRequest as EventListener);
		return () => {
			window.removeEventListener(PWA_SYNC_REQUEST_EVENT, onPwaSyncRequest as EventListener);
		};
	}, [flushPwaOfflineQueues]);

	React.useEffect(() => {
		if (externalRoute?.kind !== 'share') {
			setShareRouteState({
				status: 'idle',
				message: null,
				label: null,
				entityType: null,
				openWorkspaceId: null,
				openNoteId: null,
			});
			return;
		}
		if (authStatus !== 'authed') return;
		if (authOfflineMode || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
			setShareRouteState({
				status: 'error',
				message: 'Share links must be opened while online.',
				label: null,
				entityType: null,
				openWorkspaceId: null,
				openNoteId: null,
			});
			return;
		}

		let cancelled = false;
		setShareRouteState({
			status: 'loading',
			message: null,
			label: null,
			entityType: null,
			openWorkspaceId: null,
			openNoteId: null,
		});

		void (async () => {
			try {
				// Read the link first and accept second. A note share now stops here and asks where
				// it should go, the same question an invitation asks. A workspace share has nowhere
				// to choose between — accepting one makes you a member — so it still goes straight
				// through.
				const metadata = await getShareTokenMetadata(externalRoute.token);
				if (cancelled) return;
				if (metadata.entityType === 'note') {
					setShareRouteState({
						status: 'choose',
						message: null,
						label: metadata.label || 'Note',
						entityType: 'note',
						openWorkspaceId: null,
						openNoteId: null,
					});
					return;
				}
				const accepted = await acceptShareToken(externalRoute.token);
				if (cancelled) return;
				const entityType = accepted.entityType;
				const label = metadata.label || accepted.title || accepted.workspaceName || (entityType === 'workspace' ? 'Workspace' : 'Note');
				setShareRouteState({
					status: 'ready',
					message: accepted.status === 'already-has-access'
						? `You already have access to ${label}.`
						: `${entityType === 'workspace' ? 'Workspace' : 'Note'} access granted for ${label}.`,
					label,
					entityType,
					openWorkspaceId: entityType === 'workspace' ? accepted.workspaceId ?? null : accepted.targetWorkspaceId ?? null,
					openNoteId: entityType === 'note' ? accepted.placementAliasId || accepted.sourceNoteId || null : null,
				});
				void loadSidebarWorkspacesRef.current();
				void refreshNoteShareStateRef.current();
				setCollaborationRefreshToken((value) => value + 1);
			} catch (err) {
				if (cancelled) return;
				setShareRouteState({
					...explainShareLinkFailure(err),
					status: 'error',
					label: null,
					openWorkspaceId: null,
					openNoteId: null,
				});
			}
		})();

		return () => {
			cancelled = true;
		};
	}, [authOfflineMode, authStatus, externalRoute, shareAttemptKey]);

	const refreshNoteShareStateRef = React.useRef(refreshNoteShareState);
	// ── DEBUG: rate-tracking refs for collaboration token bumps ──
	const collabBumpDebugRef = React.useRef<{ count: number; windowStart: number }>({ count: 0, windowStart: Date.now() });
	// ── DEBUG: rate-tracking ref for WS metadata messages ──
	const wsMetaMsgDebugRef = React.useRef<{ count: number; windowStart: number; lastTypes: string[] }>({ count: 0, windowStart: Date.now(), lastTypes: [] });
	const bumpCollaborationRefreshToken = React.useCallback(() => {
		if (process.env.NODE_ENV !== 'production') {
			const now = Date.now();
			const debug = collabBumpDebugRef.current;
			if (now - debug.windowStart > 2000) {
				if (debug.count > 3) {
					console.warn(`[collab-debug] bumpCollaborationRefreshToken called ${debug.count}x in last 2 s — possible rapid loop`);
				}
				debug.count = 0;
				debug.windowStart = now;
			}
			debug.count++;
		}
		setCollaborationRefreshToken((value) => value + 1);
	}, []);
	const bumpInboxRefreshToken = React.useCallback(() => {
		setInboxRefreshToken((value) => value + 1);
	}, []);

	// Fetch the authoritative unread inbox count from the server. Re-runs
	// whenever bumpInboxRefreshToken is called — triggered by:
	//   • InboxView archiveAll (user clears inbox)
	//   • workspace metadata 'inbox_updated' push (e.g. a collaborator accepted a share)
	// Using the server count rather than InboxView's local unreadIds.size avoids
	// an off-by-one when there are more unread items than the loaded page covers.
	React.useEffect(() => {
		if (!authUserId) { setInboxUnreadCount(0); return; }
		let cancelled = false;
		fetch('/api/inbox/count').then((r) => r.ok ? r.json() : null).then((data) => {
			if (cancelled || data?.unread == null) return;
			setInboxUnreadCount(data.unread);
			// Clear any pending self-mentions whose nodeId the server has now confirmed,
			// so the badge doesn't double-count (server count + optimistic pending).
			if (Array.isArray(data.nodeIds) && data.nodeIds.length > 0) {
				clearMatchedPendingSelfMentions(data.nodeIds);
				setPendingSelfMentions(getPendingSelfMentions());
			}
		}).catch(() => {});
		return () => { cancelled = true; };
	}, [authUserId, inboxRefreshToken]);

	const documentViewerOpenRef = React.useRef(false);
	const pendingViewerRefreshRef = React.useRef(false);

	React.useEffect(() => {
		refreshNoteShareStateRef.current = refreshNoteShareState;
	}, [refreshNoteShareState]);

	// Refresh the notification badge whenever a push message arrives in the
	// background (the service worker posts FREEMANNOTES_PUSH_RECEIVED).
	React.useEffect(() => {
		return onPushReceived((data) => {
			// For reminder pushes, re-fetch the server-side unacknowledged count
			// so the bell badges even when the app is already open.
			if ((data as { type?: string }).type === 'reminder') {
				void fetchPendingReminderCount()
					.then((count) => setPendingReminderNotificationCount(count))
					.catch(() => undefined);
			}
			void refreshNoteShareStateRef.current();
		});
	}, []);

	React.useEffect(() => {
		if (typeof window === 'undefined') return;
		const onViewerState = (event: Event): void => {
			const detail = (event as CustomEvent<{ open?: boolean; documentId?: string }>).detail;
			const open = Boolean(detail?.open);
			documentViewerOpenRef.current = open;
			setIsDocumentViewerOpen(open);
			openDocumentIdRef.current = open ? (detail?.documentId || null) : null;
			// Rewrite the restore entry straight away: a process kill gives no warning, so
			// "save it when something else changes" is too late.
			setSessionRestoreNote(selectedNoteIdRef.current, authWorkspaceIdRef.current, openDocumentIdRef.current);
			if (open || !pendingViewerRefreshRef.current) return;
			pendingViewerRefreshRef.current = false;
			void loadSidebarWorkspacesRef.current();
			void refreshActiveWorkspaceRef.current();
			void refreshNoteShareStateRef.current();
			bumpCollaborationRefreshToken();
		};
		window.addEventListener(DOCUMENT_VIEWER_STATE_EVENT, onViewerState as EventListener);
		return () => window.removeEventListener(DOCUMENT_VIEWER_STATE_EVENT, onViewerState as EventListener);
	}, [bumpCollaborationRefreshToken]);

	React.useEffect(() => {
		void refreshNoteShareState();
	}, [refreshNoteShareState]);

	React.useEffect(() => {
		if (authStatus !== 'authed') {
			manager.setExternalRoomAliases({});
			return;
		}
		// sharedPlacements holds ALL placements so this covers every SHARED_WITH_ME workspace.
		manager.setExternalRoomAliases(mergeExternalRoomAliases(sharedPlacements));
	}, [authStatus, manager, sharedPlacements]);

	React.useEffect(() => {
		if (authStatus !== 'authed' || authOfflineMode || !authUserId) {
			return;
		}
		if (typeof window === 'undefined') {
			return;
		}

		let disposed = false;
		let socket: WebSocket | null = null;
		let reconnectTimer: number | null = null;
		let refreshMetadataTimer: number | null = null;
		let collaborationRefreshTimer: number | null = null;
		const pendingNoteMediaTimers = new Map<string, number>();
		const pendingNoteDocumentTimers = new Map<string, number>();
		const pendingNoteLinkTimers = new Map<string, number>();

		const clearReconnectTimer = () => {
			if (reconnectTimer !== null) {
				window.clearTimeout(reconnectTimer);
				reconnectTimer = null;
			}
		};

		const clearPendingNoteMediaTimers = () => {
			for (const timer of pendingNoteMediaTimers.values()) {
				window.clearTimeout(timer);
			}
			pendingNoteMediaTimers.clear();
		};
		const clearPendingNoteLinkTimers = () => {
			for (const timer of pendingNoteLinkTimers.values()) {
				window.clearTimeout(timer);
			}
			pendingNoteLinkTimers.clear();
		};
		const clearPendingNoteDocumentTimers = () => {
			for (const timer of pendingNoteDocumentTimers.values()) {
				window.clearTimeout(timer);
			}
			pendingNoteDocumentTimers.clear();
		};

		const refreshWorkspaceMetadata = (isReconnect: boolean) => {
			if (documentViewerOpenRef.current) {
				pendingViewerRefreshRef.current = true;
				return;
			}
			// Debounce: coalesce bursts of WS open + metadata-ready + metadata-changed events
			// (common during initial session setup) into a single fan-out refresh.
			if (refreshMetadataTimer !== null) {
				window.clearTimeout(refreshMetadataTimer);
			}
			refreshMetadataTimer = window.setTimeout(() => {
				refreshMetadataTimer = null;
				void loadSidebarWorkspacesRef.current();
				void refreshActiveWorkspaceRef.current();
				void refreshNoteShareStateRef.current();
				// Only bump the per-note collaborator resync for an actual WS (re)connect
				// (isReconnect=true, set below), not for every routine metadata event that
				// funnels through here — those already get their own targeted bumps
				// (see the isNoteShareMetadataEvent / isUserProfileMetadataEvent branches
				// above). Why a reconnect specifically needs this: Redis pub/sub isn't a
				// durable queue, so a note-share-revoked/added message published while this
				// device was disconnected is just gone, no second chance. Without this, the
				// only thing that would ever notice is a full app restart — merely coming
				// back from the background wouldn't cut it, and "close and reopen the app to
				// fix your stale chip" isn't a fix anyone should have to discover on their
				// own. Reconnects are naturally rate-limited (2 s backoff plus this
				// function's own 300 ms debounce), so this isn't reopening the "hundreds of
				// DB queries per routine event" can of worms the original guard here was
				// written to keep shut.
				if (isReconnect) bumpCollaborationRefreshToken();
			}, 300);
		};

		const scheduleReconnect = () => {
			if (disposed || reconnectTimer !== null) return;
			if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
			reconnectTimer = window.setTimeout(() => {
				reconnectTimer = null;
				connect();
			}, 2000);
		};

		// A message sent while the connection was down is gone for good, and they're the only way a
		// photo, a file or a link somebody else added to the open note reaches this screen (the words
		// have their own connection). So ask again for the note you're looking at.
		const catchUpOpenNote = () => {
			const openNoteDocId = openNoteDocIdRef.current;
			if (!openNoteDocId) return;
			void catchUpRemoteNoteImages(openNoteDocId);
			emitNoteDocumentsChanged(openNoteDocId);
			emitNoteLinksChanged(openNoteDocId, 'remote');
		};

		// The socket can be dead without knowing it (socketLiveness.ts). Let go of it and open another;
		// its own close event, whenever that comes, finds the new one in its place and does nothing.
		const liveness = createSocketLiveness({
			onDead: () => {
				const dead = socket;
				socket = null;
				try {
					dead?.close();
				} catch {
					// It was dead anyway.
				}
				clearReconnectTimer();
				connect();
			},
		});

		// A sign-in the server no longer accepts gets no socket at all (server/socketUpgrade.js), which
		// looks here exactly like a server that's down. So a connection that never opened makes the app
		// ask who is signed in; only the server saying "nobody" shows the sign-in screen (signInWatch.ts).
		const signInWatch = createSignInWatch({
			ask: () => askWhoIsSignedIn(deviceId),
			onSignedOut: () => {
				void probeSessionRef.current?.({ allowOfflineRestore: true });
			},
		});

		const connect = () => {
			if (disposed || socket) return;
			if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
			// Dedicated metadata websocket: lightweight event channel that tells the app when
			// workspace lists/active workspace state may have changed on another tab/device.
			const url = new URL('/ws/metadata', window.location.href);
			url.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
			const nextSocket = new WebSocket(url.toString());
			socket = nextSocket;
			let opened = false;

			nextSocket.addEventListener('open', () => {
				opened = true;
				signInWatch.opened();
				clearReconnectTimer();
				refreshWorkspaceMetadata(true);
				catchUpOpenNote();
			});

			nextSocket.addEventListener('message', (event) => {
				if (socket === nextSocket) liveness.heard();
				try {
					const payload = JSON.parse(String(event.data || '')) as {
						type?: string;
						reason?: string;
						workspaceId?: string | null;
						docId?: string | null;
						changedUserId?: string | null;
						changedUserIds?: unknown;
						profileImageUrl?: string | null;
					};
					// ── DEBUG: rate-track incoming metadata WS messages ──
					if (process.env.NODE_ENV !== 'production') {
						const now = Date.now();
						const wd = wsMetaMsgDebugRef.current;
						if (now - wd.windowStart > 2000) {
							if (wd.count > 10) {
								console.warn(`[ws-meta-debug] ${wd.count} metadata messages in 2 s — possible rapid event loop. Types: ${wd.lastTypes.slice(-8).join(', ')}`);
							}
							wd.count = 0;
							wd.windowStart = now;
							wd.lastTypes = [];
						}
						wd.count++;
						const label = `${payload.type ?? '?'}/${payload.reason ?? '?'}`;
						if (wd.lastTypes.length < 20) wd.lastTypes.push(label);
					}
					const isNoteShareMetadataEvent = payload.type === 'workspace-metadata-changed'
						&& typeof payload.reason === 'string'
						&& payload.reason.startsWith('note-share-');
					const isNoteMediaMetadataEvent = payload.type === 'workspace-metadata-changed'
						&& typeof payload.reason === 'string'
						&& payload.reason.startsWith('note-media-');
					const isNoteDocumentsMetadataEvent = payload.type === 'workspace-metadata-changed'
						&& typeof payload.reason === 'string'
						&& payload.reason.startsWith('note-documents-');
					const isNoteLinksMetadataEvent = payload.type === 'workspace-metadata-changed'
						&& typeof payload.reason === 'string'
						&& payload.reason.startsWith('note-links-');
					const isUserProfileMetadataEvent = payload.type === 'workspace-metadata-changed'
						&& payload.reason === 'user-profile-updated';
					// Who changed what. A note-level event marks that note as edited; a registry
					// event only supplies attribution, because the diff above is what decides
					// whether anything was actually added or removed.
					if (
						payload.type === 'workspace-metadata-changed'
						&& payload.reason === 'note-share-revoked'
						&& typeof payload.docId === 'string'
						&& payload.docId
					) {
						handleNoteShareRevokedRef.current(
							payload.docId,
							typeof payload.changedUserId === 'string' && payload.changedUserId
								? payload.changedUserId
								: null
						);
					}
					if (payload.type === 'workspace-metadata-changed' && payload.reason === 'note-order-changed') {
						const attributedAt = Date.now();
						noteOrderAttributionRef.current = {
							byUserId: typeof payload.changedUserId === 'string' ? payload.changedUserId : null,
							at: attributedAt,
						};
						// This event is also the ONLY chance to put your own cross-device change
						// back where it belongs - on the grid.
						//
						// A note created on another device reaches this tab as a remote Yjs update
						// with no attribution, and an unattributed change is deliberately held (see
						// resolveNoteListChangeAuthor for why guessing is worse). The attribution
						// turns up here about ten seconds later, by which point the entry already
						// exists, so the only remaining move is to retract it.
						//
						// The window is NOTE_CHANGE_ATTRIBUTION_WINDOW_MS rather than a number of
						// its own, because it is the same correlation question asked backwards and
						// rests on the same arithmetic: the server debounces a registry
						// announcement by NOTE_CHANGE_DEBOUNCE_MS (10s), so anything shorter than
						// that can never fire at all, and the remainder covers Yjs propagation and
						// fan-out. It is deliberately NOT widened to NOTE_CHANGE_MAX_WAIT_MS (60s,
						// when continuous churn announces regardless) - the earliest entries of
						// such a burst simply stay held, which is just today's behaviour, whereas
						// four times the window is four times the exposure to the one case
						// retractOwnNoteListChanges cannot detect.
						const registryActors: string[] = Array.isArray(payload.changedUserIds)
							? payload.changedUserIds.filter((value): value is string => typeof value === 'string' && value.length > 0)
							: [];
						// Fallback for a server old enough to send only the singular field.
						if (registryActors.length === 0 && typeof payload.changedUserId === 'string' && payload.changedUserId) {
							registryActors.push(payload.changedUserId);
						}
						const retractingForUserId = authUserId ?? null;
						if (registryActors.length > 0 && retractingForUserId) {
							setPendingNoteChanges((state) => {
								const next = retractOwnNoteListChanges(state, {
									changedUserIds: registryActors,
									authUserId: retractingForUserId,
									now: attributedAt,
									windowMs: NOTE_CHANGE_ATTRIBUTION_WINDOW_MS,
								});
								// Log the OUTCOME, not just the attempt. The previous version
								// recorded that a retraction was tried and said nothing about what
								// it did, which left exactly one question unanswerable from the
								// trace: did this quietly delete the tombstone the user was looking
								// at? Report what actually went.
								recordPendingChangeTrace('retract', {
									actors: registryActors.map((id) => id.slice(0, 8)),
									onlyMe: registryActors.every((id) => id === retractingForUserId),
									before: state.size,
									after: next.size,
									dropped: state.size - next.size,
								});
								return next;
							});
						}
					}
					if (payload.type === 'workspace-metadata-changed' && payload.reason === 'note-changed') {
						const changedDocId = typeof payload.docId === 'string' ? payload.docId : '';
						// One event can cover several people: the server coalesces a note's edits
						// over a 10s window, so A and B editing near each other arrive together.
						// `changedUserIds` is all of them, most recent first; the singular field is
						// the fallback for an older server that only sends one.
						const changedByList: (string | null)[] = Array.isArray(payload.changedUserIds)
							? payload.changedUserIds.filter((value): value is string => typeof value === 'string' && value.length > 0)
							: [];
						if (changedByList.length === 0) {
							changedByList.push(typeof payload.changedUserId === 'string' ? payload.changedUserId : null);
						}
						if (changedDocId && pendingChangesArmedRef.current) {
							// The grid keys a note shared WITH you by its placement alias, not by the
							// room it lives in - that room belongs to the owner's workspace. So the
							// docId has to be translated before it means anything here.
							const aliasForRoom = sharedPlacementsRef.current.find(
								(placement) => String(placement.roomId || '') === changedDocId
							);
							const separatorIndex = changedDocId.indexOf(':');
							const gridNoteId = aliasForRoom
								? aliasForRoom.aliasId
								: (separatorIndex > 0 ? changedDocId.slice(separatorIndex + 1) : '');
							if (gridNoteId) {
								const at = Date.now();
								setPendingNoteChanges((state) => {
									// Folded oldest-last so the contributor list ends up in the
									// order the server sent, which is the order chips are drawn.
									let next = state;
									for (const byUserId of changedByList) {
										// A card already being held as REMOVED is a tombstone
										// waiting for a name, not a note that got edited. The
										// announcement that follows a trashing IS the trashing -
										// the metadata observer saw the key flip ten seconds
										// earlier but had nobody to credit it to - so this fills
										// that in rather than re-stamping the card as edited.
										const existing = next.get(gridNoteId);
										if (existing && existing.kind === 'removed') {
											next = attributeNoteRemoval(next, {
												noteId: gridNoteId,
												byUserId,
												at,
												authUserId: authUserId ?? null,
											});
											continue;
										}
										next = applyNoteEdited(next, {
											noteId: gridNoteId,
											byUserId,
											at,
											authUserId: authUserId ?? null,
										});
									}
									return next;
								});
							}
						}
					}
					if (
						payload.type === 'workspace-metadata-changed' &&
						payload.reason === 'workspace-deleted' &&
						typeof payload.workspaceId === 'string'
					) {
						handleRemoteWorkspaceDeletedEventRef.current(payload.workspaceId);
					}
					if (
						payload.type === 'workspace-metadata-ready' ||
						payload.type === 'workspace-metadata-changed'
					) {
						if (
							payload.type === 'workspace-metadata-changed' &&
							typeof window.dispatchEvent === 'function'
						) {
							window.dispatchEvent(
								new CustomEvent(getWorkspaceMetadataChangedEventName(), {
									detail: payload,
								})
							);
						}
						if (
							payload.type === 'workspace-metadata-changed' &&
							typeof payload.workspaceId === 'string' &&
							typeof window.dispatchEvent === 'function'
						) {
							window.dispatchEvent(
								new CustomEvent(getWorkspaceInviteStateEventName(), {
									detail: { workspaceId: payload.workspaceId, source: 'remote', reason: payload.reason },
								})
							);
						}
						if (isNoteMediaMetadataEvent && typeof payload.docId === 'string') {
							// Mark the card first: the refresh below is debounced, and whether a
							// collaborator's change is announced should not depend on it.
							recordRemoteNoteMediaEditRef.current(
								payload.docId,
								typeof payload.changedUserId === 'string' ? payload.changedUserId : null
							);
							const existingTimer = pendingNoteMediaTimers.get(payload.docId);
							if (existingTimer) {
								window.clearTimeout(existingTimer);
							}
							// Offline replay can emit one websocket event per image. Batch them per
							// note so other clients refresh the chip once instead of repainting the
							// workspace UI repeatedly during large delete bursts.
							const timer = window.setTimeout(() => {
								pendingNoteMediaTimers.delete(payload.docId as string);
								void catchUpRemoteNoteImages(payload.docId as string);
							}, 150);
							pendingNoteMediaTimers.set(payload.docId, timer);
							return;
						}
						if (isNoteDocumentsMetadataEvent && typeof payload.docId === 'string') {
							// Mark the card first: the refresh below is debounced, and whether a
							// collaborator's change is announced should not depend on it.
							recordRemoteNoteMediaEditRef.current(
								payload.docId,
								typeof payload.changedUserId === 'string' ? payload.changedUserId : null
							);
							const existingTimer = pendingNoteDocumentTimers.get(payload.docId);
							if (existingTimer) {
								window.clearTimeout(existingTimer);
							}
							// A scan just finished being OCR'd, so that note's extracted text has
							// changed. Pull the per-note list, which is the only endpoint that
							// carries ocrText — the manifest strips it (it can be 100k chars a
							// file) and preserves whatever was cached, which for a scan is the
							// empty string it was uploaded with. Without this, offline search
							// would never find a scan until someone happened to open its
							// documents panel, while online search found it immediately.
							const ocrFinished = payload.reason === 'note-documents-ocr';
							// Renamed by someone: same need. A document open in the viewer from the
							// sidebar's Documents view or from search has no panel behind it to fetch
							// the list, and the viewer takes its title from that list.
							const renamed = payload.reason === 'note-documents-renamed';
							const timer = window.setTimeout(() => {
								pendingNoteDocumentTimers.delete(payload.docId as string);
								if (ocrFinished || renamed) {
									void refreshRemoteNoteDocuments(payload.docId as string, { userId: authUserId || undefined })
										.then(() => emitNoteDocumentsChanged(payload.docId as string))
										.catch(() => undefined);
								}
								emitNoteDocumentsChanged(payload.docId as string);
								// A note that isn't open anywhere on this device still needs its new file.
								requestNoteDocumentBackgroundSync();
							}, 150);
							pendingNoteDocumentTimers.set(payload.docId, timer);
							return;
						}
						if (isNoteLinksMetadataEvent && typeof payload.docId === 'string') {
							// Mark the card first: the refresh below is debounced, and whether a
							// collaborator's change is announced should not depend on it.
							recordRemoteNoteMediaEditRef.current(
								payload.docId,
								typeof payload.changedUserId === 'string' ? payload.changedUserId : null
							);
							const existingTimer = pendingNoteLinkTimers.get(payload.docId);
							if (existingTimer) {
								window.clearTimeout(existingTimer);
							}
							const timer = window.setTimeout(() => {
								pendingNoteLinkTimers.delete(payload.docId as string);
								emitNoteLinksChanged(payload.docId as string, 'remote');
							}, 150);
							pendingNoteLinkTimers.set(payload.docId, timer);
							return;
						}
						if (
							payload.type === 'workspace-metadata-changed' &&
							typeof payload.docId === 'string' &&
							authUserId &&
							!isNoteMediaMetadataEvent &&
							!isNoteDocumentsMetadataEvent &&
							!isNoteLinksMetadataEvent &&
							!isNoteShareMetadataEvent
						) {
							// Non-share per-doc event: update this note's collaborator cache directly.
							void syncNoteShareCollaborators(authUserId, payload.docId, { suppressError: true });
						}
						if (isNoteShareMetadataEvent) {
							// Somebody's access to a note changed: its @mentions redraw now
							// ("Elena · no access" becomes "Elena" the moment she accepts).
							if (payload.reason === 'note-share-access-changed' && typeof payload.docId === 'string') {
								refreshMentionStatuses(payload.docId);
							}
							// Debounce BOTH the share-state refresh and the full-grid token
							// bump together so that a burst of N note-share events (e.g.
							// bulk invitation sends or workspace-acceptance echoes) produces
							// ONE pair of calls instead of N×refreshNoteShareState + 1 bump.
							if (collaborationRefreshTimer !== null) window.clearTimeout(collaborationRefreshTimer);
							collaborationRefreshTimer = window.setTimeout(() => {
								collaborationRefreshTimer = null;
								void refreshNoteShareStateRef.current();
								bumpCollaborationRefreshToken();
							}, 300);
							return;
						}
						if (payload.reason === 'reminder-fired') {
							// Reminder became due — update the bell badge and notification
							// panel immediately without going through the debounced metadata
							// refresh path (which would delay badge update by ~300 ms and
							// could drop the event if another refresh is in flight).
							void refreshNoteShareStateRef.current();
							bumpInboxRefreshToken();
							// The scheduler flipping this reminder's `fired` column is exactly
							// what the note editor chip's independent fired-lookup needs to hear
							// about too — otherwise a note left open shows no chip until whatever
							// else happens to trigger a refetch, even though it just became due.
							if (authUserId && !authOfflineMode) {
								void fetchNoteReminderStates()
									.then((data) => {
										writeCachedReminderStates(authUserId, data.reminders);
										setNoteReminderByDocId((current) => applyServerReminderStates(current, data.reminders));
										setNoteReminderFiredByDocId(buildReminderFiredLookup(data.reminders));
									})
									.catch(() => undefined);
							}
							return;
						}
						if (payload.type === 'workspace-metadata-changed' && payload.reason === 'e2ee-pairing') {
							window.dispatchEvent(new Event(PAIRING_NEWS_EVENT));
							return;
						}
						if (payload.type === 'workspace-metadata-changed' && payload.reason === 'e2ee-people') {
							window.dispatchEvent(new Event(PEOPLE_NEWS_EVENT));
							return;
						}
						if (payload.type === 'workspace-metadata-changed' && payload.reason === 'inbox_updated') {
							bumpInboxRefreshToken();
							return;
						}
						if (payload.type === 'workspace-metadata-changed' && payload.reason === 'reminder-state-changed') {
							if (!authUserId || authOfflineMode) return;
							void fetchNoteReminderStates()
								.then((data) => {
									writeCachedReminderStates(authUserId, data.reminders);
									setNoteReminderByDocId((current) => applyServerReminderStates(current, data.reminders));
									setNoteReminderFiredByDocId(buildReminderFiredLookup(data.reminders));
								})
								.catch(() => undefined);
							// This event fires on every reminder mutation (create, mark-complete,
							// reschedule) from ANY device/tab, but until now only ever refreshed
							// the lookup above — never the bell badge/notification panel's
							// separate fired/pending queries, nor the Inbox reminders tab. Mirror
							// what 'reminder-fired' does above for exactly this reason.
							void refreshNoteShareStateRef.current();
							bumpInboxRefreshToken();
							return;
						}
						if (isUserProfileMetadataEvent) {
							void refreshAuthenticatedProfileRef.current();
							void loadSidebarWorkspacesRef.current();
							void refreshActiveWorkspaceRef.current();
							void refreshNoteShareStateRef.current();
							// Apply the avatar update immediately from the event payload —
							// refreshUserAvatarsCache only covers workspace members, not
							// cross-workspace collaborators who share notes.
							if (typeof payload.changedUserId === 'string' && payload.changedUserId) {
								setLiveUserAvatar(
									payload.changedUserId,
									typeof payload.profileImageUrl === 'string' ? payload.profileImageUrl : null,
								);
							}
							void refreshUserAvatarsCache();
							bumpCollaborationRefreshToken();
							return;
						}
						if (payload.type === 'workspace-metadata-changed' && payload.reason === 'user-preferences-changed') {
							// Another session changed a user-scoped preference (e.g. bubble colors or note colors).
							void fetchUserPreferences(deviceId).then((pref) => {
								if (pref) {
									replaceCollapsedRichHeadingPrefs(pref.collapsedRichHeadingIds || {});
									replaceUserNoteColorPrefs(pref.noteColorsByNoteId || {});
									replaceUserNoteBannerPrefs(pref.noteBannersByNoteId || {});
									replaceUserNotePinPrefs(pref.notePinsByDocId || {});
									setBubbleWorkspaceColorOverrides(pref.bubbleWorkspaceColors || {});
								}
							});
							return;
						}
						refreshWorkspaceMetadata(false);
					}
				} catch {
					// Ignore malformed websocket payloads.
				}
			});

			nextSocket.addEventListener('close', (event) => {
				if (socket === nextSocket) {
					socket = null;
				}
				// 4401: this cookie was signed out (server.js SESSION_ENDED_CODE). Ask whether we're still
				// signed in, which shows the sign-in screen with the reason if not. If this device is the
				// one signing the others out, wait for its new cookie first.
				if (event.code === 4401) {
					void Promise.resolve(signingOutOtherDevicesRef.current)
						.catch(() => undefined)
						.then(() => probeSessionRef.current?.({ allowOfflineRestore: false }))
						.finally(() => { if (!disposed) scheduleReconnect(); });
					return;
				}
				if (!opened && !disposed) signInWatch.failedBeforeOpen();
				scheduleReconnect();
			});

			nextSocket.addEventListener('error', () => {
				// Browsers will emit a follow-up close event for failed websocket handshakes.
				// Avoid calling close() while the socket is still CONNECTING because that
				// produces a noisy "closed before the connection is established" console warning.
				if (nextSocket.readyState !== WebSocket.OPEN) {
					return;
				}
				try {
					nextSocket.close();
				} catch {
					// Ignore close failures on errored socket.
				}
			});
		};

		/** Connected? If it looks it, make sure: back online or back on screen is exactly when it may not be. */
		const checkConnection = () => {
			const current = socket;
			if (!current) {
				clearReconnectTimer();
				connect();
			} else if (current.readyState === WebSocket.OPEN) {
				liveness.ask(() => current.send(JSON.stringify({ type: 'ping' })));
			}
		};
		const handleVisible = () => {
			if (document.visibilityState !== 'visible') return;
			// Straight away, whatever the check finds: anything missed was missed while you were away.
			catchUpOpenNote();
			checkConnection();
		};

		connect();
		window.addEventListener('online', checkConnection);
		document.addEventListener('visibilitychange', handleVisible);

		return () => {
			disposed = true;
			window.removeEventListener('online', checkConnection);
			document.removeEventListener('visibilitychange', handleVisible);
			liveness.stop();
			signInWatch.stop();
			clearReconnectTimer();
			if (refreshMetadataTimer !== null) {
				window.clearTimeout(refreshMetadataTimer);
				refreshMetadataTimer = null;
			}
			if (collaborationRefreshTimer !== null) {
				window.clearTimeout(collaborationRefreshTimer);
				collaborationRefreshTimer = null;
			}
			clearPendingNoteMediaTimers();
			clearPendingNoteDocumentTimers();
			clearPendingNoteLinkTimers();
			const activeSocket = socket;
			socket = null;
			if (activeSocket) {
				try {
					activeSocket.close();
				} catch {
					// Ignore close failures during cleanup.
				}
			}
		};
	}, [authOfflineMode, authStatus, authUserId]);

	const sidebarWorkspacesSorted = React.useMemo(() => {
		// Pin Personal (auto-created at registration, identified by name pattern) and
		// Shared With Me (systemKind: SHARED_WITH_ME) to the top two positions.
		// The active user workspace floats to the top of the remaining group.
		const personalWorkspace = sidebarWorkspaces.find(isPersonalWorkspace) || null;
		const sharedWorkspace = sidebarWorkspaces.find((workspace) => (workspace.systemKind || '').toUpperCase() === 'SHARED_WITH_ME') || null;
		const pinnedWorkspaceIds = new Set<string>();
		if (personalWorkspace) pinnedWorkspaceIds.add(personalWorkspace.id);
		if (sharedWorkspace) pinnedWorkspaceIds.add(sharedWorkspace.id);

		const remainingWorkspaces = sidebarWorkspaces.filter((workspace) => !pinnedWorkspaceIds.has(workspace.id));
		if (authWorkspaceId) {
			const activeRemainingIndex = remainingWorkspaces.findIndex((workspace) => workspace.id === authWorkspaceId);
			if (activeRemainingIndex > 0) {
				const [activeRemainingWorkspace] = remainingWorkspaces.splice(activeRemainingIndex, 1);
				remainingWorkspaces.unshift(activeRemainingWorkspace);
			}
		}

		return [
			...(personalWorkspace ? [personalWorkspace] : []),
			...(sharedWorkspace ? [sharedWorkspace] : []),
			...remainingWorkspaces,
		];
	}, [authWorkspaceId, sidebarWorkspaces]);

	const activateWorkspaceFromSidebar = React.useCallback(
		async (workspaceId: string, options?: { activeSharedFolder?: string | null; keepOverlays?: boolean }): Promise<void> => {
			if (authStatus !== 'authed') return;
			if (workspaceId === authWorkspaceId) return;
			const nextSharedFolder = options?.activeSharedFolder ?? null;

			// ── Offline-first: always switch locally first ──────────────────────
			// Disable WS before switching so the manager doesn't open rooms
			// against the old server session (which still points at the previous
			// workspace and would reject the new namespace with "forbidden").
			manager.setWebsocketEnabled(false, 'activateWorkspaceFromSidebar');
			handleWorkspaceActivated(workspaceId);
			void persistSharedWorkspaceSelection(workspaceId, nextSharedFolder);
			// keepOverlays: the + button's workspace row switches with its menu still open, and the
			// point is that it STAYS open for the note type. closeMobileSidebar steps back through
			// history whether or not the sidebar is actually open, so it would pop the menu's own
			// history entry and shut it. The sidebar isn't open in that case, so there is nothing
			// here to close anyway.
			if (isMobileViewport && !options?.keepOverlays) {
				closeWorkspaceSidebarGroup();
				closeMobileSidebar();
			}

			// ── Background: activate on server then re-enable WS ───────────────
			if (authOfflineMode || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
				// Genuinely offline — nothing more to do; WS stays disabled.
				return;
			}
			try {
				const res = await fetchWithTimeout(`/api/workspaces/${encodeURIComponent(workspaceId)}/activate`, {
					method: 'POST',
					credentials: 'include',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ deviceId }),
					timeoutMs: WORKSPACE_ACTIVATE_TIMEOUT_MS,
					requestName: 'workspace-activate-sidebar',
				});
				const body = await res.json().catch(() => null);
				if (!res.ok) {
					const msg = body && typeof body.error === 'string' ? body.error : `Request failed (${res.status})`;
					throw new Error(msg);
				}
				await confirmActivatedWorkspaceSession(workspaceId);
				// Re-enable WS now that the server session points at the new workspace.
				manager.setWebsocketEnabled(true, 'activateWorkspaceFromSidebar#2');
				void loadSidebarWorkspacesRef.current();
			} catch (activateErr) {
				// Network failed or server rejected — keep WS disabled (offline-like
				// for this workspace) so the user can still browse IDB data.
			}
		},
		[authOfflineMode, authStatus, authWorkspaceId, closeMobileSidebar, closeWorkspaceSidebarGroup, confirmActivatedWorkspaceSession, deviceId, handleWorkspaceActivated, isMobileViewport, manager, persistSharedWorkspaceSelection]
	);

	const handleBubbleNoteSelect = React.useCallback(async (noteId: string, workspaceId: string): Promise<void> => {
		if (workspaceId !== authWorkspaceId) {
			// Open a standalone cross-workspace viewer instead of switching the
			// active workspace. Route it through the shared overlay history stack
			// so Android Back dismisses the note before it reaches the app-exit guard.
			const targetWorkspace = sidebarWorkspaces.find((ws) => ws.id === workspaceId) ?? null;
			const workspaceName = targetWorkspace ? getWorkspaceDisplayName(targetWorkspace, t) : workspaceId;
			const current = getOverlaySnapshot();
			commitOverlaySnapshot(
				{
					...current,
					crossWorkspaceNote: { noteId, workspaceId, workspaceName },
					isMobileSidebarOpen: false,
					isFabOpen: false,
				},
				'push'
			);
			return;
		}
		// Same workspace — normal editor open flow.
		const targetWorkspace = sidebarWorkspaces.find((ws) => ws.id === workspaceId) ?? null;
		if (noteId.startsWith('shared-placement:') || targetWorkspace?.systemKind === 'SHARED_WITH_ME') {
			await refreshNoteShareStateRef.current();
		}
		try {
			await manager.getDocWithSync(noteId);
		} catch {
			// Fall back to the normal loading state if preloading cannot complete yet.
		}
		openNoteEditor(noteId, { replaceTop: editorMode !== 'none' });
	}, [authWorkspaceId, commitOverlaySnapshot, editorMode, getOverlaySnapshot, manager, openNoteEditor, sidebarWorkspaces, t]);

	const closeCrossWorkspaceNote = React.useCallback(() => {
		if (goBackIfOverlayHistory()) return;
		setCrossWorkspaceNote(null);
	}, [goBackIfOverlayHistory]);

	/** Persist a new color token for a workspace's bubble color and sync to server. */
	const handleBubbleWorkspaceColorChange = React.useCallback((workspaceId: string, token: string) => {
		// Build next outside the state setter to avoid React StrictMode double-invoke side-effects.
		const next = { ...bubbleWorkspaceColorOverrides, [workspaceId]: token };
		setBubbleWorkspaceColorOverrides(next);
		setBubbleColorPickerWorkspaceId(null);
		setBubbleColorPickerAnchorRect(null);
		// Queue the update then flush immediately — bypasses the 1-second debounce so
		// the save goes out before the user can navigate away or refresh the page.
		void updateUserPreferences(deviceId, { bubbleWorkspaceColors: next });
		void flushUserPreferences(deviceId);
	}, [bubbleWorkspaceColorOverrides, deviceId]);

	const openCreateEditorForCurrentContext = React.useCallback(
		async (mode: 'text' | 'checklist' | 'drawing', opts?: { replaceTop?: boolean; prefill?: ShareDraft }) => {
			if (viewMode === 'bubble') {
				const targetWorkspaceId = bubbleSelectedWorkspace?.id || authWorkspaceId;
				if (!targetWorkspaceId) return;
				if (targetWorkspaceId !== authWorkspaceId) {
					await activateWorkspaceFromSidebar(targetWorkspaceId, { activeSharedFolder: null });
				}
			}
			if (!canEditActiveWorkspace) {
				showBriefDialog(t('share.roleViewer'));
				return;
			}

			// Create the real note doc up front so the compose session has the same
			// feature surface as editing an existing note, including media,
			// collaborators, and metadata assignment while the note is still
			// effectively a draft. Keep the draft out of registry/noteOrder until
			// Save so other devices never render an empty unsaved note.
			const noteId = makeNoteId(
				mode === 'checklist'
					? 'checklist-note'
					: mode === 'drawing'
						? 'drawing-note'
						: 'text-note'
			);
			// Mark as draft BEFORE any async IDB/network operations so NoteGrid/BubbleView
			// never render the note during the creation window (avoids a brief flash and
			// the 403 API calls that follow from attachment chips being mounted).
			pendingNewNoteIdsRef.current.add(noteId);
			markPendingNewNotesChanged();
			setDraftNoteId(noteId);
			// Hold any collaborator invite added while this draft is still unsaved —
			// released (and flushed) on Save, cleared on Cancel. See
			// pendingCollaboratorInviteHold.ts. authWorkspaceId reflects the active
			// workspace by this point even in bubble view, since the block above
			// already switched into it before falling through here.
			if (authWorkspaceId) holdCollaboratorInvitesForDoc(`${authWorkspaceId}:${noteId}`);
			const doc = await manager.getDocWithSync(noteId);
			if (mode === 'checklist') {
				initChecklistNoteDoc(doc, '', [], []);
			} else if (mode === 'drawing') {
				initDrawingNoteDoc(doc, '');
			} else {
				// A share (sharedInbox.ts) arrives as a new note already holding what was shared.
				const prefill = opts?.prefill;
				initTextNoteDoc(doc, prefill?.title ?? '', prefill?.body ?? '', undefined, prefill?.links ?? []);
			}
			// Stamp the author before the note can reach the registry. Your other devices read this
			// off the note itself and show it straight away, instead of holding it behind the
			// changes chip until a debounced event confirms it was you.
			setNoteCreatedBy(doc, authUserId);
			setNoteDocPendingNew(doc);
			if (sidebarView === 'notes' && activeCollectionId && activeCollection) {
				// Seed the active collection so quick-create from a filtered collection keeps
				// the new note visible there unless the user opts out in the editor.
				assignNoteToCollection(doc, activeCollectionId);
				pendingNewNoteCollectionSeedRef.current.set(noteId, {
					collectionId: activeCollectionId,
					label: collectionPathById.get(activeCollectionId) ?? activeCollection.name,
				});
			} else {
				pendingNewNoteCollectionSeedRef.current.delete(noteId);
			}
			if (opts?.prefill && authUserId && authWorkspaceId) {
				const files = await queueShareDraftFiles({ userId: authUserId, docId: `${authWorkspaceId}:${noteId}`, draft: opts.prefill }).catch((error) => {
					console.warn('[share] could not keep the shared files', error);
					return null;
				});
				// A new note in an encrypted workspace: its photos and documents weren't kept.
				if (files?.filesRefused) showBriefDialog(t('encrypt.noFilesFromShare'));
			}
			openNoteEditor(noteId, opts?.replaceTop ? { replaceTop: true } : undefined);
		},
		[activateWorkspaceFromSidebar, activeCollection, activeCollectionId, authUserId, authWorkspaceId, bubbleSelectedWorkspace, canEditActiveWorkspace, collectionPathById, manager, markPendingNewNotesChanged, openNoteEditor, showBriefDialog, sidebarView, t, viewMode]
	);

	const handleAcceptedSharedPlacement = React.useCallback(async (args: { target: 'personal' | 'shared'; targetWorkspaceId: string; folderName: string | null }) => {
		// The user pressed Accept HERE, so the reconcile that follows is their action rather than an
		// arrival - this is what keeps the accepting device instant while the user's other devices
		// get the chip instead.
		userInitiatedPlacementChangeAtRef.current = Date.now();
		// Accepting into Shared With Me can require a workspace switch plus a sidebar
		// reveal. We stage the reveal first, then let the activation path complete and
		// the follow-up effect expands the correct folder once placements are loaded.
		setIsShareNotificationsOpen(false);
		if (args.target === 'shared') {
			if (!args.targetWorkspaceId) return;
			setPendingSharedFolderReveal({
				workspaceId: args.targetWorkspaceId,
				folderName: args.folderName,
			});
			if (args.targetWorkspaceId !== authWorkspaceId) {
				await activateWorkspaceFromSidebar(args.targetWorkspaceId, { activeSharedFolder: args.folderName });
			}
		} else {
			// Personal workspace acceptance: switch workspace if needed, then refresh
			// placements so the newly accepted note appears in the grid.
			if (args.targetWorkspaceId && args.targetWorkspaceId !== authWorkspaceId) {
				await activateWorkspaceFromSidebar(args.targetWorkspaceId, { activeSharedFolder: null });
			} else {
				await refreshNoteShareStateRef.current();
			}
			// The server may not have committed the collaborator permission in its
			// WS session store by the time the new room's provider first connects.
			// A brief delay reconnect gives the server time to propagate the
			// acceptance, reducing the note content delay from ~30 s (resync timer)
			// to ~1.5 s.
			window.setTimeout(() => {
				manager.reconnectAllProviders('post-acceptance');
			}, 1500);
		}
	}, [activateWorkspaceFromSidebar, authWorkspaceId]);

	React.useEffect(() => {
		if (pendingRestoredSharedFolder === false) return;
		if (!authWorkspaceId) {
			setPendingRestoredSharedFolder(false);
			return;
		}
		const activeWorkspace = sidebarWorkspaces.find((workspace) => workspace.id === authWorkspaceId);
		if (!activeWorkspace) return;
		if (activeWorkspace.systemKind !== 'SHARED_WITH_ME') {
			setPendingRestoredSharedFolder(false);
			return;
		}
		const nextFolder = String(pendingRestoredSharedFolder || '').trim();
		if (nextFolder) {
			setPendingSharedFolderReveal({ workspaceId: authWorkspaceId, folderName: nextFolder });
		} else {
			setActiveSharedFolder(null);
		}
		setPendingRestoredSharedFolder(false);
	}, [authWorkspaceId, pendingRestoredSharedFolder, sidebarWorkspaces]);

	React.useEffect(() => {
		if (typeof window === 'undefined') return;
		const url = new URL(window.location.href);
		const nextToken = url.searchParams.get('resetPassword');
		setPasswordResetToken(nextToken);
	}, []);

	React.useEffect(() => {
		const nextInvite = readRegistrationInviteFromUrl();
		setRegistrationInviteToken(nextInvite.token);
		setRegistrationInviteEmail(nextInvite.email ?? '');
		if (!nextInvite.token) return;
		// Deep-linked admin invites should open directly into register mode with the
		// invited email already staged for the user.
		setAuthMode('register');
		if (nextInvite.email) {
			setAuthEmail(nextInvite.email);
		}
		setAuthError(null);
	}, []);

	const clearPasswordResetTokenFromUrl = React.useCallback((): void => {
		if (typeof window === 'undefined') return;
		const url = new URL(window.location.href);
		if (!url.searchParams.has('resetPassword')) return;
		url.searchParams.delete('resetPassword');
		window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
		setPasswordResetToken(null);
	}, []);

	const clearRegistrationInviteFromUrl = React.useCallback((): void => {
		if (typeof window === 'undefined') return;
		const url = new URL(window.location.href);
		if (!url.searchParams.has('registerInvite') && !url.searchParams.has('inviteEmail')) return;
		url.searchParams.delete('registerInvite');
		url.searchParams.delete('inviteEmail');
		window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
		setRegistrationInviteToken(null);
		setRegistrationInviteEmail('');
	}, []);

	const submitAuth = React.useCallback(async () => {
		// Handles both login + register.
		// On successful registration, optionally uploads the cropped avatar as a
		// follow-up step. We then call /api/auth/me to populate the canonical user
		// fields (including profileImage) and ensure the UI updates immediately.
		if (authBusy) return;
		if (authMode === 'register') {
			// Keep the pre-submit checks aligned with the shared password policy so the
			// user gets immediate feedback before the registration request round-trip.
			if (authPassword !== authPasswordConfirm) {
				setAuthError('Passwords do not match');
				return;
			}
			if (authPasswordStrengthScore < 2) {
				setAuthError('Password is too weak');
				return;
			}
		}
		setAuthBusy(true);
		setAuthError(null);
		try {
			const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
			let resolvedWorkspaceId: string | null = null;
			let resolvedUserId: string | null = null;
			let resolvedUserRole: GlobalUserRole | null = null;
			let resolvedProfileImage: string | null = null;
			let sessionEstablished = false;
			const payload: any = {
				email: authEmail,
				password: authPassword,
			};
			if (authMode === 'register') payload.name = authName;
			if (authMode === 'register') payload.locale = locale;
			if (authMode === 'register' && registrationInviteToken) payload.inviteToken = registrationInviteToken;

			// authBusy is only ever cleared in this function's own finally block below —
			// on a stalled-but-never-rejecting request it would otherwise stay disabled
			// forever with no error and no way to retry short of reloading the page.
			const res = await fetchWithTimeout(endpoint, {
				method: 'POST',
				credentials: 'include',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(payload),
				// Sign-in is a BLOCKING, user-initiated action with no alternative path, so the
				// budget should match what a person will actually wait rather than what a
				// background fetch deserves. At 8s this failed routinely on a degraded connection
				// — and it is two sequential requests, so the real budget was 8s for a POST that
				// hashes a password, bootstraps the Shared With Me workspace and runs several
				// queries, then another 8s for /api/auth/me. 30s matches the splash's own cap.
				timeoutMs: 30000,
			});

			if (!res.ok) {
				let message = 'Authentication failed';
				try {
					const body = await res.json();
					if (body && typeof body.error === 'string') message = body.error;
					message = describeAuthRefusal(body, t, locale) ?? message;
				} catch {
					// ignore
				}
				setAuthError(message);
				setAuthStatus('unauth');
				manager.setWebsocketEnabled(false, 'submitAuth');
				return;
			}

			const authBody = await res.json().catch(() => null);
			// The password just proved who this is: the fingerprint lock doesn't ask again straight away.
			markFreshSignIn();
			const authUserId = authBody?.user?.id ? String(authBody.user.id) : null;
			const authWorkspaceId = authBody?.workspaceId
				? String(authBody.workspaceId)
				: authBody?.workspace?.id
					? String(authBody.workspace.id)
					: null;
			const authUserRoleFromResponse = authBody?.user?.role ? normalizeGlobalUserRole(authBody.user.role) : null;
			const authProfileImageFromResponse = authBody?.user?.profileImage ? String(authBody.user.profileImage) : null;
			resolvedUserId = authUserId;
			resolvedWorkspaceId = authWorkspaceId;
			resolvedUserRole = authUserRoleFromResponse;
			resolvedProfileImage = authProfileImageFromResponse;

			// Re-fetch /me so we always sync to the server's truth. This keeps behavior
			// consistent if server-side bootstrap logic updates role/workspace.
			// Same timeout reasoning as the login/register POST above — this is a
			// second, separate request on the same success path, and was missed in
			// the original pass: a stall here left authBusy stuck exactly the same
			// way, since it's still this function's own finally block that clears it.
			try {
				const meRes = await fetchWithTimeout(`/api/auth/me?deviceId=${encodeURIComponent(deviceId)}`, {
					credentials: 'include',
					// Same reasoning as the POST above; see that comment.
					timeoutMs: 30000,
				});
				const contentType = String(meRes.headers.get('content-type') || '').toLowerCase();
				if (meRes.ok && contentType.includes('application/json')) {
					const meBody = await meRes.json().catch(() => null);
					const userId = meBody?.user?.id ? String(meBody.user.id) : null;
					const role = meBody?.user?.role ? normalizeGlobalUserRole(meBody.user.role) : null;
					const profileImage = meBody?.user?.profileImage ? String(meBody.user.profileImage) : null;
					const workspaceId = meBody?.workspaceId ? String(meBody.workspaceId) : null;
					if (userId) {
						resolvedUserId = userId;
						resolvedWorkspaceId = workspaceId;
						resolvedUserRole = role;
						resolvedProfileImage = profileImage;
						sessionEstablished = true;
						updateKnownUserCache([meBody.user]);
					}
				}
			} catch {
				// ignore
			}

			if (!sessionEstablished || !resolvedUserId) {
				setAuthUserId(null);
				setAuthUserRole(null);
				setAuthProfileImage(null);
				setAuthWorkspaceId(null);
				setAuthOfflineMode(false);
				setAuthStatus('unauth');
				manager.setActiveWorkspaceId(null);
				manager.setWebsocketEnabled(false, 'submitAuth#2');
				setAuthError('Login succeeded, but the session could not be confirmed. The server may be temporarily unavailable — please try again. If this persists, check the production cookie and reverse-proxy setup.');
				return;
			}

			// Optional post-register avatar upload.
			// Delay this until after /api/auth/me succeeds so the fresh session cookie is
			// definitely active before the multipart upload hits the authenticated route.
			if (authMode === 'register' && registerAvatar.url) {
				try {
					const blob = await getAvatarUploadBlob(registerAvatar.url, registerAvatar.areaPixels, 256);
					const form = new FormData();
					form.append('file', blob, 'avatar.png');
					const uploadRes = await fetchWithTimeout('/api/user/profile-image', {
						method: 'POST',
						credentials: 'include',
						body: form,
						timeoutMs: 45000,
					});
					if (!uploadRes.ok) throw new Error('Upload failed');
					const uploadBody = await uploadRes.json().catch(() => null);
					const profileImage = uploadBody?.profileImage ? String(uploadBody.profileImage) : null;
					if (profileImage) {
						resolvedProfileImage = profileImage;
					}
				} catch {
					showBriefDialog(t('prefs.avatarUploadFailed'));
				}
			}

			await primeAuthenticatedThemeBeforeWorkspaceLoad(resolvedUserId);
			setAuthUserId(resolvedUserId);
			setAuthUserRole(resolvedUserRole);
			setAuthProfileImage(resolvedProfileImage);
			setAuthWorkspaceId(resolvedWorkspaceId);
			setAuthStatus('authed');
			setAuthOfflineMode(false);
			manager.setActiveWorkspaceId(resolvedWorkspaceId);
			writeAuthCache({ v: 1, userId: resolvedUserId, workspaceId: resolvedWorkspaceId, profileImage: resolvedProfileImage, role: resolvedUserRole });
			writeWorkspaceSelectionCache({ userId: resolvedUserId, workspaceId: resolvedWorkspaceId });
			if (authMode === 'register') {
				// New accounts should always land on Card view. fn_view_mode_v1 is a
				// device-wide (not per-user) key, so without this a brand-new account
				// could inherit whatever view mode a previous account on this device
				// last left active (e.g. Inbox).
				setViewMode('card');
				saveViewMode('card');
				// New UserDevicePreference rows are hardcoded to 'condensed' server-side
				// (the server has no reliable way to detect touch capability from a bare
				// HTTP request), so explicitly commit the device-appropriate default here
				// right after registration, using the same pointer-type signal the rest
				// of the app already uses for full-vs-condensed toolbar decisions.
				commitEditorToolbarModePref(isCoarsePointer ? 'condensed' : 'full');
				if (registrationInviteToken) {
					clearRegistrationInviteFromUrl();
				}
			}
			manager.setWebsocketEnabled(Boolean(resolvedWorkspaceId), 'submitAuth#3');
		} catch (error) {
			// This branch is a stalled/aborted/unreachable request (the fetchWithTimeout
			// calls above throwing), not the server rejecting bad credentials — that
			// case is handled separately above via res.ok, with the server's own error
			// message. "Authentication failed" here was actively misleading: it reads
			// as "wrong password" to a user who typed their password correctly and just
			// happened to be on a bad connection.
			const ownTimeout = isOwnRequestTimeout(error);

			// A timed-out sign-in MAY HAVE SUCCEEDED. The POST sets the session cookie, so if we
			// gave up while the server finished the job, the session exists and announcing failure
			// is simply wrong — the user is signed in and being told they are not. That is why
			// retrying "fixes" it, and why this kept happening on a degraded connection.
			// So: ask before accusing. One cheap check turns a false failure into a real sign-in.
			if (ownTimeout) {
				try {
					const recheck = await fetchWithTimeout(`/api/auth/me?deviceId=${encodeURIComponent(deviceId)}`, {
						credentials: 'include',
						timeoutMs: 15000,
					});
					const recheckType = String(recheck.headers.get('content-type') || '').toLowerCase();
					if (recheck.ok && recheckType.includes('application/json')) {
						const recoveredBody = await recheck.json().catch(() => null);
						const recoveredUserId = recoveredBody?.user?.id ? String(recoveredBody.user.id) : null;
						if (recoveredUserId && !readAuthTimeoutRecoveryAttempted()) {
							// The session is real, so RELOAD rather than trying to assemble an
							// authenticated state here.
							//
							// The success path above does considerably more than set a status: user
							// id, workspace id, profile image, role, the theme prime, plus
							// manager.setActiveWorkspaceId and setWebsocketEnabled. Setting
							// authStatus alone would leave the app "signed in" with no workspace and
							// no sockets — worse than the error it replaced. A reload re-enters the
							// ordinary cold-boot path with the cookie already in place, which is
							// exactly the sequence that is known to work, and the splash covers the
							// wait.
							//
							// Guarded to one attempt per tab (sessionStorage, so it dies with the
							// tab) so a session that reads valid but cannot finish booting can
							// never become a reload loop.
							markAuthTimeoutRecoveryAttempted();
							setAuthError(null);
							window.location.reload();
							return;
						}
					}
				} catch {
					// Still no answer. Fall through and report honestly below.
				}
			}

			setAuthError(
				ownTimeout
					? t('auth.signInSlow')
					: isNetworkUnavailableError(error)
						? t('auth.connectionTimeout')
						: 'Authentication failed'
			);
			setAuthStatus('unauth');
			setAuthUserRole(null);
			manager.setWebsocketEnabled(false, 'submitAuth#4');
		} finally {
			setAuthBusy(false);
		}
	}, [authBusy, authEmail, authMode, authName, authPassword, authPasswordConfirm, authPasswordStrengthScore, clearRegistrationInviteFromUrl, deviceId, locale, manager, primeAuthenticatedThemeBeforeWorkspaceLoad, registerAvatar.areaPixels, registerAvatar.url, registrationInviteToken, showBriefDialog, t]);

	React.useEffect(() => {
		if (typeof window === 'undefined') return;
		if (!authBusy) {
			setAuthSlowHint(false);
			return;
		}
		const timerId = window.setTimeout(() => setAuthSlowHint(true), 6000);
		return () => window.clearTimeout(timerId);
	}, [authBusy]);

	const handleSaveUserAvatar = React.useCallback(
		async ({ imageUrl, crop }: { imageUrl: string; crop: CropAreaPixels | null }) => {
			if (userModalBusy) return;
			if (authStatus !== 'authed' || !authUserId) {
				setUserModalError(t('prefs.avatarUploadFailed'));
				return;
			}

			setUserModalBusy(true);
			setUserModalError(null);

			// Crop and encode client-side first so we can apply the update immediately.
			let dataUrl: string;
			try {
				const blob = await getAvatarUploadBlob(imageUrl, crop, 256);
				dataUrl = await new Promise<string>((resolve, reject) => {
					const reader = new FileReader();
					reader.onload = () => resolve(reader.result as string);
					reader.onerror = () => reject(new Error(t('prefs.avatarUploadFailed')));
					reader.readAsDataURL(blob);
				});
			} catch (error) {
				setUserModalError(error instanceof Error && error.message ? error.message : t('prefs.avatarUploadFailed'));
				setUserModalBusy(false);
				return;
			}

			// Apply optimistically — visible immediately even when offline.
			// Writing the data: URL to the auth cache doubles as the pending-upload
			// record; attemptPendingAvatarUpload detects it by the data: prefix.
			setAuthProfileImage(dataUrl);
			setLiveUserAvatar(authUserId, dataUrl);
			writeAuthCache({
				v: 1,
				userId: authUserId,
				workspaceId: authWorkspaceId,
				profileImage: dataUrl,
				role: authUserRole,
			});
			setUserModalBusy(false);
			setIsUserOpen(false);
			setIsPreferencesOpen(true);
			setUserModalError(null);
			showBriefDialog(t('prefs.avatarUpdated'));

			// Upload in the background — succeeds immediately when online, retried via
			// the online event listener if the device is currently offline.
			void attemptPendingAvatarUpload(authUserId).then((serverUrl) => {
				if (!serverUrl) return;
				setAuthProfileImage(serverUrl);
				setLiveUserAvatar(authUserId, serverUrl);
				// Use the live auth cache for workspaceId / role so this closure can
				// never write a stale workspace into the cache.
				const cached = readAuthCache();
				writeAuthCache({
					v: 1,
					userId: authUserId,
					workspaceId: cached?.workspaceId ?? authWorkspaceId,
					profileImage: serverUrl,
					role: cached?.role ?? authUserRole,
				});
				void Promise.allSettled([
					refreshAuthenticatedProfileRef.current(),
					loadSidebarWorkspacesRef.current(),
					refreshActiveWorkspaceRef.current(),
					refreshNoteShareStateRef.current(),
				]);
				bumpCollaborationRefreshToken();
			});
		},
		[authStatus, authUserId, authUserRole, authWorkspaceId, bumpCollaborationRefreshToken, showBriefDialog, t, userModalBusy]
	);

	// The sign-in / sign-up screen. Every value it shows still lives here, because
	// submitAuth above reads all of them; AuthGate is the markup.
	const authGateView = (
		<AuthGate
			externalRouteKind={externalRoute?.kind ?? null}
			loading={authStatus === 'loading'}
			registrationInviteToken={registrationInviteToken}
			registrationInviteEmail={registrationInviteEmail}
			mode={authMode}
			onSwitchMode={(next) => {
				setAuthMode(next);
				setAuthPasswordConfirm('');
				setAuthError(null);
			}}
			email={authEmail}
			onEmailChange={setAuthEmail}
			name={authName}
			onNameChange={setAuthName}
			password={authPassword}
			onPasswordChange={setAuthPassword}
			passwordConfirm={authPasswordConfirm}
			onPasswordConfirmChange={setAuthPasswordConfirm}
			passwordStrengthScore={authPasswordStrengthScore}
			passwordStrengthLabel={authPasswordStrengthLabel}
			registerAvatar={registerAvatar}
			busy={authBusy}
			slowHint={authSlowHint}
			error={authError}
			onSubmit={() => void submitAuth()}
			forgotPasswordOpen={forgotPasswordOpen}
			onForgotPasswordOpenChange={setForgotPasswordOpen}
			passwordResetToken={passwordResetToken}
			onClosePasswordReset={clearPasswordResetTokenFromUrl}
			onPasswordUpdated={() => {
				setAuthMode('login');
				setAuthPassword('');
				setAuthPasswordConfirm('');
			}}
		/>
	);

	const inviteRouteView = (
		<InviteRouteScreen
			state={inviteRouteState}
			onRetry={() => {
				setInviteRouteState({ status: 'idle', message: null });
				setInviteAttemptKey((value) => value + 1);
			}}
			onBack={handleExitExternalRoute}
		/>
	);

	const handleOpenSharedEntity = React.useCallback(async () => {
		const targetWorkspaceId = shareRouteState.openWorkspaceId;
		const targetNoteId = shareRouteState.openNoteId;
		if (targetWorkspaceId) {
			if (targetWorkspaceId !== authWorkspaceId) {
				await activateWorkspaceFromSidebar(targetWorkspaceId, { activeSharedFolder: null });
			} else if (activeWorkspaceSystemKind === 'SHARED_WITH_ME') {
				setActiveSharedFolder(null);
				void persistSharedWorkspaceSelection(targetWorkspaceId, null);
			}
		}
		if (targetNoteId) {
			await refreshNoteShareStateRef.current();
			setSidebarView('notes');
			setEditorMode('none');
			setSelectedNoteId(targetNoteId);
		}
		handleExitExternalRoute();
	}, [activateWorkspaceFromSidebar, activeWorkspaceSystemKind, authWorkspaceId, handleExitExternalRoute, persistSharedWorkspaceSelection, shareRouteState.openNoteId, shareRouteState.openWorkspaceId]);

	/** Accepts the share link into the chosen workspace. Mirrors the invitation accept's targets. */
	const acceptSharedNoteInto = React.useCallback(async (target: 'personal' | 'shared'): Promise<void> => {
		const route = externalRouteRef.current;
		if (!route || route.kind !== 'share') return;
		setShareRouteState((current) => ({ ...current, status: 'accepting', message: null }));
		try {
			const accepted = await acceptShareToken(route.token, target);
			const label = shareRouteStateRef.current.label || accepted.title || 'Note';
			setShareRouteState({
				status: 'ready',
				message: accepted.status === 'already-has-access'
					? t('share.alreadyHaveAccess').replace('{label}', label)
					: t('share.accessGranted').replace('{label}', label),
				label,
				entityType: 'note',
				openWorkspaceId: accepted.targetWorkspaceId ?? null,
				openNoteId: accepted.placementAliasId || accepted.sourceNoteId || null,
			});
			void loadSidebarWorkspacesRef.current();
			void refreshNoteShareStateRef.current();
			setCollaborationRefreshToken((value) => value + 1);
		} catch (err) {
			setShareRouteState((current) => ({ ...current, ...explainShareLinkFailure(err), status: 'error', entityType: current.entityType }));
		}
	}, [t]);

	const shareRouteView = (
		<ShareRouteScreen
			state={shareRouteState}
			onRetry={() => {
				setShareRouteState({
					status: 'idle',
					message: null,
					label: null,
					entityType: null,
					openWorkspaceId: null,
					openNoteId: null,
				});
				setShareAttemptKey((value) => value + 1);
			}}
			onAccept={(target) => void acceptSharedNoteInto(target)}
			onOpen={() => void handleOpenSharedEntity()}
			onBack={handleExitExternalRoute}
		/>
	);

	const themeOptions = React.useMemo(() => {
		return THEMES.map((theme) => ({ id: theme.id, label: t(theme.labelKey) }));
	}, [t]);

	const languageOptions = React.useMemo(() => {
		return locales.map((entry) => ({ code: entry.code, label: entry.label }));
	}, [locales]);

	const fabIconSrc = React.useMemo(() => {
		return isLightTheme(themeId) ? FAB_LIGHT_ICON_SRC : FAB_DARK_ICON_SRC;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [themeId, themeRevision]);
	const isIosStandalonePwa = isMobileViewport && detectIosStandaloneDisplayMode();
	const isAndroidStandalonePwa = isMobileViewport && detectAndroidStandaloneDisplayMode();

	// Stable action callbacks passed to MobileFab to avoid closure recreation
	const handleFabCreateReminder = React.useCallback(() => {
		replaceActiveOverlaySnapshot({ ...getOverlaySnapshot(), isFabOpen: false });
		setIsQuickReminderOpen(true);
	}, [getOverlaySnapshot, replaceActiveOverlaySnapshot]);

	const handleFabCreateText = React.useCallback(() => {
		void openCreateEditorForCurrentContext('text', { replaceTop: true });
	}, [openCreateEditorForCurrentContext]);

	const handleFabCreateChecklist = React.useCallback(() => {
		void openCreateEditorForCurrentContext('checklist', { replaceTop: true });
	}, [openCreateEditorForCurrentContext]);

	const handleFabCreateDrawing = React.useCallback(() => {
		void openCreateEditorForCurrentContext('drawing', { replaceTop: true });
	}, [openCreateEditorForCurrentContext]);

	// Home-screen shortcuts (long-press the icon): the same actions as the + button, once the
	// active workspace and its role are known. See useLaunchShortcut for why that, not a timer.
	useLaunchShortcut(authStatus === 'authed' && activeWorkspaceRole !== null, (shortcut) => {
		if (shortcut === 'quick-reminder') setIsQuickReminderOpen(true);
		else void openCreateEditorForCurrentContext(shortcut === 'new-checklist' ? 'checklist' : shortcut === 'new-drawing' ? 'drawing' : 'text');
	});
	// Shared to the app from another one: the "Save to" screen asks where it goes, a new note or one
	// that already exists in any workspace. Everything but these few App-only actions lives in
	// useShareIntoNote; the screen is rendered with the other overlays below.
	const shareIntoNote = useShareIntoNote({
		authed: authStatus === 'authed',
		ready: authStatus === 'authed' && activeWorkspaceRole !== null,
		manager,
		authUserId,
		authWorkspaceId,
		offlineMode: authOfflineMode,
		// keepOverlays: on a phone the switch otherwise steps back through history to shut the
		// sidebar, which would pop the screen's own entry and cancel the share mid-pick.
		activateWorkspace: (workspaceId, options) => activateWorkspaceFromSidebar(workspaceId, { activeSharedFolder: options.activeSharedFolder, keepOverlays: true }),
		refreshSharedNotes: () => refreshNoteShareStateRef.current(),
		openNote: (target) => {
			if (target.groupKind === 'shared') setActiveSharedFolder(target.folderName ?? null);
			setSidebarView(isArchivedHere(target.openNoteId, target.archived) ? 'archive' : 'notes');
			openNoteEditor(target.openNoteId);
		},
		openNewNote: (draft) => void openCreateEditorForCurrentContext('text', { prefill: draft }),
		showBriefDialog,
		t,
	});
	const sharePlacementsForScreen = React.useMemo(() => {
		const byAlias = new Map<string, SharedNotePlacement>();
		for (const placement of [...activeWorkspaceSharedPlacements, ...sharedPlacements]) {
			if (!byAlias.has(placement.aliasId)) byAlias.set(placement.aliasId, placement);
		}
		return Array.from(byAlias.values());
	}, [activeWorkspaceSharedPlacements, sharedPlacements]);
	const workspaceNameById = React.useMemo(
		() => new Map(sidebarWorkspaces.map((workspace) => [workspace.id, getWorkspaceDisplayName(workspace, t)] as const)),
		[sidebarWorkspaces, t]
	);

	const headerIconSrc = React.useMemo(() => {
		return isLightTheme(themeId) ? APP_HEADER_LIGHT_ICON_SRC : APP_HEADER_DARK_ICON_SRC;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [themeId, themeRevision]);

	// Debounce the header "connecting" state so brief workspace-switch
	// reconnects (WS providers torn down and rebuilt) don't flash a loading
	// indicator for the ~100-300 ms it takes to set up the new providers.
	// Only "offline" and "connected" transitions are applied immediately.
	const [headerConnectionState, setHeaderConnectionState] = React.useState<typeof connection.state>(connection.state);
	const headerConnectingTimerRef = React.useRef<number | null>(null);
	React.useEffect(() => {
		if (connection.state !== 'connecting') {
			if (headerConnectingTimerRef.current !== null) {
				clearTimeout(headerConnectingTimerRef.current);
				headerConnectingTimerRef.current = null;
			}
			setHeaderConnectionState(connection.state);
			return;
		}
		// Defer displaying "connecting" by 600 ms — fast workspace switches complete
		// before the timer fires so the header never flickers to loading.
		if (headerConnectingTimerRef.current !== null) return;
		headerConnectingTimerRef.current = window.setTimeout(() => {
			headerConnectingTimerRef.current = null;
			setHeaderConnectionState('connecting');
		}, 600);
	}, [connection.state]);

	type SidebarEntry = {
		id: string;
		label: string;
		sublabel?: string;
		icon: unknown;
		kind: 'link' | 'group';
	};

	// Sidebar structure is intentionally data-driven so desktop + mobile share
	// the same ordering, labels, and nested disclosure behavior.

	const sidebarEntries: SidebarEntry[] = React.useMemo(
		() => ([
			{ id: 'notes', label: viewMode === 'bubble' ? 'All Notes' : (resolvedActiveWorkspaceName || t('workspace.unnamed')), sublabel: viewMode === 'bubble' ? undefined : t('workspace.sidebarTitle'), icon: faFileLines, kind: 'link' },
			{ id: 'workspaces', label: viewMode === 'bubble' ? 'Workspaces' : t('workspace.sidebarTitle'), icon: faDesktop, kind: 'group' },
			{ id: 'collections', label: viewMode === 'bubble' ? 'All Collections' : t('app.sidebarCollections'), icon: faFolder, kind: 'group' },
			{ id: 'labels', label: viewMode === 'bubble' ? 'All Labels' : t('app.sidebarLabels'), icon: faTag, kind: 'group' },
			{ id: 'collaborators', label: t('prefs.collaborators'), icon: faShareNodes, kind: 'group' },
			{ id: 'sorting', label: t('app.sidebarSorting'), icon: faArrowDownWideShort, kind: 'group' },
			{ id: 'reminders', label: t('app.sidebarReminders'), icon: faBell, kind: 'group' },
			{ id: 'images', label: t('app.sidebarImages'), icon: faImages, kind: 'link' },
			{ id: 'documents', label: t('app.sidebarDocuments'), icon: faFileLines, kind: 'link' },
			{ id: 'archive', label: t('app.sidebarArchive'), icon: faBoxArchive, kind: 'link' },
			{ id: 'trash', label: t('app.sidebarTrash'), icon: faTrashCan, kind: 'link' },
		] as SidebarEntry[]).filter((entry) => {
			if (viewMode !== 'bubble') return true;
			return entry.id !== 'collections'
				&& entry.id !== 'labels'
				&& entry.id !== 'collaborators'
				&& entry.id !== 'sorting'
				&& entry.id !== 'images'
				&& entry.id !== 'documents'
				&& entry.id !== 'archive'
				&& entry.id !== 'trash';
		}),
		[resolvedActiveWorkspaceName, sidebarView, t, viewMode]
	);
	const sidebarUsesBubbleSummaryMenus = viewMode === 'bubble';
	// The galleries answer the same filters as the grid, so they share its filter sidebar.
	const filterSidebarView = sidebarView === 'images' || sidebarView === 'documents' ? 'images' : 'notes';

	const bubbleWorkspaceLegend = React.useMemo(() => {
		// Your "Family" and someone else's shared with you can sit side by side in the + button's row:
		// the other one says whose it is (labelWorkspaceChoices).
		const labels = labelWorkspaceChoices(
			sidebarWorkspacesSorted.map((workspace) => ({
				...workspace,
				mine: workspace.ownerUserId && authUserId ? workspace.ownerUserId === authUserId : normalizeWorkspaceRole(workspace.role) === 'OWNER',
			})),
			t
		);
		return sidebarWorkspacesSorted.map((workspace) => ({
			id: workspace.id,
			name: labels.get(workspace.id) ?? getWorkspaceDisplayName(workspace, t),
			isActive: workspace.id === (viewMode === 'bubble' ? (bubbleWorkspaceSelectionId || authWorkspaceId) : authWorkspaceId),
			style: toWorkspaceBubbleColorStyle(getWorkspaceBubbleColorSchemeOverridden(themeId, workspace.id, bubbleWorkspaceColorOverrides)),
		}));
	}, [authUserId, authWorkspaceId, bubbleWorkspaceColorOverrides, bubbleWorkspaceSelectionId, sidebarWorkspacesSorted, t, themeId, viewMode]);

	// Recently used workspaces on this device, which order the + button's workspace row. Recorded
	// whenever the active workspace changes, which catches every way of switching, not just the
	// quick ones. See core/workspaceRecency.ts.
	const [workspaceRecency, setWorkspaceRecency] = React.useState<string[]>(() => readWorkspaceRecency(authUserId, deviceId));
	React.useEffect(() => {
		if (authStatus !== 'authed' || !authUserId || !authWorkspaceId) return;
		setWorkspaceRecency(recordWorkspaceVisit(authUserId, deviceId, authWorkspaceId));
	}, [authStatus, authUserId, authWorkspaceId, deviceId]);
	// Built from the Bubble view legend because it already carries each workspace's display name
	// and colour; only its order changes. Current first, then most recent.
	const quickSwitchWorkspaces = React.useMemo(
		() => orderWorkspacesByRecency(bubbleWorkspaceLegend, workspaceRecency, authWorkspaceId),
		[authWorkspaceId, bubbleWorkspaceLegend, workspaceRecency]
	);
	// The + button's row only offers workspaces you can make a note in. Shared With Me holds other
	// people's notes and a viewer can't create anything, and the + button itself disappears in both
	// (showMobileFab), so switching there from it would just make the menu vanish under your thumb.
	const quickCreateWorkspaces = React.useMemo(() => {
		const canCreateIn = new Set(
			sidebarWorkspaces
				.filter((workspace) => (workspace.systemKind || '').toUpperCase() !== 'SHARED_WITH_ME'
					&& canEditWorkspaceContent(normalizeWorkspaceRole(workspace.role)))
				.map((workspace) => workspace.id)
		);
		return quickSwitchWorkspaces.filter((workspace) => canCreateIn.has(workspace.id));
	}, [quickSwitchWorkspaces, sidebarWorkspaces]);

	// A pill in the + button's workspace row: switch right away and keep the menu open, so the next
	// tap picks the note type and the note lands in the workspace you just chose.
	//
	// The exception is a workspace this device has no render snapshot for yet (the background
	// preload hasn't reached it). That switch puts up the splash, which sits above everything,
	// the menu included, so the menu would vanish under it and reappear once it lifted. Close it
	// instead and let that look like an ordinary switch.
	const handleQuickSwitchWorkspace = React.useCallback((workspaceId: string) => {
		if (!workspaceId || workspaceId === authWorkspaceId) return;
		const hasSnapshot = hasWorkspaceRenderSnapshot(workspaceId);
		void activateWorkspaceFromSidebar(workspaceId, { activeSharedFolder: null, keepOverlays: true });
		if (!hasSnapshot) {
			if (goBackIfOverlayHistory()) return;
			setIsFabOpen(false);
		}
	}, [activateWorkspaceFromSidebar, authWorkspaceId, goBackIfOverlayHistory]);
	openWorkspaceFromDeviceCheckRef.current = handleQuickSwitchWorkspace;

	const clearReminderSidebarFilter = React.useCallback(() => {
		setActiveReminderFilter('all');
	}, []);

	const clearSidebarSortMode = React.useCallback(() => {
		setActiveSortMode('manual');
	}, []);

	const clearSidebarGrouping = React.useCallback(() => {
		setActiveSortGrouping('none');
	}, []);

	const clearSidebarFilters = React.useCallback(() => {
		setActiveReminderFilter((current) => (isSidebarFilterReminderMode(current) ? 'all' : current));
		setActiveSortMode((current) => (isSidebarFilterSortMode(current) ? 'manual' : current));
	}, []);

	const applyReminderSidebarFilter = React.useCallback((mode: ReminderFilterMode) => {
		setSidebarView(filterSidebarView);
		setActiveReminderFilter(mode);
		if (isSidebarFilterReminderMode(mode)) {
			setActiveSortMode((current) => (isSidebarFilterSortMode(current) ? 'manual' : current));
		}
		if (isMobileViewport) closeMobileSidebar();
	}, [closeMobileSidebar, filterSidebarView, isMobileViewport]);

	const applySidebarFilterSelection = React.useCallback((mode: SidebarFilterReminderMode | SidebarFilterSortMode) => {
		setSidebarView(filterSidebarView);
		if (isSidebarFilterReminderMode(mode)) {
			setActiveReminderFilter(mode);
			setActiveSortMode((current) => (isSidebarFilterSortMode(current) ? 'manual' : current));
		} else {
			setActiveSortMode(mode);
			setActiveReminderFilter((current) => (isSidebarFilterReminderMode(current) ? 'all' : current));
		}
		if (isMobileViewport) closeMobileSidebar();
	}, [closeMobileSidebar, filterSidebarView, isMobileViewport]);

	const activeSidebarFilterItem = React.useMemo<SidebarFilterReminderMode | SidebarFilterSortMode | null>(() => {
		if (isSidebarFilterReminderMode(activeReminderFilter)) return activeReminderFilter;
		if (isSidebarFilterSortMode(activeSortMode)) return activeSortMode;
		return null;
	}, [activeReminderFilter, activeSortMode]);

	const sidebarGroupContent = React.useMemo<Record<string, SidebarSubmenuNode[]>>(
		() => ({
			reminders: [
				{ id: 'has-reminder', label: t('app.sidebarAll'), kind: 'item' },
				{ id: 'past-due', label: t('app.sidebarPastDue'), kind: 'item' },
				{ id: 'later-today', label: t('app.sidebarToday'), kind: 'item' },
				{ id: 'tomorrow', label: t('reminders.tomorrow'), kind: 'item' },
				{ id: 'next-week', label: t('app.sidebarNextWeek'), kind: 'item' },
				{ id: 'clear-reminders', label: t('app.sidebarClearReminders'), kind: 'action' },
			],
			labels: sidebarUsesBubbleSummaryMenus
				? [{ id: 'all-labels', label: 'All Labels', kind: 'muted' }]
				: labels.length > 0
				// Carry label colors through the shared sidebar item model so the
				// dropdown renderer can stay common across groups.
				? labels.map((label) => ({ id: label.id, label: label.name, kind: 'item' as const, color: label.color ?? null }))
				: [{ id: 'no-labels', label: t('app.sidebarNoLabels'), kind: 'muted' }],
			collaborators: workspaceCollaborators.length > 0
				? [
					...workspaceCollaborators.map((collaborator) => ({
						id: collaborator.key,
						label: collaborator.label,
						kind: 'item' as const,
						avatar: collaborator.avatar,
					})),
					...(noteGridCollaboratorFilter ? [{ id: 'clear-collaborator-filter', label: t('app.sidebarClear'), kind: 'action' as const }] : []),
				]
				: [{
					id: workspaceCollaboratorsBusy ? 'loading-collaborators' : 'no-collaborators',
					label: workspaceCollaboratorsBusy ? t('common.loading') : t('share.noneCollaborators'),
					kind: 'muted' as const,
				}],
			collections: sidebarUsesBubbleSummaryMenus ? [{ id: 'all-collections', label: 'All Collections', kind: 'muted' }] : [],
		}),
		[labels, noteGridCollaboratorFilter, sidebarUsesBubbleSummaryMenus, t, workspaceCollaborators, workspaceCollaboratorsBusy]
	);

	const sortingPrimaryItems = React.useMemo<SidebarSubmenuNode[]>(
		() => [
			{ id: 'date-created', label: t('app.sidebarDateCreated'), kind: 'item' },
			{ id: 'date-updated', label: t('app.sidebarDateUpdated'), kind: 'item' },
			{ id: 'alphabetical', label: t('app.sidebarAlphabetical'), kind: 'item' },
		],
		[t]
	);

	const sortingNestedGroups = React.useMemo<SidebarSubmenuToggle[]>(
		() => [
			{
				id: 'sortingFilters',
				label: t('app.sidebarQuickFilters'),
				items: [
					{ id: 'past-due', label: t('app.sidebarPastDue'), kind: 'item' },
					{ id: 'due-soon', label: t('app.sidebarDueSoon'), kind: 'item' },
					{ id: 'least-accessed', label: t('app.sidebarLeastAccessed'), kind: 'item' },
					{ id: 'most-edited', label: t('app.sidebarMostEdited'), kind: 'item' },
					{ id: 'clear-filters', label: t('app.sidebarClearFilters'), kind: 'action' },
				],
			},
			{
				id: 'sortingGrouping',
				label: t('app.sidebarGroupBy'),
				items: [
					{ id: 'by-week', label: t('app.sidebarByWeek'), kind: 'item' },
					{ id: 'by-month', label: t('app.sidebarByMonth'), kind: 'item' },
					{ id: 'clear-grouping', label: t('app.sidebarClearGrouping'), kind: 'action' },
				],
			},
		],
		[t]
	);

	const renderCollectionSidebarNodes = React.useCallback((nodes: readonly CollectionTreeNode[], depth = 0): React.ReactNode[] => {
		return nodes.map((collection) => {
			const toggleId = `collection-node:${collection.id}`;
			const hasChildren = collection.children.length > 0;
			const isExpanded = hasChildren && Boolean(sidebarGroupsOpen[toggleId]);
			const collectionPath = collectionPathById.get(collection.id) ?? collection.name;
			const cappedDepth = Math.min(depth, SIDEBAR_COLLECTION_INDENT_CAP);
			const ancestryPrefix = getCompressedSidebarCollectionPrefix(collectionPath, depth);
			const nestedBranchStyle = {
				['--sidebar-collection-branch-margin-left' as const]: depth + 1 <= SIDEBAR_COLLECTION_INDENT_CAP ? '10px' : '0px',
				['--sidebar-collection-branch-padding-left' as const]: depth + 1 <= SIDEBAR_COLLECTION_INDENT_CAP ? '6px' : '0px',
				['--sidebar-collection-branch-border-width' as const]: depth + 1 <= SIDEBAR_COLLECTION_INDENT_CAP ? '1px' : '0px',
			} as React.CSSProperties;
			return (
				<div key={collection.id} className="sidebar-collection-node">
					<div className="sidebar-collection-row" style={{ ['--sidebar-collection-depth' as const]: cappedDepth } as React.CSSProperties}>
						{hasChildren ? (
							<button
								type="button"
								className={`sidebar-collection-disclosure${isExpanded ? ' is-open' : ''}`}
								onClick={(event) => {
									const nextIsExpanded = !Boolean(sidebarGroupsOpen[toggleId]);
									setSidebarGroupsOpen((prev) => ({ ...prev, [toggleId]: nextIsExpanded }));
									if (nextIsExpanded) scrollExpandedCollectionNodeIntoView(event.currentTarget);
								}}
								aria-label={isExpanded ? 'Collapse collection' : 'Expand collection'}
							>
								<span className="sidebar-collection-disclosure-icon" aria-hidden="true" />
							</button>
						) : <span className="sidebar-collection-disclosure-spacer" aria-hidden="true" />}
						<button
							type="button"
							className={`sidebar-submenu-item sidebar-collection-item${activeCollectionId === collection.id ? ' is-active' : ''}${ancestryPrefix ? ' has-ancestry' : ''}`}
							onClick={() => {
								setSidebarView(filterSidebarView);
								setActiveCollectionId((current) => current === collection.id ? null : collection.id);
								if (isMobileViewport) closeMobileSidebar();
							}}
							title={collectionPath}
						>
							<span className={`sidebar-collection-item-copy${ancestryPrefix ? ' has-ancestry' : ''}`}>
								{ancestryPrefix ? (
									<OverflowMarqueeText
										value={ancestryPrefix}
										viewportClassName="sidebar-overflow-label-viewport sidebar-collection-line-viewport"
										trackClassName="sidebar-collection-item-prefix sidebar-overflow-label"
									/>
								) : null}
								<OverflowMarqueeText
									value={collection.name}
									viewportClassName="sidebar-overflow-label-viewport sidebar-collection-line-viewport"
									trackClassName="sidebar-collection-item-label sidebar-overflow-label"
								/>
							</span>
						</button>
					</div>
					{hasChildren ? (
						<div className={`sidebar-nested-submenu-shell${isExpanded ? ' is-open' : ''}`}>
							<div className="sidebar-nested-submenu sidebar-collection-children" style={nestedBranchStyle}>
								{renderCollectionSidebarNodes(collection.children, depth + 1)}
							</div>
						</div>
					) : null}
				</div>
			);
		});
	}, [activeCollectionId, closeMobileSidebar, collectionPathById, filterSidebarView, isMobileViewport, setSidebarView, sidebarGroupsOpen]);

	React.useEffect(() => {
		if (viewMode !== 'bubble') return;
		setSidebarGroupsOpen((prev) => ({
			...prev,
			workspaces: true,
			collections: false,
			labels: false,
			sorting: false,
		}));
		if (sidebarWorkspaces.length === 0 && !sidebarWorkspacesBusy) {
			void loadSidebarWorkspaces();
		}
	}, [loadSidebarWorkspaces, sidebarWorkspaces.length, sidebarWorkspacesBusy, viewMode]);

	React.useEffect(() => {
		if (typeof window === 'undefined') return;
		const mql = window.matchMedia('(pointer: coarse)');
		const onChange = () => setIsMobileViewport(mql.matches);
		onChange();
		// Safari < 14 uses addListener/removeListener
		if (typeof mql.addEventListener === 'function') {
			mql.addEventListener('change', onChange);
			return () => mql.removeEventListener('change', onChange);
		}
		mql.addListener(onChange);
		return () => mql.removeListener(onChange);
	}, []);

	React.useEffect(() => {
		// Keep mobile-only overlays consistent when resizing back to desktop.
		if (!isMobileViewport) {
			setIsMobileSidebarOpen(false);
			setIsMobileSearchOpen(false);
		}
	}, [isMobileViewport]);

	React.useEffect(() => {
		if (!isMobileViewport) return;
		if (!isMobileSearchOpen) return;
		if (isMobileSidebarOpen) {
			setIsMobileSearchOpen(false);
			return;
		}
		if (typeof window === 'undefined') return;
		let raf = 0;
		raf = requestAnimationFrame(() => {
			mobileSearchInputRef.current?.focus();
			mobileSearchInputRef.current?.select();
		});
		return () => cancelAnimationFrame(raf);
	}, [isMobileSearchOpen, isMobileSidebarOpen, isMobileViewport]);

	React.useEffect(() => {
		if (!isMobileViewport || !isMobileSearchOpen || typeof window === 'undefined') return;
		if (isOverlayHistoryState(window.history.state)) return;
		const current = getOverlaySnapshot();
		commitOverlaySnapshot(
			{
				...current,
				isMobileSearchOpen: true,
				isMobileSidebarOpen: false,
				isFabOpen: false,
			},
			'push'
		);
	}, [commitOverlaySnapshot, getOverlaySnapshot, isMobileSearchOpen, isMobileViewport]);

	React.useEffect(() => {
		if (!isMobileViewport || !isMobileSearchOpen || typeof window === 'undefined' || !window.visualViewport) {
			setMobileSearchViewportOffsetTop(0);
			return;
		}

		const viewport = window.visualViewport;
		let raf = 0;

		const syncViewportOffset = () => {
			cancelAnimationFrame(raf);
			raf = requestAnimationFrame(() => {
				const nextOffsetTop = Math.max(0, Math.round(Math.max(viewport.offsetTop, viewport.pageTop - window.scrollY)));
				setMobileSearchViewportOffsetTop((previous) => (Math.abs(previous - nextOffsetTop) <= 1 ? previous : nextOffsetTop));
			});
		};

		syncViewportOffset();
		viewport.addEventListener('resize', syncViewportOffset);
		viewport.addEventListener('scroll', syncViewportOffset);
		window.addEventListener('scroll', syncViewportOffset, { passive: true });

		return () => {
			cancelAnimationFrame(raf);
			viewport.removeEventListener('resize', syncViewportOffset);
			viewport.removeEventListener('scroll', syncViewportOffset);
			window.removeEventListener('scroll', syncViewportOffset);
			setMobileSearchViewportOffsetTop(0);
		};
	}, [isMobileSearchOpen, isMobileViewport]);

	React.useEffect(() => {
		// Desktop editor overlay offset:
		//
		// On mobile, editors must cover *everything* (including the header/search).
		// On desktop, the desired UX keeps the header and the "create" buttons visible,
		// so editor overlays should start below those controls.
		//
		// We compute an absolute pixel offset from the viewport top by measuring the
		// bottom edge of the sticky top-controls stack. This is written to a CSS variable and
		// consumed by the editor overlay styles.
		if (typeof window === 'undefined') return;
		if (isMobileViewport) return;

		const editorOverlayOpen = editorMode !== 'none' || Boolean(selectedNoteId);
		if (!editorOverlayOpen) {
			document.documentElement.style.removeProperty('--app-editor-top-offset');
			return;
		}

		let raf = 0;
		const compute = () => {
			cancelAnimationFrame(raf);
			raf = requestAnimationFrame(() => {
				const actions = topControlsRef.current;
				const header = headerRef.current;
				const headerBottom = header ? Math.round(header.getBoundingClientRect().bottom) : 0;
				let offset = headerBottom;
				if (actions) {
					const rect = actions.getBoundingClientRect();
					// If the actions row is offscreen (user scrolled far down), fall back to header.
					if (rect.bottom > headerBottom + 4) offset = Math.round(rect.bottom);
				}
				// Small breathing room between the buttons row and the editor overlay.
				offset = Math.max(0, offset + 8);
				document.documentElement.style.setProperty('--app-editor-top-offset', `${offset}px`);
			});
		};

		compute();
		window.addEventListener('resize', compute, { passive: true });
		window.addEventListener('scroll', compute, { passive: true });
		return () => {
			cancelAnimationFrame(raf);
			window.removeEventListener('resize', compute);
			window.removeEventListener('scroll', compute);
			document.documentElement.style.removeProperty('--app-editor-top-offset');
		};
	}, [editorMode, isMobileViewport, selectedNoteId]);

	React.useEffect(() => {
		// Expose current header height as a CSS variable so fixed overlays (editors,
		// mobile drawer) can sit below or above it reliably.
		if (typeof window === 'undefined') return;
		const header = headerRef.current;
		if (!header) return;
		let raf = 0;

		const setVar = () => {
			cancelAnimationFrame(raf);
			raf = requestAnimationFrame(() => {
				const height = Math.max(0, Math.round(header.getBoundingClientRect().height));
				document.documentElement.style.setProperty('--app-header-offset', `${height}px`);
			});
		};

		setVar();
		if (typeof (window as unknown as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver === 'function') {
			const ro = new ResizeObserver(() => setVar());
			ro.observe(header);
			return () => {
				cancelAnimationFrame(raf);
				ro.disconnect();
				document.documentElement.style.removeProperty('--app-header-offset');
			};
		}

		window.addEventListener('resize', setVar, { passive: true });
		return () => {
			cancelAnimationFrame(raf);
			window.removeEventListener('resize', setVar);
			document.documentElement.style.removeProperty('--app-header-offset');
		};
	}, [isMobileLandscape, isMobileViewport]);

	React.useEffect(() => {
		// In installed iOS PWAs the document shell can still rubber-band even when
		// the app root is meant to be the only scroll container. Mirror a root class
		// onto html/body so global CSS can fully lock the outer page.
		if (typeof document === 'undefined') return;
		const className = 'ios-standalone-pwa';
		const html = document.documentElement;
		const body = document.body;
		if (!isIosStandalonePwa) {
			html.classList.remove(className);
			body.classList.remove(className);
			return;
		}
		html.classList.add(className);
		body.classList.add(className);
		return () => {
			html.classList.remove(className);
			body.classList.remove(className);
		};
	}, [isIosStandalonePwa]);

	React.useEffect(() => {
		if (typeof document === 'undefined') return;
		const className = 'android-standalone-pwa';
		const html = document.documentElement;
		const body = document.body;
		if (!body) return;
		// Mirror the detection on both html/body so layout and overscroll CSS can key
		// off the same standalone-PWA flag without fighting React render timing.
		if (!isAndroidStandalonePwa) {
			html.classList.remove(className);
			body.classList.remove(className);
			return;
		}
		html.classList.add(className);
		body.classList.add(className);
		return () => {
			html.classList.remove(className);
			body.classList.remove(className);
		};
	}, [isAndroidStandalonePwa]);

	React.useEffect(() => {
		if (typeof document === 'undefined') return;
		const viewportMeta = document.querySelector('meta[name="viewport"]');
		if (!(viewportMeta instanceof HTMLMetaElement)) return;
		const defaultContent = 'width=device-width, initial-scale=1, viewport-fit=cover';
		// iOS Safari can preserve an accidental page zoom / text autosize state across
		// navigations, and Android installed PWAs need the stricter viewport content
		// immediately when React hydrates or the system chrome can reserve stale zoom
		// insets. Apply the locked viewport to both cases.
		const nextContent = (isAndroidStandalonePwa || detectIosSafariBrowser())
			? 'width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover'
			: defaultContent;
		viewportMeta.setAttribute('content', nextContent);
		return () => {
			viewportMeta.setAttribute('content', defaultContent);
		};
	}, [isAndroidStandalonePwa]);

	React.useEffect(() => {
		// iOS standalone PWAs still expose the native left-edge swipe-back gesture,
		// which can pop our overlay history and visually drag the app shell even when
		// the user meant to interact with the editor. Capture that edge gesture early
		// and cancel it once it resolves into a horizontal right-swipe.
		if (!isMobileViewport || typeof window === 'undefined') return;
		if (!detectIosStandaloneDisplayMode()) return;

		let tracking = false;
		let horizontalLocked = false;
		let startX = 0;
		let startY = 0;
		const MAX_START_X = 28;
		const MAX_DY = 24;
		const MIN_BLOCK_DX = 8;

		const onTouchStart = (event: TouchEvent) => {
			if (event.touches.length !== 1) {
				tracking = false;
				horizontalLocked = false;
				return;
			}
			const touch = event.touches[0];
			if (touch.clientX > MAX_START_X) {
				tracking = false;
				horizontalLocked = false;
				return;
			}
			startX = touch.clientX;
			startY = touch.clientY;
			tracking = true;
			horizontalLocked = false;
		};

		const onTouchMove = (event: TouchEvent) => {
			if (!tracking || event.touches.length !== 1) return;
			const touch = event.touches[0];
			const dx = touch.clientX - startX;
			const dy = touch.clientY - startY;

			if (!horizontalLocked && Math.abs(dy) > MAX_DY && Math.abs(dy) > Math.abs(dx)) {
				tracking = false;
				return;
			}

			if (dx > MIN_BLOCK_DX && Math.abs(dx) > Math.abs(dy)) {
				horizontalLocked = true;
			}

			if (horizontalLocked && event.cancelable) {
				event.preventDefault();
			}
		};

		const onTouchEnd = () => {
			tracking = false;
			horizontalLocked = false;
		};

		document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
		document.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
		document.addEventListener('touchend', onTouchEnd, { passive: true, capture: true });
		document.addEventListener('touchcancel', onTouchEnd, { passive: true, capture: true });
		return () => {
			document.removeEventListener('touchstart', onTouchStart, { capture: true });
			document.removeEventListener('touchmove', onTouchMove, { capture: true });
			document.removeEventListener('touchend', onTouchEnd, { capture: true });
			document.removeEventListener('touchcancel', onTouchEnd, { capture: true });
		};
	}, [isMobileViewport]);

	React.useEffect(() => {
		if (!isMobileViewport || typeof window === 'undefined') return;
		// Keep the edge-swipe listener mounted for the whole mobile session and consult
		// live refs inside the handlers. Fresh login performs several post-auth state
		// transitions (workspace, splash, editor restore), and a listener that only
		// attaches for one render can miss the first stable shell until another UI
		// change like a workspace switch or manual toggle retriggers the effect.

		let tracking = false;
		let horizontalLocked = false;
		let startX = 0;
		let startY = 0;
		let currentProgress = 0;
		let drawerWidth = 0;
		const MAX_DY = 28;
		const MIN_LOCK_DX = 6;
		const MAX_START_X = 36;

		const canTrackOpenGesture = (): boolean => {
			if (authStatusRef.current !== 'authed') return false;
			if (!gridReadyRef.current && !splashGoneRef.current) return false;
			if (editorModeRef.current !== 'none' || selectedNoteIdRef.current !== null) return false;
			if (isMobileSidebarOpenRef.current) return false;
			if (isFabOpenRef.current) return false;
			if (isEdgeSwipeBlockedByOverlayRef.current) return false;
			// The image viewer is a full-screen overlay stacked above everything via z-index,
			// not reflected in editorMode/selectedNoteId above — without this check, a
			// left-edge swipe used to navigate between images also satisfies this gesture's
			// own edge-start threshold, arming the drawer open underneath the viewer. It only
			// becomes visible once the viewer closes and its z-index stops hiding it.
			if (isNoteImageViewerHistoryState(window.history.state)) return false;
			return true;
		};

		const resetGesture = (): void => {
			tracking = false;
			horizontalLocked = false;
			currentProgress = 0;
			setIsMobileSidebarDragging(false);
			setMobileSidebarProgress(0);
		};

		const cancelGesture = (): void => {
			tracking = false;
			horizontalLocked = false;
			currentProgress = 0;
			setIsMobileSidebarDragging(false);
		};

		const onTouchStart = (event: TouchEvent) => {
			if (!canTrackOpenGesture()) {
				cancelGesture();
				return;
			}
			if (event.touches.length !== 1) return;
			const touch = event.touches[0];
			if (touch.clientX > MAX_START_X) return;
			// Windows that components open for themselves (encryption screens, Your theme's picker)
			// aren't in App's list above; a touch that starts in one belongs to it.
			const startedIn = event.target instanceof Element ? event.target : null;
			if (startedIn?.closest('[role="dialog"], [aria-modal="true"], [data-custom-theme-picker]')) return;
			const drawer = mobileSidebarRef.current;
			startX = touch.clientX;
			startY = touch.clientY;
			drawerWidth = drawer ? getMobileSidebarWidth(drawer) : Math.min(window.innerWidth * 0.86, 320);
			currentProgress = 0;
			tracking = true;
			horizontalLocked = false;
		};

		const onTouchMove = (event: TouchEvent) => {
			if (!tracking || event.touches.length !== 1) return;
			if (!canTrackOpenGesture()) {
				resetGesture();
				return;
			}
			const touch = event.touches[0];
			const dx = touch.clientX - startX;
			const dy = touch.clientY - startY;

			if (!horizontalLocked) {
				if (Math.abs(dy) > MAX_DY && Math.abs(dy) > Math.abs(dx)) {
					resetGesture();
					return;
				}
				if (dx <= 0) return;
				if (dx > MIN_LOCK_DX && Math.abs(dx) > Math.abs(dy) * 0.75) {
					horizontalLocked = true;
				} else {
					return;
				}
			}

			if (event.cancelable) event.preventDefault();
			currentProgress = clampMobileSidebarProgress(dx / drawerWidth);
			setIsMobileSidebarDragging(true);
			setMobileSidebarProgress(currentProgress);
		};

		const onTouchEnd = () => {
			if (!tracking) return;
			if (!canTrackOpenGesture()) {
				resetGesture();
				return;
			}
			const shouldOpen = horizontalLocked && currentProgress >= 0.3;
			tracking = false;
			horizontalLocked = false;
			setIsMobileSidebarDragging(false);
			if (shouldOpen) {
				openMobileSidebar();
				return;
			}
			setMobileSidebarProgress(0);
		};

		document.addEventListener('touchstart', onTouchStart, { passive: true });
		document.addEventListener('touchmove', onTouchMove, { passive: false });
		document.addEventListener('touchend', onTouchEnd, { passive: true });
		document.addEventListener('touchcancel', onTouchEnd, { passive: true });
		return () => {
			document.removeEventListener('touchstart', onTouchStart);
			document.removeEventListener('touchmove', onTouchMove);
			document.removeEventListener('touchend', onTouchEnd);
			document.removeEventListener('touchcancel', onTouchEnd);
		};
	}, [isMobileViewport, openMobileSidebar]);

	React.useEffect(() => {
		if (!isMobileViewport || !isMobileSidebarOpen || typeof window === 'undefined') return;
		const drawer = mobileSidebarRef.current;
		if (!drawer) return;

		let tracking = false;
		let horizontalLocked = false;
		let startX = 0;
		let startY = 0;
		let drawerWidth = 0;
		let currentProgress = 1;
		const MAX_DY = 32;
		const MIN_LOCK_DX = 6;

		const resetGesture = (): void => {
			tracking = false;
			horizontalLocked = false;
			currentProgress = 1;
			setIsMobileSidebarDragging(false);
			setMobileSidebarProgress(1);
		};

		const onTouchStart = (event: TouchEvent) => {
			if (event.touches.length !== 1) return;
			const touch = event.touches[0];
			startX = touch.clientX;
			startY = touch.clientY;
			drawerWidth = getMobileSidebarWidth(drawer);
			currentProgress = 1;
			tracking = true;
			horizontalLocked = false;
		};

		const onTouchMove = (event: TouchEvent) => {
			if (!tracking || event.touches.length !== 1) return;
			const touch = event.touches[0];
			const dx = touch.clientX - startX;
			const dy = touch.clientY - startY;

			if (!horizontalLocked) {
				if (Math.abs(dy) > MAX_DY && Math.abs(dy) > Math.abs(dx)) {
					resetGesture();
					return;
				}
				if (dx >= 0) return;
				if (Math.abs(dx) > MIN_LOCK_DX && Math.abs(dx) > Math.abs(dy) * 0.75) {
					horizontalLocked = true;
				} else {
					return;
				}
			}

			if (event.cancelable) event.preventDefault();
			currentProgress = clampMobileSidebarProgress(1 + (dx / drawerWidth));
			setIsMobileSidebarDragging(true);
			setMobileSidebarProgress(currentProgress);
		};

		const onTouchEnd = () => {
			if (!tracking) return;
			const shouldClose = horizontalLocked && currentProgress <= 0.72;
			tracking = false;
			horizontalLocked = false;
			setIsMobileSidebarDragging(false);
			if (shouldClose) {
				closeMobileSidebar();
				return;
			}
			setMobileSidebarProgress(1);
		};

		drawer.addEventListener('touchstart', onTouchStart, { passive: true });
		drawer.addEventListener('touchmove', onTouchMove, { passive: false });
		drawer.addEventListener('touchend', onTouchEnd, { passive: true });
		drawer.addEventListener('touchcancel', onTouchEnd, { passive: true });
		return () => {
			drawer.removeEventListener('touchstart', onTouchStart);
			drawer.removeEventListener('touchmove', onTouchMove);
			drawer.removeEventListener('touchend', onTouchEnd);
			drawer.removeEventListener('touchcancel', onTouchEnd);
		};
	}, [closeMobileSidebar, isMobileSidebarOpen, isMobileViewport]);

	React.useEffect(() => {
		// Mobile back button / swipe-back behavior:
		// - If we are on a state that was pushed by the overlay system, apply it.
		// - Otherwise, collapse to the base UI state.
		// - In standalone mode, require a second back press to exit (confirm dialog).
		if (!isMobileViewport || typeof window === 'undefined') return;
		const isStandalone = detectStandaloneDisplayMode();

		const ensureRootGuard = () => {
			if (!isStandalone) return;
			try {
				const guardState: OverlayHistoryState = {
					[OVERLAY_HISTORY_KEY]: true,
					snapshot: EMPTY_OVERLAY_SNAPSHOT,
					kind: 'root',
				};
				window.history.pushState(guardState, '');
			} catch {
				// ignore
			}
		};

		// Arm a root guard so the first back press stays inside the app.
		ensureRootGuard();

		const onPopState = (event: PopStateEvent) => {
			// Clear the rapid-tap guard so the next close gesture can navigate.
			isNavigatingBackRef.current = false;
			const state = event.state as unknown;

			// "Leave this view" under way (exitSpecialSidebarView): keep stepping back past the view's
			// own entries (and anything left on top of them) without drawing them, then land on the
			// first entry that isn't the view and make sure it shows the notes grid.
			const exiting = exitingSpecialViewRef.current;
			if (exiting) {
				const landing = isOverlayHistoryState(state) ? state : null;
				const stillInView = landing
					? landing.kind !== 'root' && landing.snapshot.sidebarView !== 'notes' && !landing.snapshot.selectedNoteId
					: isMobileDismissLayerHistoryState(state) || isNoteImageViewerHistoryState(state) || isNotePdfViewerHistoryState(state) || isNoteEditorMediaDockHistoryState(state) || isNoteImageUploadHistoryState(state);
				if (stillInView && exiting.steps < 8) {
					exiting.steps += 1;
					isNavigatingBackRef.current = true;
					window.history.back();
					return;
				}
				exitingSpecialViewRef.current = null;
				exitBackPressRef.current.count = 0;
				if (landing) {
					const gridSnapshot: OverlaySnapshot = {
						...landing.snapshot,
						sidebarView: 'notes',
						isMobileSearchOpen: false,
						isMobileSidebarOpen: false,
						isFabOpen: false,
					};
					try {
						window.history.replaceState({ ...landing, snapshot: gridSnapshot } satisfies OverlayHistoryState, '');
					} catch { /* ignore */ }
					recordHistoryNote(`Exit view: landed ${describeHistoryEntry(landing)} after ${exiting.steps + 1} step(s)`);
					applyOverlaySnapshot(gridSnapshot);
					return;
				}
				// Stepped off the bottom of the app's own history: the view was the first thing on it
				// (a restored session, say). Stay in the app, on the grid, rather than asking to exit.
				recordHistoryNote('Exit view: ran out of app history, staying on the grid');
				applyOverlaySnapshot(EMPTY_OVERLAY_SNAPSHOT);
				ensureRootGuard();
				return;
			}

			const hadActiveOverlay = hasOverlaySnapshotContent(currentOverlaySnapshotRef.current);
			if (isOverlayHistoryState(state)) {
				// On coarse-pointer (mobile/touchscreen) devices, NoteCardMoreMenu pushes
				// a {__moreMenu} dismiss-layer entry. When a terminal action like "Move to
				// Trash" is triggered, the menu unmounts and its cleanup calls history.back(),
				// which pops {__moreMenu} and fires this popstate with the editor's overlay
				// entry. If the note was just trashed, applying that snapshot would reopen the
				// editor. Guard against this: skip restoring a note that is already trashed.
				// Same hazard, same fix, for leaving a shared note from inside its own editor:
				// the collaborator modal's own close pops one history entry too, landing back
				// on the editor's stale snapshot for the note just left.
				const restoredNoteId = state.snapshot.selectedNoteId;
				if (restoredNoteId) {
					const restoredDoc = managerRef.current.getDoc(restoredNoteId);
					const wasJustLeft = recentlyLeftSharedNoteIdsRef.current.has(restoredNoteId);
					if (wasJustLeft || restoredDoc?.getMap<any>('metadata').get('trashed') === true) {
						const gridSnapshot: OverlaySnapshot = {
							...state.snapshot,
							selectedNoteId: null,
							editorMode: 'none',
						};
						// Replace the stale overlay entry so forward/back navigation stays clean.
						try {
							window.history.replaceState(
								{ [OVERLAY_HISTORY_KEY]: true, snapshot: gridSnapshot, kind: 'overlay' } satisfies OverlayHistoryState,
								''
							);
						} catch { /* ignore */ }
						applyOverlaySnapshot(gridSnapshot);
						return;
					}
				}
				// Maintain the note-link forward stack so the Forward button stays accurate
				// even when the user uses the system back button (Android) or the in-app
				// ← Back button (iOS) rather than our explicit nav controls.
				const restoredHistory = state.snapshot.noteNavHistory ?? [];
				const currentHistory = currentOverlaySnapshotRef.current.noteNavHistory ?? [];
				if (restoredHistory.length < currentHistory.length) {
					if (restoredHistory.length > 0) {
						// Going back within note chain — push the note we're leaving to the front of the forward stack.
						const poppedNoteId = currentHistory[currentHistory.length - 1];
						setNoteNavForwardStack((prev) => [poppedNoteId, ...prev]);
						noteNavForwardStackRef.current = [poppedNoteId, ...noteNavForwardStackRef.current];
					} else {
						// Editor closing (restored to empty/grid state) — clear forward stack.
						setNoteNavForwardStack([]);
						noteNavForwardStackRef.current = [];
					}
				} else if (restoredHistory.length > currentHistory.length && noteNavForwardStackRef.current.length > 0) {
					// Going forward in note chain (via history.forward()) — pop from forward stack.
					setNoteNavForwardStack((prev) => prev.slice(1));
					noteNavForwardStackRef.current = noteNavForwardStackRef.current.slice(1);
				}
				applyOverlaySnapshot(state.snapshot);
				return;
			}
			if (isNoteImageViewerHistoryState(state) || isNotePdfViewerHistoryState(state) || isNoteEditorMediaDockHistoryState(state) || isNoteImageUploadHistoryState(state)) {
				return;
			}
			// Closing a card-action modal (reminder, collection, labels, color picker, ⋮ menu,
			// chip overlay) calls history.back() and can land on an orphaned dismiss-layer entry
			// pushed by a preceding modal (e.g. __moreMenu left behind when reminder opened).
			// These are still in-app states — do not collapse the UI or trigger the exit guard.
			if (isMobileDismissLayerHistoryState(state)) {
				exitBackPressRef.current.count = 0;
				// Edge case: if the sidebar was closed via history.back() and we land here
				// (e.g. __moreMenu orphaned by banner/color picker opened via ⋮ menu),
				// the popstate would normally not apply an overlay snapshot and
				// isMobileSidebarOpen stays stuck true, blocking the FAB indefinitely.
				// Detect this and close the sidebar explicitly.
				const currentSnapshot = currentOverlaySnapshotRef.current;
				if (currentSnapshot.isMobileSidebarOpen) {
					applyOverlaySnapshot({ ...currentSnapshot, isMobileSidebarOpen: false, isFabOpen: false });
				}
				return;
			}

			// Arrived from outside — a share QR, an invite link, a deep link — and the share screen
			// is what's on display. Back means "I'm done with this, take me into the app", not
			// "quit". Without this the share screen isn't part of the overlay history at all, so
			// the first back press fell straight through to the exit guard and asked someone who
			// had just scanned a QR code whether they wanted to leave.
			if (externalRouteRef.current) {
				exitBackPressRef.current.count = 0;
				handleExitExternalRouteRef.current();
				ensureRootGuard();
				return;
			}
			// If we popped to a non-overlay history entry, collapse to base.
			applyOverlaySnapshot(EMPTY_OVERLAY_SNAPSHOT);
			if (hadActiveOverlay) {
				exitBackPressRef.current.count = 0;
				return;
			}
			if (!isStandalone) return;

			const now = Date.now();
			const thresholdMs = 1500;
			const ref = exitBackPressRef.current;
			if (now - ref.lastAt > thresholdMs) ref.count = 0;
			ref.lastAt = now;
			ref.count += 1;

			if (ref.count === 1) {
				window.alert('Press back again to exit');
				ensureRootGuard();
				return;
			}

			if (ref.count >= 2) {
				ref.count = 0;
				const ok = window.confirm('Exit the app?');
				if (ok) {
					window.history.back();
					return;
				}
			}

			ensureRootGuard();
		};
		window.addEventListener('popstate', onPopState);
		return () => {
			window.removeEventListener('popstate', onPopState);
		};
	}, [applyOverlaySnapshot, isMobileViewport]);

	React.useEffect(() => {
		// Keep card max-height token in sync with responsive desktop/mobile defaults.
		const root = document.documentElement;
		root.style.setProperty('--note-card-max-height', `${maxCardHeightPx}px`);
		return () => {
			root.style.removeProperty('--note-card-max-height');
		};
	}, [maxCardHeightPx]);

	React.useEffect(() => {
		const root = document.documentElement;
		root.style.setProperty('--note-card-font-scale', String(clampFontScale(noteCardFontScalePref)));
		root.style.setProperty('--note-editor-font-scale', String(clampFontScale(noteEditorFontScalePref)));
		return () => {
			root.style.removeProperty('--note-card-font-scale');
			root.style.removeProperty('--note-editor-font-scale');
		};
	}, [noteCardFontScalePref, noteEditorFontScalePref]);

	// Lock html/body scroll (and preserve scroll position) while any editor overlay is open.
	// Body-only overflow was insufficient on desktop: the document/html scrollbar stayed
	// live and wheel events could still scroll the note grid behind the editor.
	useBodyScrollLock(isEditorOverlayOpen, { disableTouchAction: false });

	const onSaveText = React.useCallback(
		async (args: { title: string; body: string; richContent: import('@tiptap/core').JSONContent; previewLinks: string[] }) => {
			if (!canEditActiveWorkspace) {
				showBriefDialog(t('share.roleViewer'));
				closeCreateEditor();
				return;
			}
			// Empty note guard:
			// It's possible to create a new note and hit save without typing anything.
			// In that case we do NOT create a note ID, do NOT create a Yjs doc, and do
			// NOT add anything to the registry — the note is discarded entirely.
			const titleTrimmed = args.title.trim();
			const bodyTrimmed = args.body.trim();
			if (titleTrimmed.length === 0 && bodyTrimmed.length === 0) {
				showBriefDialog('empty note discarded');
				closeCreateEditor();
				return;
			}

			// All note creation goes through the canonical noteModel factory functions.
			const id = makeNoteId('text-note');
			const doc = await manager.getDocWithSync(id);
			initTextNoteDoc(doc, args.title, args.body, args.richContent, args.previewLinks);
			setNoteCreatedBy(doc, authUserId);
			await manager.createNote(id, args.title);
			// Branch: after create/save, close the new-note editor and return to grid.
			// We intentionally do NOT auto-open the saved note editor here.
			closeCreateEditor();
		},
		[canEditActiveWorkspace, closeCreateEditor, manager, showBriefDialog, t]
	);

	const onSaveChecklist = React.useCallback(
		async (args: { title: string; items: Array<ChecklistItem & { richContent: import('@tiptap/core').JSONContent }>; previewLinks: string[] }) => {
			if (!canEditActiveWorkspace) {
				showBriefDialog(t('share.roleViewer'));
				closeCreateEditor();
				return;
			}
			// Checklist save cleanup:
			// - Remove blank rows before persisting (both active + completed).
			// - If the checklist is truly empty (no title AND no row text), discard it
			//   without creating a Yjs doc or registry entry.
			const cleanedItems = args.items
				.map((item) => ({ ...item, text: String(item.text ?? '') }))
				.filter((item) => item.text.trim().length > 0);
			const titleTrimmed = args.title.trim();
			if (titleTrimmed.length === 0 && cleanedItems.length === 0) {
				showBriefDialog('empty checklist discarded');
				closeCreateEditor();
				return;
			}

			// All note creation goes through the canonical noteModel factory functions.
			const id = makeNoteId('checklist-note');
			const doc = await manager.getDocWithSync(id);
			initChecklistNoteDoc(doc, args.title, cleanedItems, args.previewLinks);
			setNoteCreatedBy(doc, authUserId);
			await manager.createNote(id, args.title);
			// Branch: after create/save, close the new-checklist editor and return to grid.
			// We intentionally do NOT auto-open the saved note editor here.
			closeCreateEditor();
		},
		[canEditActiveWorkspace, closeCreateEditor, manager, showBriefDialog, t]
	);

	/**
	 * A trash that is waiting on the owner saying yes, because it will end a collaboration.
	 *
	 * Held as state rather than resolved inline so the dialog renders from App's top level and is
	 * never a child of the more-menu - no orphaned `__moreMenu` history entry to consume, and
	 * none of the `closeForChildOverlay` complications that nesting brings.
	 */
	const [pendingSharedTrash, setPendingSharedTrash] = React.useState<
		{ noteId: string; docId: string; collaboratorIds: string[]; names: string[] } | null
	>(null);
	const [sharedTrashBusy, setSharedTrashBusy] = React.useState(false);
	// Read at call time: the confirm handler is created once and must not close over a stale
	// pending trash, a stale busy flag, or an older copy of onDeleteSelectedNote.
	const pendingSharedTrashRef = React.useRef(pendingSharedTrash);
	pendingSharedTrashRef.current = pendingSharedTrash;
	const sharedTrashBusyRef = React.useRef(sharedTrashBusy);
	sharedTrashBusyRef.current = sharedTrashBusy;

	const onDeleteSelectedNote = React.useCallback(
		// sharesHandled: the owner already said yes and the shares are revoked. Skips the check so a
		// cache that hasn't caught up yet can't ask them the same question twice.
		async (noteId: string, opts?: { sharesHandled?: boolean }) => {
			const placement = sharedPlacements.find((item) => item.aliasId === noteId);
			if ((placement && placement.role === 'VIEWER') || (!placement && !canEditActiveWorkspace)) {
				showBriefDialog(t('share.roleViewer'));
				return;
			}
			if (placement) {
				// A shared note isn't yours to trash. manager.trashNote() writes trashed:true
				// into the note's own Yjs metadata — which for an alias is the OWNER's
				// document, so an editor-role recipient hitting delete here put the note in
				// the owner's trash (and everyone else's), while staying listed as a
				// collaborator on it. The grid's more menu has always routed a shared note's
				// "Move to trash" to leaving it instead (see leaveSharedNoteFromMenu); the
				// editor just never got the same treatment.
				leaveSharedNoteFromMenu(noteId, placement.roomId);
				return;
			}
			/**
			 * Trashing a note you have SHARED ends the collaboration, so ask first.
			 *
			 * Reversible for you, final for them - that asymmetry is the whole reason this needs
			 * approval rather than just happening. A failed lookup does not block the trash: this
			 * is a courtesy gate, and a note you cannot delete because the network hiccuped would
			 * be a worse bug than a share revoked without the warning.
			 */
			// From the device's cached share list, not a server round trip: that wait was the
			// seconds between "Move to trash" and the card going. See trashShareGate.ts.
			const docIdForShares = manager.resolveRoomName(noteId);
			const shares = opts?.sharesHandled
				? { collaboratorIds: [], names: [] }
				: await lookupSharesBeforeTrash(authUserId, docIdForShares);
			if (shares.collaboratorIds.length > 0) {
				setPendingSharedTrash({ noteId, docId: docIdForShares, ...shares });
				return;
			}

			/**
			 * Trashing is attention paid, so whatever was marked on this note stops being news.
			 *
			 * Exactly the reasoning that already applies to opening one - you have made a decision
			 * about this note. Doing it here rather than only on restore also keeps a stale entry
			 * out of localStorage for however long the note sits in the trash.
			 */
			setPendingNoteChanges((state) => resolveNoteChange(state, noteId));

			// Soft-delete: mark as trashed in the Yjs metadata. The note stays
			// in the registry and order arrays but is hidden from the main grid.
			// Server-side cleanup permanently removes it after deleteAfterDays.
			await manager.trashNote(noteId);
			if (authWorkspaceId) {
				persistNoteReminderState({
					docId: manager.resolveRoomName(noteId),
					noteId,
					workspaceId: authWorkspaceId,
					reminderAt: null,
				});
			}
			if (selectedNoteIdRef.current === noteId) {
				// The editor is open on this note — use the full close path so the
				// mobile history entry is popped and all overlay state is cleared.
				await closeNoteEditor();
			}
		},
		[authUserId, authWorkspaceId, canEditActiveWorkspace, closeNoteEditor, leaveSharedNoteFromMenu, manager, persistNoteReminderState, sharedPlacements, showBriefDialog, t]
	);
	const setNoteArchived = useNoteArchiving({
		manager,
		canEditWorkspace: canEditActiveWorkspace,
		showMessage: showBriefDialog,
		onArchived: async (noteId) => {
			// You've dealt with this note, so whatever was marked on it stops being news. Same as trashing.
			setPendingNoteChanges((state) => resolveNoteChange(state, noteId));
			if (selectedNoteIdRef.current === noteId) await closeNoteEditor();
		},
	});
	const onDeleteSelectedNoteRef = React.useRef(onDeleteSelectedNote);
	onDeleteSelectedNoteRef.current = onDeleteSelectedNote;

	/**
	 * The owner said yes: end the collaboration, then trash the note.
	 *
	 * Revoking FIRST is the important half. The other order leaves a trashed note with live
	 * collaborators attached - invisible to everyone, and the exact opposite of the intent being
	 * expressed. If a revoke fails the whole thing stops and says so: a partial revoke is at least
	 * visible and fixable, whereas a trashed note somebody else can still open is neither.
	 *
	 * The trash itself goes back through `onDeleteSelectedNote` rather than being repeated here.
	 * By then the shares are gone, so it takes the ordinary path - and the reminder cleanup and
	 * editor-close tail stay in one place instead of being copied into a second trash route that
	 * would drift. Two near-identical paths doing almost the same thing is a documented way to
	 * lose an afternoon in this codebase.
	 */
	const confirmSharedTrash = React.useCallback(async () => {
		const pending = pendingSharedTrashRef.current;
		if (!pending || sharedTrashBusyRef.current) return;
		setSharedTrashBusy(true);
		try {
			for (const collaboratorId of pending.collaboratorIds) {
				await revokeNoteShareCollaborator(collaboratorId);
			}
		} catch {
			setSharedTrashBusy(false);
			showBriefDialog(t('share.trashRevokeFailed'));
			return;
		}
		/**
		 * Refresh THIS device's own idea of who can see the note.
		 *
		 * Revoking on the server does not tell the client anything. The collaborator chip and the
		 * collaborator modal both read a cached snapshot, so without this the owner's own note went
		 * on listing people who no longer had access - reported after restoring from trash, where
		 * the card came back still naming its ex-collaborator.
		 *
		 * Best-effort on purpose: the access IS gone, and failing to refresh a cache must not make
		 * it look as though the revoke failed. The next visible-notes sync corrects it anyway.
		 */
		if (authUserId) {
			await syncNoteShareCollaborators(authUserId, pending.docId, { suppressError: true })
				.catch(() => undefined);
		}
		setPendingSharedTrash(null);
		setSharedTrashBusy(false);
		await onDeleteSelectedNoteRef.current(pending.noteId, { sharesHandled: true });
	}, [authUserId, showBriefDialog, t]);

	// Select mode and the batch actions behind its bar. The orchestration lives in
	// core/noteBatchActions.ts; this only hands it the one-note paths App already owns.
	const noteSelection = useNoteSelection(`${authWorkspaceId ?? ''}|${sidebarView}|${viewMode}`);
	const [batchProgress, setBatchProgress] = React.useState<BatchProgress | null>(null);
	/**
	 * Notes a batch is taking out of this view, hidden all at once so the grid moves ONCE.
	 *
	 * Kept after the batch finishes, not cleared, and that is deliberate: a note this device never
	 * had a copy of is drawn from its cached snapshot until the server's copy arrives, and that
	 * snapshot still says "not trashed". Clearing the set the moment the writes finished would put
	 * those cards back on screen for however long the sync takes. It empties when the view or the
	 * workspace changes, by which point every write has long since landed or been re-applied.
	 */
	const batchLeavingScope = `${authWorkspaceId ?? ''}|${sidebarView}`;
	const [batchLeaving, setBatchLeaving] = React.useState<{ scope: string; ids: ReadonlySet<string> }>({ scope: '', ids: new Set() });
	const batchLeavingIds = batchLeaving.scope === batchLeavingScope ? batchLeaving.ids : undefined;
	const batchDepsRef = React.useRef<NoteBatchDeps | null>(null);
	batchDepsRef.current = {
		lookupShares: (noteId) => lookupSharesBeforeTrash(authUserId, manager.resolveRoomName(noteId)),
		sharedPlacementFor: (noteId) => {
			const placement = sharedPlacements.find((item) => item.aliasId === noteId);
			return placement ? { roomId: placement.roomId } : null;
		},
		trashOne: (noteId) => onDeleteSelectedNoteRef.current(noteId, { sharesHandled: true }),
		leaveSharedOne: (noteId, roomId) => { leaveSharedNoteFromMenu(noteId, roomId, { alreadyAsked: true }); },
		revokeCollaborator: revokeNoteShareCollaborator,
		setArchivedOne: async (noteId, archived) => {
			await manager.setNoteArchived(noteId, archived);
			if (archived) setPendingNoteChanges((state) => resolveNoteChange(state, noteId));
		},
		restoreOne: (noteId) => manager.restoreNote(noteId),
		deleteForeverOne: async (noteId) => {
			await manager.permanentlyDeleteNote(noteId);
			await deleteNoteDocumentOnServer({ userId: authUserId, workspaceId: authWorkspaceId, noteId });
		},
		confirm: (message) => typeof window === 'undefined' || window.confirm(message),
		showMessage: showBriefDialog,
		t,
		onProgress: setBatchProgress,
		onBegin: (noteIds) => setBatchLeaving((current) => ({
			scope: batchLeavingScope,
			ids: new Set([...(current.scope === batchLeavingScope ? current.ids : []), ...noteIds]),
		})),
		onSettled: (failedIds) => {
			if (failedIds.length === 0) return;
			// These didn't go, so they come back where they were.
			setBatchLeaving((current) => {
				const ids = new Set(current.ids);
				for (const id of failedIds) ids.delete(id);
				return { scope: current.scope, ids };
			});
		},
	};
	const runNoteBatch = React.useCallback(async (
		kind: 'trash' | 'trashAll' | 'archive' | 'unarchive' | 'restore' | 'deleteForever',
		noteIds: readonly string[],
	) => {
		const deps = batchDepsRef.current;
		if (!deps || noteIds.length === 0) return;
		if (!canEditActiveWorkspace) {
			showBriefDialog(t('share.roleViewer'));
			return;
		}
		// Notes shared WITH you aren't yours to restore or destroy: their trashed flag is the owner's.
		const ownIds = noteIds.filter(canArchiveNote);
		let done = 0;
		if (kind === 'trash' || kind === 'trashAll') done = await trashNotes(noteIds, deps, { confirmAll: kind === 'trashAll' });
		else if (kind === 'archive' || kind === 'unarchive') done = await setNotesArchived(noteIds, kind === 'archive', deps);
		else if (kind === 'restore') done = await restoreNotes(ownIds, deps);
		else done = await deleteNotesForever(ownIds, deps);
		if (done > 0) noteSelection.exit();
	}, [canEditActiveWorkspace, noteSelection, showBriefDialog, t]);
	const noteSelectionScope: NoteSelectionScope = sidebarView === 'trash' ? 'trash' : sidebarView === 'archive' ? 'archive' : 'notes';
	const noteSelectionAvailable = viewMode !== 'bubble' && viewMode !== 'inbox'
		&& (sidebarView === 'notes' || sidebarView === 'archive' || sidebarView === 'trash');

	/**
	 * "Meshuga, Claude and 4 others will lose access to this note immediately."
	 *
	 * Named up to three and counted after that, which is the same shape the change chips use - a
	 * dialog that lists twenty names comma-separated is unreadable, and one that lists none is
	 * asking the owner to approve something they cannot see. Three is enough to recognise who this
	 * is about.
	 *
	 * Falls back to a bare count when no names resolved at all: a collaborator whose profile has
	 * not loaded is still losing access, and saying nothing about them would be worse than saying
	 * "4 collaborators".
	 */
	const sharedTrashWhoLine = React.useMemo(() => {
		const total = pendingSharedTrash?.collaboratorIds.length ?? 0;
		const names = pendingSharedTrash?.names ?? [];
		if (names.length === 0) {
			return t('share.trashSharedWhoCount').replace('{count}', String(total));
		}
		const shown = names.slice(0, MAX_TRASH_DIALOG_NAMES);
		// The overflow counts everybody not named, including collaborators whose name never
		// resolved - otherwise the sentence would quietly under-report how many people it affects.
		const remaining = total - shown.length;
		const who = remaining > 0
			? t('share.trashSharedWhoOverflow')
				.replace('{names}', shown.join(', '))
				.replace('{count}', String(remaining))
			: shown.join(', ');
		return t('share.trashSharedWho').replace('{names}', who);
	}, [pendingSharedTrash, t]);

	const cancelSharedTrash = React.useCallback(() => {
		if (sharedTrashBusyRef.current) return;
		setPendingSharedTrash(null);
	}, []);

	const closeMoveNoteModal = React.useCallback(() => {
		if (moveNoteBusy) return;
		setMoveNoteModalState(null);
		setMoveNoteError(null);
	}, [moveNoteBusy]);

	const openMoveNoteModal = React.useCallback((noteId: string, title?: string) => {
		if (authStatus !== 'authed' || !authWorkspaceId) {
			return;
		}
		setMoveNoteError(null);
		setMoveNoteModalState({ noteId, title: String(title || '').trim() });
	}, [authStatus, authWorkspaceId]);

	const handleCreateQuickReminder = React.useCallback(async (value: { title: string; reminderAt: string }) => {
		if (!canEditActiveWorkspace || !authWorkspaceId) {
			showBriefDialog(t('share.roleViewer'));
			replaceActiveOverlaySnapshot({
				...getOverlaySnapshot(),
				isFabOpen: false,
			});
			setIsQuickReminderOpen(false);
			return;
		}
		const title = value.title.trim();
		if (!title || !value.reminderAt) return;
		try {
			const noteId = makeNoteId('text-note');
			const docId = manager.resolveRoomName(noteId);
			const doc = await manager.getDocWithSync(noteId);
			initTextNoteDoc(doc, title, '', undefined, []);
			setNoteCreatedBy(doc, authUserId);
			assignNoteBannerFile(doc, 'reminder.svg');
			if (sidebarView === 'notes' && activeCollectionId) {
				assignNoteToCollection(doc, activeCollectionId);
			}
			await manager.createNote(noteId, title);
			persistNoteReminderState({
				docId,
				noteId,
				workspaceId: authWorkspaceId,
				reminderAt: value.reminderAt,
				noteTitle: title,
			});
			replaceActiveOverlaySnapshot({
				...getOverlaySnapshot(),
				isFabOpen: false,
			});
			setSidebarView('notes');
			if (typeof window !== 'undefined') {
				suppressWorkspaceScrollPersistUntilRef.current = Date.now() + 400;
				writeWorkspaceRenderSnapshotScroll(authWorkspaceId, activeGridViewMode, 0);
				window.requestAnimationFrame(() => {
					window.scrollTo({ left: 0, top: 0, behavior: 'auto' });
				});
			}
			setIsQuickReminderOpen(false);
		} catch {
			showBriefDialog('failed to save note');
		}
	}, [activeCollectionId, activeGridViewMode, authWorkspaceId, canEditActiveWorkspace, getOverlaySnapshot, manager, persistNoteReminderState, replaceActiveOverlaySnapshot, showBriefDialog, sidebarView, t]);

	const handleMoveNoteToWorkspace = React.useCallback(async (targetWorkspaceId: string) => {
		if (!moveNoteModalState || !authWorkspaceId) return;
		const noteId = moveNoteModalState.noteId;
		const noteTitle = moveNoteModalState.title;
		const sourceDocId = `${authWorkspaceId}:${noteId}`;
		const targetDocId = `${targetWorkspaceId}:${noteId}`;
		const browserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
		const shouldQueueImmediately = authOfflineMode || browserOffline;
		let shouldShowQueuedMessage = shouldQueueImmediately;
		const moveDebugTrace = beginMoveDebugTrace({
			noteId,
			sourceWorkspaceId: authWorkspaceId,
			targetWorkspaceId,
		});
		const moveDebugTraceId = moveDebugTrace?.traceId ?? null;
		logMoveDebugClient(moveDebugTraceId, 'move-start', {
			noteId,
			sourceDocId,
			targetDocId,
			shouldQueueImmediately,
			authOfflineMode,
			browserOffline,
		});
		const refreshMovedNoteRemoteState = async (): Promise<void> => {
			await Promise.allSettled([
				refreshRemoteNoteImages(targetDocId, { force: true }),
				refreshRemoteNoteDocuments(targetDocId, { userId: authUserId, force: true }),
			]);
		};
		setMoveNoteBusy(true);
		setMoveNoteError(null);
		try {
			if (!shouldQueueImmediately && authUserId) {
				removePendingNoteMove(authUserId, noteId);
			}
			const metadataMapping = await manager.moveNoteToWorkspaceLocally(noteId, targetWorkspaceId, {
				sourceWorkspaceId: authWorkspaceId,
				title: noteTitle,
			});
			logMoveDebugClient(moveDebugTraceId, 'local-move-complete', {
				noteId,
				targetDocId,
				collectionPairCount: metadataMapping.collectionIdPairs.length,
				labelPairCount: metadataMapping.labelIdPairs.length,
			});
			removeManualRoomAlias(noteId);
			// Keep docId-keyed local caches aligned with the optimistic move so chips,
			// previews, and attachment panels stay populated before the server round-trip.
			await Promise.allSettled([
				moveLocalNoteMedia(sourceDocId, targetDocId, authUserId),
				moveLocalNoteLinks(sourceDocId, targetDocId, authUserId),
				moveLocalNoteDocuments(sourceDocId, targetDocId, authUserId),
				Promise.resolve().then(() => moveUserNotePinPreference(sourceDocId, targetDocId, authUserId)),
				Promise.resolve().then(() => moveNoteOrderSnapshotEntry(authWorkspaceId, targetWorkspaceId, noteId)),
				authUserId ? Promise.resolve().then(() => moveCachedReminderStates({ userId: authUserId, noteId, sourceWorkspaceId: authWorkspaceId, targetWorkspaceId })) : Promise.resolve(),
				authUserId ? moveCachedNoteShareCollaborators(authUserId, sourceDocId, targetDocId) : Promise.resolve(),
			]);
			setSelectedNoteId((current) => current === noteId ? null : current);
			setOpenDocId((current) => {
				if (current !== noteId) return current;
				setOpenDoc(null);
				return null;
			});
			if (shouldQueueImmediately && authUserId) {
				logMoveDebugClient(moveDebugTraceId, 'move-queued-offline', {
					noteId,
					targetDocId,
				});
				queuePendingNoteMove({
					userId: authUserId,
					noteId,
					sourceWorkspaceId: authWorkspaceId,
					targetWorkspaceId,
					title: noteTitle,
					metadataMapping,
				});
			}
			if (!shouldQueueImmediately) {
				try {
					await moveNoteToWorkspace(noteId, targetWorkspaceId, authWorkspaceId, metadataMapping, moveDebugTraceId);
					await refreshMovedNoteRemoteState();
					logMoveDebugClient(moveDebugTraceId, 'server-move-success', {
						noteId,
						targetDocId,
					});
					if (authUserId) {
						removePendingNoteMove(authUserId, noteId);
					}
					shouldShowQueuedMessage = false;
				} catch (error) {
					const message = error instanceof Error ? error.message : '';
					const status = typeof (error as { status?: unknown } | null | undefined)?.status === 'number'
						? (error as { status: number }).status
						: null;
					const isNetworkFailure = /failed to fetch|networkerror|load failed/i.test(message);
					logMoveDebugClient(moveDebugTraceId, 'server-move-error', {
						noteId,
						targetDocId,
						status,
						message,
						isNetworkFailure,
					});
					if (isNetworkFailure || status == null || status >= 500) {
						// Keep the local move and persisted queue when the server response is
						// ambiguous. The move may have already committed remotely.
						logMoveDebugClient(moveDebugTraceId, 'move-queued-ambiguous', {
							noteId,
							targetDocId,
							status,
						});
						if (authUserId) {
							queuePendingNoteMove({
								userId: authUserId,
								noteId,
								sourceWorkspaceId: authWorkspaceId,
								targetWorkspaceId,
								title: noteTitle,
								metadataMapping,
							});
						}
						shouldShowQueuedMessage = true;
					} else {
						logMoveDebugClient(moveDebugTraceId, 'rollback-start', {
							noteId,
							targetDocId,
							status,
						});
						await manager.moveNoteToWorkspaceLocally(noteId, authWorkspaceId, {
							sourceWorkspaceId: targetWorkspaceId,
							title: noteTitle,
						});
						await Promise.allSettled([
							moveLocalNoteMedia(targetDocId, sourceDocId, authUserId),
							moveLocalNoteLinks(targetDocId, sourceDocId, authUserId),
							moveLocalNoteDocuments(targetDocId, sourceDocId, authUserId),
							Promise.resolve().then(() => moveUserNotePinPreference(targetDocId, sourceDocId, authUserId)),
							Promise.resolve().then(() => moveNoteOrderSnapshotEntry(targetWorkspaceId, authWorkspaceId, noteId)),
							authUserId ? Promise.resolve().then(() => moveCachedReminderStates({ userId: authUserId, noteId, sourceWorkspaceId: targetWorkspaceId, targetWorkspaceId: authWorkspaceId })) : Promise.resolve(),
							authUserId ? moveCachedNoteShareCollaborators(authUserId, targetDocId, sourceDocId) : Promise.resolve(),
						]);
						if (authUserId) {
							removePendingNoteMove(authUserId, noteId);
						}
						logMoveDebugClient(moveDebugTraceId, 'rollback-complete', {
							noteId,
							targetDocId,
							status,
						});
						throw error;
					}
				}
			}
			if (!shouldShowQueuedMessage) {
				await refreshNoteShareStateRef.current().catch(() => undefined);
			}
			// Refresh the sidebar collaborator list so collaborators that moved with the
			// note appear (or disappear) in the current workspace without requiring a
			// manual workspace switch to trigger loadWorkspaceCollaborators.
			bumpCollaborationRefreshToken();
			setMoveNoteModalState(null);
			showBriefDialog(t(shouldShowQueuedMessage ? 'workspace.moveNoteQueued' : 'workspace.moveNoteSuccess'));
		} catch (error) {
			setMoveNoteError(error instanceof Error ? error.message : t('workspace.moveNoteFailed'));
		} finally {
			setMoveNoteBusy(false);
		}
	}, [authOfflineMode, authUserId, authWorkspaceId, bumpCollaborationRefreshToken, manager, moveNoteModalState, removeManualRoomAlias, showBriefDialog, t]);

	// An encrypted workspace's trash can't be listed by the server (it can't read which notes are
	// trashed, and /api/trash/empty refuses), so this device lists it from its own copies. The rest is
	// the same as for any workspace: each one is deleted for good below, the server's rows go with a
	// tombstone, and the note list changes through the relay (encrypted-workspaces-plan.md, 45c).
	const listEncryptedTrashHere = React.useCallback(async (): Promise<{ deletedCount: number; noteIds: string[] }> => {
		const order = await manager.getNoteOrder();
		const ids = order.toArray().filter((id): id is string => typeof id === 'string' && id.length > 0 && !id.startsWith('shared-placement:'));
		const noteIds: string[] = [];
		for (const id of ids) {
			// No socket each: only this device's copy is being read.
			const doc = await manager.getDocWithSync(id, { connect: false });
			if (readTrashState(doc).trashed) noteIds.push(id);
		}
		return { deletedCount: noteIds.length, noteIds };
	}, [manager]);
	// Once per encrypted workspace per session, when it's open and online: make the server's trash
	// stamps match this device's copies (encryptedTrashReconcile.ts). Copies with nothing in them yet
	// can't say, and are left out.
	const reconciledTrashWorkspacesRef = React.useRef(new Set<string>());
	React.useEffect(() => {
		if (!authUserId || !authWorkspaceId || !activeEncryptedWorkspaceName || authOfflineMode) return;
		if (reconciledTrashWorkspacesRef.current.has(authWorkspaceId)) return;
		reconciledTrashWorkspacesRef.current.add(authWorkspaceId);
		const workspaceId = authWorkspaceId;
		void reconcileEncryptedTrash({
			userId: authUserId,
			workspaceId,
			readLocal: async () => {
				const order = await manager.getNoteOrder();
				const ids = order.toArray().filter((id): id is string => typeof id === 'string' && id.length > 0 && !id.startsWith('shared-placement:'));
				const states = [];
				for (const id of ids) {
					const doc = await manager.getDocWithSync(id, { connect: false });
					const known = doc.getMap('metadata').size > 0;
					states.push({ room: `${workspaceId}:${id}`, trashed: known ? readTrashState(doc).trashed : null });
				}
				return states;
			},
		}).catch(() => {
			// Not this time: the next session tries again.
			reconciledTrashWorkspacesRef.current.delete(workspaceId);
		});
	}, [activeEncryptedWorkspaceName, authOfflineMode, authUserId, authWorkspaceId, manager]);
	const handleEmptyTrashNow = React.useCallback(async () => {
		if (authStatus !== 'authed' || authOfflineMode || typeof navigator !== 'undefined' && navigator.onLine === false) {
			showBriefDialog(t('app.emptyTrashOfflineUnavailable'));
			return;
		}
		if (!window.confirm(t('app.emptyTrashConfirm'))) return;
		setEmptyTrashBusy(true);
		try {
			const result = activeEncryptedWorkspaceName ? await listEncryptedTrashHere() : await emptyTrashNow();
			await Promise.all(result.noteIds.map((noteId) => manager.permanentlyDeleteNote(noteId).catch(() => undefined)));
			// Emptying the trash by hand went through the client only. The SCHEDULED cleanup in
			// server/trashCleanup.js always deleted the row properly, so this path was the
			// asymmetry that left deleted notes sitting on the server, findable by search.
			await Promise.all(result.noteIds.map((noteId) =>
				deleteNoteDocumentOnServer({ userId: authUserId, workspaceId: authWorkspaceId, noteId })
			));
			setSelectedNoteId((current) => current && result.noteIds.includes(current) ? null : current);
			setOpenDocId((current) => {
				if (!current || !result.noteIds.includes(current)) return current;
				setOpenDoc(null);
				return null;
			});
			if (result.deletedCount <= 0) {
				showBriefDialog(t('app.emptyTrashAlreadyEmpty'));
			} else if (result.deletedCount === 1) {
				showBriefDialog(t('app.emptyTrashSuccessSingle'));
			} else {
				showBriefDialog(`${result.deletedCount} ${t('app.emptyTrashSuccessPlural')}`);
			}
		} catch (error) {
			showBriefDialog(error instanceof Error ? error.message : t('app.emptyTrashFailed'));
		} finally {
			setEmptyTrashBusy(false);
		}
	}, [activeEncryptedWorkspaceName, authOfflineMode, authStatus, listEncryptedTrashHere, manager, showBriefDialog, t]);

	const selectedNoteRoomId = React.useMemo(() => {
		if (!selectedNoteId) return '';
		if (selectedNoteSharedPlacement?.roomId) return selectedNoteSharedPlacement.roomId;
		// A manually registered alias counts for shared-placement ids too. It used to be ignored
		// for them ("only a real placement can name an alias's room"), which quietly guaranteed a
		// blank editor in one very ordinary case: accept a share into Personal while sitting in
		// some other workspace, and the placement is in NO list this client fetches
		// (refreshNoteShareState asks for the active workspace plus sibling Shared-With-Me ones,
		// and Personal is neither). With no room to resolve, the doc-loading effect below bails
		// with setOpenDoc(null) and App draws its full-screen placeholder — the "UI goes blank"
		// on Accept & View. ensureManualRoomAlias has already recorded the real room by then (the
		// accept response carries it), and DocumentManager routes on exactly that map, so honouring
		// it here just puts this resolution back in step with the one actually doing the routing.
		const manualRoomId = manualRoomAliases[selectedNoteId];
		if (manualRoomId) return manualRoomId;
		if (selectedNoteId.startsWith('shared-placement:')) return '';
		try {
			return manager.resolveRoomName(selectedNoteId);
		} catch {
			return authWorkspaceId ? `${authWorkspaceId}:${selectedNoteId}` : selectedNoteId;
		}
	}, [authWorkspaceId, manager, manualRoomAliases, selectedNoteId, selectedNoteSharedPlacement]);
	openNoteDocIdRef.current = selectedNoteRoomId;
	const selectedMovedSharedPlacement = React.useMemo(() => {
		if (!selectedNoteId || selectedNoteId.startsWith('shared-placement:')) return null;
		return activeWorkspaceSharedPlacements.find((placement) => placement.sourceNoteId === selectedNoteId) ?? null;
	}, [activeWorkspaceSharedPlacements, selectedNoteId]);

	React.useEffect(() => {
		if (!selectedNoteId || !selectedMovedSharedPlacement) return;
		setSelectedNoteId((current) => current === selectedNoteId ? selectedMovedSharedPlacement.aliasId : current);
	}, [selectedMovedSharedPlacement, selectedNoteId]);

	React.useEffect(() => {
		if (!selectedNoteId || !selectedNoteId.startsWith('shared-placement:')) return;
		if (selectedNoteSharedPlacement) return;
		// sharedPlacements starts empty on every mount (see sharedPlacementsHydrated's own
		// comment) — a full page reload landing on a still-shared note (e.g. Android
		// reclaiming a backgrounded PWA tab) restores selectedNoteId synchronously from
		// history well before sharedPlacements catches up. Without this gate that render
		// window looked identical to a real revoke and fired the overlay below on totally
		// ordinary mobile app-resume.
		if (!sharedPlacementsHydrated) return;
		// The same rule one step stronger: hydrated only means "we read something once",
		// and it stays true forever afterwards. If the most recent refresh failed outright,
		// a missing placement is an unanswered question, not a revoke — don't tell someone
		// their access was removed because their signal dropped.
		if (sharedPlacementsRefreshFailed) return;
		// A note we hold a room alias for isn't a revoked note — it's one whose placement row
		// simply isn't in any list this client fetches (see selectedNoteRoomId). Without this, a
		// share accepted into Personal from another workspace opens fine and then gets told, a
		// second and a half later, that access was removed.
		if (manualRoomAliasesRef.current[selectedNoteId]) return;
		// ...and even then, not on the strength of a single render. Every "open a shared
		// note" path commits the note id and the placements list through different code —
		// accepting an invitation from the inbox, restoring a backgrounded PWA, opening a
		// search hit in another workspace — so there is routinely a render or two where
		// the note is open and its placement hasn't landed yet. Firing immediately meant
		// accepting a share flashed "you no longer have access to this note" at the user a
		// beat before the note opened perfectly fine. A revoke is permanent, so nothing is
		// lost by insisting the condition still holds a moment later; the timer is torn
		// down the instant the placement arrives (this effect re-runs and returns early).
		let timer = 0;
		const confirm = (): void => {
			// Never while we're still asking — that's what keeps the delay from being a bet on the
			// network being fast. A refresh slower than the delay (poor signal, 8s fetch timeouts)
			// just gets waited out rather than raced; when it lands, either the placement arrived
			// (this effect re-runs and returns above) or it failed (returns above too).
			if (sharedPlacementsRefreshInFlightRef.current > 0) {
				timer = window.setTimeout(confirm, NOTE_ACCESS_LOST_CONFIRM_DELAY_MS);
				return;
			}
			// Used to tear the editor down immediately here. Now surfaces the blocking
			// "you lost access" overlay instead — see noteAccessLostState's own comment for
			// why, and handleAcknowledgeNoteAccessLost for the actual teardown, deferred until
			// the user acknowledges it.
			setNoteAccessLostState((current) => current?.noteId === selectedNoteId ? current : { noteId: selectedNoteId });
		};
		timer = window.setTimeout(confirm, NOTE_ACCESS_LOST_CONFIRM_DELAY_MS);
		return () => window.clearTimeout(timer);
	}, [selectedNoteId, selectedNoteSharedPlacement, sharedPlacementsHydrated, sharedPlacementsRefreshFailed]);

	// Tidy up if the editor moved on for some other reason while the overlay's state was
	// still set (e.g. back-button navigation away from it) — the overlay itself already
	// stops rendering once selectedNoteId no longer matches, this just avoids leaving the
	// small state object dangling in memory.
	//
	// Also self-heals a false positive from the trigger effect above: the
	// sharedPlacementsHydrated gate closes most of that race, but isn't a hard
	// guarantee (e.g. the placements fetch itself can be slow) — if the SAME note's
	// placement does turn up after the overlay was already raised, clear it instead of
	// leaving the user stuck looking at a "you lost access" screen for a note they
	// still have.
	React.useEffect(() => {
		if (!noteAccessLostState) return;
		if (selectedNoteId !== noteAccessLostState.noteId) {
			setNoteAccessLostState(null);
			return;
		}
		if (selectedNoteSharedPlacement) {
			setNoteAccessLostState(null);
		}
	}, [noteAccessLostState, selectedNoteId, selectedNoteSharedPlacement]);

	const handleAcknowledgeNoteAccessLost = React.useCallback(() => {
		const noteId = noteAccessLostState?.noteId ?? null;
		setNoteAccessLostState(null);
		if (!noteId) return;
		collapseEditorOverlay();
		setOpenDoc(null);
		setOpenDocId((current) => current === noteId ? null : current);
		setCollaboratorModalState((current) => current?.noteId === noteId ? null : current);
		setNoteImageModalState((current) => current?.noteId === noteId ? null : current);
		setNoteAttachmentBrowserState((current) => current?.noteId === noteId ? null : current);
	}, [collapseEditorOverlay, noteAccessLostState]);

	React.useEffect(() => {
		let cancelled = false;
		// Branch: nothing selected.
		if (!selectedNoteId) {
			setOpenDoc(null);
			setOpenDocId(null);
			return;
		}
		if (selectedNoteId.startsWith('shared-placement:')) {
			if (!selectedNoteRoomId) {
				setOpenDoc(null);
				setOpenDocId(null);
				return;
			}
			ensureManualRoomAlias(selectedNoteId, selectedNoteRoomId);
		}
		// Re-open the editor whenever a shared-note alias is remapped to a different
		// underlying room (for example after the owner moves the shared note).
		setOpenDoc(null);
		setOpenDocId(null);

		(async () => {
			// Offline-first open: return as soon as IndexedDB-hydrated doc is ready.
			// WebSocket sync wiring is established by DocumentManager in parallel.
			// The two diagnostics lines bracket the wait: a start with no finish in the
			// ?syncDiag=1 report is a "Loading editor…" that never ended.
			recordSyncDiagEvent(`editor: loading ${selectedNoteRoomId || selectedNoteId}`);
			const doc = await manager.getDocWithSync(selectedNoteId);
			recordSyncDiagEvent(`editor: loaded ${selectedNoteRoomId || selectedNoteId}${cancelled ? ' (no longer wanted)' : ''}`);
			if (cancelled) return;
			setOpenDoc(doc);
			setOpenDocId(selectedNoteId);
		})().catch((err) => {
			recordSyncDiagEvent(`editor: FAILED to load ${selectedNoteRoomId || selectedNoteId}: ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`);
			console.error('[CRDT] Failed to open note:', err);
		});

		return () => {
			cancelled = true;
		};
	}, [ensureManualRoomAlias, manager, selectedNoteId, selectedNoteRoomId]);

	// Tell the card-to-editor morph about every change of the selected note. A layout effect, so
	// the surface it starts is on screen in the same frame as the selection, and covers the
	// loading gap the effect above leaves before the editor can mount (Motion/noteEditorMorph.ts).
	// The ref also tells the loading placeholder below whether an open is animating behind it.
	const committedSelectedNoteIdForMorphRef = React.useRef<string | null>(null);
	React.useLayoutEffect(() => {
		const previous = committedSelectedNoteIdForMorphRef.current;
		committedSelectedNoteIdForMorphRef.current = selectedNoteId;
		if (previous !== selectedNoteId) noteMorphSelectionChanged(previous, selectedNoteId);
	}, [selectedNoteId]);

	const sidebarIsCollapsed = !isMobileViewport && isSidebarCollapsed;
	const collapseAllSidebarGroups = React.useCallback(() => {
		restoreFocusFromHiddenRegion(workspaceMenuRef.current, sidebarEntryButtonRefs.current.workspaces);
		setSidebarGroupsOpen(CLOSED_SIDEBAR_GROUPS);
	}, [restoreFocusFromHiddenRegion]);

	const expandDesktopSidebarForEntry = React.useCallback((entryId: string, isGroup: boolean) => {
		// Collapsed desktop clicks should first reveal the full sidebar so users
		// can orient themselves before actions or nested lists appear.
		setIsSidebarCollapsed(false);
		setSidebarGroupsOpen({
			...CLOSED_SIDEBAR_GROUPS,
			...(isGroup ? { [entryId]: true } : {}),
		});
	}, []);

	React.useEffect(() => {
		if (!pendingSharedFolderReveal) return;
		if (authWorkspaceId !== pendingSharedFolderReveal.workspaceId) return;
		if (activeWorkspaceSystemKind !== 'SHARED_WITH_ME') return;

		const nextFolder = String(pendingSharedFolderReveal.folderName || '').trim();
		if (nextFolder && !sharedFolderNames.includes(nextFolder)) return;

		setSidebarView(filterSidebarView);
		setSidebarGroupsOpen((prev) => ({
			...prev,
			workspaces: true,
			[`workspace-folders:${pendingSharedFolderReveal.workspaceId}`]: true,
		}));
		if (isMobileViewport) {
			openMobileSidebar();
		} else if (sidebarIsCollapsed) {
			expandDesktopSidebarForEntry('workspaces', true);
		}
		setActiveSharedFolder(nextFolder || null);
		setPendingSharedFolderReveal(null);
	}, [
		activeWorkspaceSystemKind,
		authWorkspaceId,
		expandDesktopSidebarForEntry,
		filterSidebarView,
		isMobileViewport,
		openMobileSidebar,
		pendingSharedFolderReveal,
		sharedFolderNames,
		sidebarIsCollapsed,
	]);

	// Keep every document the user can see on this device (plan D3). The store throttles and
	// cancels itself; this just tells it who's signed in and nudges it when the network is back
	// or the app comes to the front.
	// Attachment renames made offline (or that failed to send) go out on start-up and when the
	// connection comes back.
	React.useEffect(() => {
		if (authStatus !== 'authed' || !authUserId) return;
		return startAttachmentRenameSync(authUserId);
	}, [authStatus, authUserId]);

	React.useEffect(() => {
		if (authStatus !== 'authed' || !authUserId) return;
		startNoteDocumentBackgroundSync(authUserId);
		// Markup drawn offline uploads without anyone reopening the PDF (now, and when the network's back).
		startMarkupBackgroundSync(manager.getWebsocketUrl());
		let onlineTimer: ReturnType<typeof setTimeout> | null = null;
		const onOnline = (): void => {
			// Same settle delay as the upload flush below: DNS/TLS can lag the online event.
			if (onlineTimer !== null) clearTimeout(onlineTimer);
			onlineTimer = setTimeout(() => {
				onlineTimer = null;
				void syncAllNoteDocuments(authUserId, { force: true });
			}, 2500);
		};
		const onVisibilityChange = (): void => {
			if (document.visibilityState === 'visible') void syncAllNoteDocuments(authUserId);
		};
		window.addEventListener('online', onOnline);
		document.addEventListener('visibilitychange', onVisibilityChange);
		return () => {
			if (onlineTimer !== null) clearTimeout(onlineTimer);
			window.removeEventListener('online', onOnline);
			document.removeEventListener('visibilitychange', onVisibilityChange);
			stopNoteDocumentBackgroundSync(authUserId);
			stopMarkupBackgroundSync();
		};
	}, [authStatus, authUserId]);

	React.useEffect(() => {
		if (authStatus !== 'authed' || !authUserId) return;
		void scheduleQueuedNoteImageFlush(authUserId);
		void scheduleQueuedNoteDocumentFlush(authUserId);
		void flushQueuedNoteLinkSync(authUserId);
		// Deletes that could not reach the server. Idempotent, so replaying costs nothing when
		// the queue is empty, which is almost always.
		void flushPendingNoteDocumentDeletes(authUserId);
		let retryTimer: ReturnType<typeof setTimeout> | null = null;
		const MAX_RECONNECT_FLUSH_ATTEMPTS = 8;
		const INITIAL_NOTE_LINK_RECONNECT_DELAY_MS = 2100;
		const onOnline = (): void => {
			// Small delay to let the network connection stabilise after the
			// browser fires the `online` event (DNS/TLS may still be settling).
			if (retryTimer !== null) { clearTimeout(retryTimer); retryTimer = null; }
			const attemptFlush = (attempt: number): void => {
				void (async () => {
					await new Promise((r) => setTimeout(r, attempt === 0 ? INITIAL_NOTE_LINK_RECONNECT_DELAY_MS : 2000));
					void scheduleQueuedNoteImageFlush(authUserId);
					void scheduleQueuedNoteDocumentFlush(authUserId);
					void flushPendingNoteDocumentDeletes(authUserId);
					await flushQueuedNoteLinkSync(authUserId);
					void refreshNoteShareState();
					// After each attempt, re-scan placeholders in cache so hydrated rows
					// are picked up even if a websocket reconnect event is delayed.
					void scanAllDocumentsForPlaceholders();

				const stillQueued = await hasQueuedNoteLinkSync(authUserId);
				const stillQueuedImages = await hasQueuedNoteImageUploads(authUserId);
				if ((stillQueued || stillQueuedImages) && attempt < MAX_RECONNECT_FLUSH_ATTEMPTS) {
					retryTimer = setTimeout(() => { retryTimer = null; attemptFlush(attempt + 1); }, 3000);
				}
				})();
			};
			attemptFlush(0);
		};
		window.addEventListener('online', onOnline);
		return () => {
			window.removeEventListener('online', onOnline);
			if (retryTimer !== null) { clearTimeout(retryTimer); retryTimer = null; }
		};
	}, [authStatus, authUserId, refreshNoteShareState]);

	const clearSearchAndClose = React.useCallback(() => {
		clearSearch();
		closeMobileSearch();
	}, [clearSearch, closeMobileSearch]);

	// Picking a filter in the sidebar ends the search.
	//
	// These two things look like they compose and they don't. Global search is exactly that —
	// every workspace you can reach, plus notes shared with you — while the sidebar's filters are
	// scoped to the active workspace, and `searchArgs`/`searchNotes` never receive them. So
	// selecting a collaborator while results were up changed nothing about the results; it
	// quietly re-filtered the grid hidden behind the overlay. You would then close the search and
	// land in a filtered workspace you had no memory of choosing, with chips you never saw appear.
	//
	// Feeding the sidebar's filters into search instead was the other option, and it can't be made
	// to mean anything: a collection that exists in Personal has no bearing on a result in Work or
	// on a note someone shared with you. Narrowing *within* search already has a proper home — the
	// facet chips, which include a Collaborator chip computed from the results themselves.
	//
	// A signature string rather than the raw values as effect deps: the collaborator filter gets
	// re-set to a fresh object whenever the workspace collaborator list reloads, and comparing by
	// identity would read that as a selection and wipe an in-progress search for no reason.
	const sidebarFilterSignature = [
		noteGridCollaboratorFilter?.key ?? '',
		activeCollectionId ?? '',
		[...activeLabelIds].sort().join(','),
		activeReminderFilter,
		sidebarView,
	].join('|');
	const lastSidebarFilterSignatureRef = React.useRef(sidebarFilterSignature);
	React.useEffect(() => {
		const previous = lastSidebarFilterSignatureRef.current;
		lastSidebarFilterSignatureRef.current = sidebarFilterSignature;
		if (previous === sidebarFilterSignature) return;
		// Only when something is actually on screen to dismiss, so this can't fight the search box
		// while it's empty.
		if (searchQuery) clearSearch();
	}, [sidebarFilterSignature, searchQuery, clearSearch]);
	// Publishes where the desktop search panel starts, so CSS can size it against the window.
	//
	// The panel is absolutely positioned at the bottom of .app-main-sticky, and CSS has no way
	// to ask how tall that bar is — so without this the only option was a fixed max-height, and
	// it was capped at a little over half the window for no reason other than not knowing. The
	// bar is sticky, so its bottom edge also moves until it docks, which is why this listens to
	// scroll as well as resize (the editor-offset effect above does the same for the same reason).
	React.useEffect(() => {
		if (isMobileViewport || !hasGlobalSearchResults) return undefined;
		let raf = 0;
		const compute = (): void => {
			cancelAnimationFrame(raf);
			raf = requestAnimationFrame(() => {
				const bar = topControlsRef.current;
				if (!bar) return;
				const bottom = Math.max(0, Math.round(bar.getBoundingClientRect().bottom));
				document.documentElement.style.setProperty('--app-search-results-top', `${bottom}px`);
			});
		};
		compute();
		window.addEventListener('resize', compute, { passive: true });
		window.addEventListener('scroll', compute, { passive: true });
		return () => {
			cancelAnimationFrame(raf);
			window.removeEventListener('resize', compute);
			window.removeEventListener('scroll', compute);
			document.documentElement.style.removeProperty('--app-search-results-top');
		};
	}, [hasGlobalSearchResults, isMobileViewport]);

	// Clicking anywhere that isn't the search closes it.
	//
	// Asked for because picking something in the sidebar left the results panel sitting over the
	// grid: the sidebar's own filters already end a search, but its view buttons and everything
	// else did not, so the overlay hung around on top of whatever you had just navigated to.
	// Rather than enumerate every control that ought to dismiss it, anything outside does.
	//
	// Desktop only, deliberately. On a phone the search is a full-screen affair with its own
	// close button and its own entry on the history stack, and "outside" is mostly the dimmed
	// backdrop — wiring a second dismissal path into that is how the mobile overlay history gets
	// out of step with itself.
	React.useEffect(() => {
		if (isMobileViewport || !hasGlobalSearchResults) return undefined;
		const handlePointerDown = (event: PointerEvent): void => {
			const node = event.target as Node | null;
			const element = node instanceof Element ? node : node?.parentElement ?? null;
			if (!element) return;
			// The results themselves, and the field that produced them, are not "outside".
			if (element.closest('.global-search-results')) return;
			if (element.closest('.app-header-search')) return;
			clearSearch();
		};
		window.addEventListener('pointerdown', handlePointerDown);
		return () => window.removeEventListener('pointerdown', handlePointerDown);
	}, [clearSearch, hasGlobalSearchResults, isMobileViewport]);
	// The results panel itself is GlobalSearchResults; this only supplies the actions that
	// reach outside search. Rendered on desktop under the header, on a phone inside the
	// full-screen search, hence the variant.
	function renderGlobalSearchResults(variantClassName: string): React.ReactNode {
		return (
			<GlobalSearchResults
				variantClassName={variantClassName}
				search={globalSearch}
				themeId={themeId}
				encryptedWorkspaceName={activeEncryptedWorkspaceName}
				onSelectResult={(result, query) => void handleSearchResultSelect(result, query)}
				onOpenDocumentMatch={openSearchDocumentMatch}
				onOpenImageMatch={openSearchImageMatch}
				onOpenLinkMatch={openSearchLinkMatch}
			/>
		);
	}

	// Back closes the mobile search bar. The results it produced used to stay on screen behind it,
	// covering the grid with a list you could no longer see the query for.
	//
	// And the field let go of the focus only if you closed it with the X (tapping the X takes the
	// focus). Close it with back and the invisible field kept it, so the phone kept the keyboard up
	// for it: on the grid, over every note you opened, and the editor never had the focus to show its
	// formatting toolbar. Closed is closed, however it happened.
	React.useEffect(() => {
		const wasOpen = previousMobileSearchOpenRef.current;
		previousMobileSearchOpenRef.current = isMobileSearchOpen;
		if (!isMobileSearchOpen && typeof document !== 'undefined' && document.activeElement === mobileSearchInputRef.current) {
			mobileSearchInputRef.current?.blur();
		}
		if (wasOpen && !isMobileSearchOpen) clearSearchAfterOpening();
	}, [clearSearchAfterOpening, isMobileSearchOpen]);

	const downloadSearchDocument = React.useCallback(async (document: NoteDocumentRecord): Promise<void> => {
		const blob = await resolveNoteDocumentBlob(document).catch(() => null);
		if (blob) saveBlobToDevice(blob, document.fileName);
	}, []);

	// Opening a picture or document from search closes the phone's search bar first: it steps back
	// off the search's history entry, and opens the thing once that has landed, so the viewer's own
	// entry goes where the search's was. Back from the viewer is then back where you were before you
	// searched, in one press.
	//
	// These results used to clear only the text, leaving an empty search bar open underneath, and
	// closing the picture (or the image browser it used to open) landed back on it. Repainting the
	// search entry as "closed" instead isn't enough either: that leaves a second copy of the grid's
	// entry, and the next Back visibly does nothing.
	const openAfterClosingMobileSearch = React.useCallback((open: () => void): void => {
		clearSearchAfterOpening();
		if (!isMobileViewport || !getOverlaySnapshot().isMobileSearchOpen || typeof window === 'undefined') {
			open();
			return;
		}
		// Registered after App's own popstate handler, so it runs once the landing has been applied.
		const onLanded = (): void => {
			window.removeEventListener('popstate', onLanded);
			open();
		};
		window.addEventListener('popstate', onLanded);
		recordHistoryNote('Search result: stepping back off the search entry before opening it');
		if (goBackIfOverlayHistory()) return;
		window.removeEventListener('popstate', onLanded);
		replaceActiveOverlaySnapshot({ ...getOverlaySnapshot(), isMobileSearchOpen: false });
		open();
	}, [clearSearchAfterOpening, getOverlaySnapshot, goBackIfOverlayHistory, isMobileViewport, replaceActiveOverlaySnapshot]);

	// A document hit opens the file itself. When the words were found inside it (rather than in its
	// name), the viewer starts on its own search so it lands on the page that says them.
	const openSearchDocumentMatch = React.useCallback((match: NoteSearchDocumentMatch, query: string): void => {
		openAfterClosingMobileSearch(() => setSearchDocumentView({ document: match.document, query: match.matchedText ? query : '' }));
	}, [openAfterClosingMobileSearch]);

	// A picture hit opens that picture, with the text the search found in it shown and marked.
	const openSearchImageMatch = React.useCallback((result: NoteSearchResult, match: NoteSearchImageMatch, query: string): void => {
		const matches = result.imageMatches && result.imageMatches.length > 0 ? result.imageMatches : [match];
		openAfterClosingMobileSearch(() => setSearchImageView({
			matches,
			index: Math.max(0, matches.findIndex((candidate) => candidate.id === match.id)),
			noteTitle: result.title,
			docId: result.docId,
			query,
		}));
	}, [openAfterClosingMobileSearch]);

	// A link opens in a new tab, which has to happen inside the tap (browsers block a window opened
	// later), so this one opens first and closes the search bar after.
	const openSearchLinkMatch = React.useCallback((url: string): void => {
		window.open(url, '_blank', 'noopener,noreferrer');
		clearSearchAfterOpening();
		if (isMobileViewport && getOverlaySnapshot().isMobileSearchOpen) closeMobileSearch();
	}, [clearSearchAfterOpening, closeMobileSearch, getOverlaySnapshot, isMobileViewport]);

	const handleSearchResultSelect = React.useCallback(async (result: NoteSearchResult, query = '') => {
		clearSearchAfterOpening();
		setNoteGridCollaboratorFilter(null);
		if (isMobileViewport) {
			replaceActiveOverlaySnapshot({
				...getOverlaySnapshot(),
				isMobileSearchOpen: false,
			});
		}
		if (result.openWorkspaceId && result.openWorkspaceId !== authWorkspaceId) {
			await activateWorkspaceFromSidebar(result.openWorkspaceId, {
				activeSharedFolder: result.group.kind === 'shared' ? result.folderName ?? null : null,
			});
		} else if (result.group.kind === 'shared') {
			setActiveSharedFolder(result.folderName ?? null);
		}
		setSidebarView(isArchivedHere(result.openNoteId ?? result.docId, result.archived) ? 'archive' : 'notes');
		if (result.openNoteId) {
			// The note marks what was searched for and opens on the first match (NoteEditor findQuery).
			setNoteFind(query.trim() ? { noteId: result.openNoteId, query: query.trim() } : null);
			openNoteEditor(result.openNoteId, { replaceTop: true });
		}
	}, [activateWorkspaceFromSidebar, authWorkspaceId, clearSearchAfterOpening, getOverlaySnapshot, isMobileViewport, openNoteEditor, replaceActiveOverlaySnapshot]);

	const notificationDeepLinkOpeningRef = React.useRef(false);
	const openNotificationDeepLink = React.useCallback(async (): Promise<void> => {
		if (authStatus !== 'authed' || notificationDeepLinkOpeningRef.current) return;
		const deepLink = captureNotificationDeepLink();
		if (!deepLink) return;
		notificationDeepLinkOpeningRef.current = true;
		try {
			if (deepLink.workspaceId && deepLink.workspaceId !== authWorkspaceId) {
				await activateWorkspaceFromSidebar(deepLink.workspaceId, { activeSharedFolder: null });
			}
			const refreshedLink = captureNotificationDeepLink();
			if (!refreshedLink) return;
			clearPendingNotificationDeepLink();
			markNotificationDeepLinkConsumed(refreshedLink);
			setSidebarView('notes');
			const mobileOverlay = shouldUseMobileOverlayHistory(isMobileViewport);
			openNoteEditor(refreshedLink.noteId, {
				fromExternalDeepLink: mobileOverlay,
				replaceTop: !mobileOverlay,
			});
		} finally {
			notificationDeepLinkOpeningRef.current = false;
		}
	}, [activateWorkspaceFromSidebar, authStatus, authWorkspaceId, isMobileViewport, openNoteEditor]);

	React.useEffect(() => {
		if (typeof window === 'undefined') return;
		const capture = (): void => {
			const link = readNotificationDeepLinkFromUrl();
			if (!link) return;
			stashNotificationDeepLink(link);
			// Strip params from the launch entry so a later Back cannot re-trigger the deep link.
			clearNotificationDeepLinkFromUrl();
		};
		capture();
		const onPopState = (): void => {
			const link = readNotificationDeepLinkFromUrl();
			if (!link) return;
			if (isNotificationDeepLinkConsumed(link)) {
				clearNotificationDeepLinkFromUrl();
				return;
			}
			void openNotificationDeepLink();
		};
		const onPageShow = (): void => {
			capture();
			void openNotificationDeepLink();
		};
		const onServiceWorkerMessage = (event: MessageEvent): void => {
			if (event.data?.type !== 'FREEMANNOTES_NOTIFICATION_OPEN') return;
			const parsed = parseNotificationDeepLinkMessage(event.data);
			if (parsed) stashNotificationDeepLink(parsed);
		};
		const onDeepLinkStashed = (): void => {
			void openNotificationDeepLink();
		};
		window.addEventListener('popstate', onPopState);
		window.addEventListener('pageshow', onPageShow);
		window.addEventListener(NOTIFICATION_DEEP_LINK_STASHED_EVENT, onDeepLinkStashed);
		const serviceWorker = navigator.serviceWorker;
		serviceWorker?.addEventListener('message', onServiceWorkerMessage);
		return () => {
			window.removeEventListener('popstate', onPopState);
			window.removeEventListener('pageshow', onPageShow);
			window.removeEventListener(NOTIFICATION_DEEP_LINK_STASHED_EVENT, onDeepLinkStashed);
			serviceWorker?.removeEventListener('message', onServiceWorkerMessage);
		};
	}, [openNotificationDeepLink]);

	React.useEffect(() => {
		if (authStatus !== 'authed') return;
		void openNotificationDeepLink();
	}, [authStatus, authWorkspaceId, gridReady, openNotificationDeepLink]);

	const toggleSidebar = () => {
		if (isMobileViewport) {
			if (isMobileSidebarOpen) {
				closeMobileSidebar();
				return;
			}
			openMobileSidebar();
			return;
		}
		setIsSidebarCollapsed((prev) => {
			const next = !prev;
			if (next) collapseAllSidebarGroups();
			return next;
		});
	};

	// Stable memoized loadDrawingDoc prop for NoteDrawingBrowserModal.
	// Using an inline arrow in JSX would create a new function reference on every
	// render, causing DrawingsPanel's effect (which depends on loadDrawingDoc) to
	// re-run and flash "Loading..." unnecessarily on unrelated state updates.
	// NOTE: must be declared before any early-return (auth gate, share route, etc.)
	// so the hook is always called unconditionally on every render.
	const drawingBrowserNoteId = noteAttachmentBrowserState?.kind === 'drawings' ? noteAttachmentBrowserState.noteId : null;
	// eslint-disable-next-line react-hooks/exhaustive-deps
	const drawingBrowserLoadDoc = React.useCallback(
		(drawingId: string) => drawingBrowserNoteId ? loadDrawingDoc(drawingBrowserNoteId, drawingId) : Promise.resolve(null),
		// loadDrawingDoc is stable (useCallback with [ensureRelatedNoteAlias, manager]);
		// drawingBrowserNoteId only changes when a different note's drawings modal opens.
		[drawingBrowserNoteId, loadDrawingDoc]
	);
	const selectedNoteIsPendingNew = React.useMemo(
		() => Boolean(selectedNoteId && pendingNewNoteIdsRef.current.has(selectedNoteId)),
		[selectedNoteId, pendingNewNotesRevision],
	);
	const collaboratorModalNoteIsPendingNew = React.useMemo(
		() => Boolean(collaboratorModalState && pendingNewNoteIdsRef.current.has(collaboratorModalState.noteId)),
		[collaboratorModalState, pendingNewNotesRevision],
	);

	// ── Auth gate / splash overlay ────────────────────────────────────────
	// 'unauth'  → show login form (early return)
	// 'loading' → show full-page splash (early return – no workspace data yet)
	// 'authed'  → render main app; keep splash overlay until NoteGrid signals ready
	if (authStatus === 'unauth') return authGateView;

	if (authStatus === 'loading') {
		// Auth check in progress — render a blank app-background screen.
		// Resolves in <200 ms for cached auth, after which the grid skeleton takes over.
		return <div className="splash-shell" />;
	}

	// The fingerprint lock: a child component (its hooks are its own) drawn above everything. First
	// child of a fragment in all three views below, so going from a share link or invitation into the
	// app keeps the same gate, and an unlock there isn't asked for again.
	const appLockGate = authUserId ? <AppLockGate key={authUserId} userId={authUserId} t={t} onSignOut={() => void confirmAndSignOut({ fromLock: true })} signOutScreen={encryptedSignOut.lockElement} /> : null;

	if (externalRoute?.kind === 'share') return <>{appLockGate}{shareRouteView}</>;

	if (externalRoute?.kind === 'invite') return <>{appLockGate}{inviteRouteView}</>;

	// Not in an encrypted workspace this device has no keys for: a note made there could never be
	// sent, and the panel in the grid's place is offering the way in.
	const canCreateNotesInActiveWorkspace = Boolean(authWorkspaceId && activeWorkspaceSystemKind !== 'SHARED_WITH_ME' && canEditActiveWorkspace && !encryptedWorkspaceLockedHere);
	const canCreateNotesInCurrentContext = viewMode === 'bubble'
		? Boolean(bubbleSelectedWorkspace?.id && bubbleSelectedWorkspace.systemKind !== 'SHARED_WITH_ME' && canEditBubbleSelectedWorkspace)
		: canCreateNotesInActiveWorkspace;
	const selectedSharedPlacement = selectedNoteSharedPlacement;
	const selectedNoteDocId = selectedNoteRoomId;
	const selectedNoteReadOnly = selectedSharedPlacement ? selectedSharedPlacement.role === 'VIEWER' : !canEditActiveWorkspace;
	// Gates whether the collaborator icon is even clickable — deliberately NOT
	// EDITOR-only. A viewer needs to reach the modal too (to see who has access, and to
	// leave the note — that only happens through this modal). What's shown INSIDE the
	// modal (manage sections vs. read-only) is a separate, server-confirmed check done
	// by CollaboratorModal itself.
	const canOpenSelectedNoteCollaboratorModal = selectedSharedPlacement ? true : canEditActiveWorkspace;
	const crossWorkspacePlacement = crossWorkspaceNote ? sharedPlacements.find((placement) => placement.aliasId === crossWorkspaceNote.noteId) ?? null : null;
	const crossWorkspaceTarget = crossWorkspaceNote ? sidebarWorkspaces.find((workspace) => workspace.id === crossWorkspaceNote.workspaceId) ?? null : null;
	const crossWorkspaceDocId = crossWorkspaceNote
		? crossWorkspacePlacement?.roomId ?? `${crossWorkspaceNote.workspaceId}:${crossWorkspaceNote.noteId}`
		: '';
	const canEditCrossWorkspace = crossWorkspacePlacement
		? crossWorkspacePlacement.role === 'EDITOR'
		: canEditWorkspaceContent(normalizeWorkspaceRole(crossWorkspaceTarget?.role));
	const crossWorkspaceReadOnly = crossWorkspaceNote ? !canEditCrossWorkspace : true;
	// Same broadening as canOpenSelectedNoteCollaboratorModal above, for the
	// cross-workspace note viewer.
	const canOpenCrossWorkspaceCollaboratorModal = crossWorkspacePlacement
		? true
		: canEditCrossWorkspace;
	const selectedNewNoteCollectionSeed = selectedNoteId ? pendingNewNoteCollectionSeedRef.current.get(selectedNoteId) ?? null : null;
	const toggleSelectedNoteArchived = openDoc && selectedNoteId && canArchiveNote(selectedNoteId) && !selectedNoteReadOnly && !selectedNoteIsPendingNew
		? () => void setNoteArchived(selectedNoteId, !readArchiveState(openDoc).archived)
		: undefined;
	const toggleSelectedNotePin = (): void => {
		if (!openDoc || !selectedNoteId || !selectedNoteDocId) return;
		const isPinned = resolveUserNotePinned({
			docId: selectedNoteDocId,
			noteId: selectedNoteId,
			userId: authUserId,
			legacyPinned: readNoteMetadataState(openDoc).isPinned,
		});
		setUserNotePinnedOnDoc({
			doc: openDoc,
			docId: selectedNoteDocId,
			noteId: selectedNoteId,
			userId: authUserId,
			deviceId,
			pinned: !isPinned,
		});
		// When unpinning, commit the visual position (top of grid) into noteOrder
		// so the card stays put rather than flying back to its old canonical slot.
		if (isPinned) {
			const noteIdToMove = selectedNoteId;
			void manager.getNoteOrder().then((order) => {
				const normalized = noteIdToMove.trim();
				if (!normalized) return;
				const arr = order.toArray();
				const idx = arr.findIndex((id) => id.trim() === normalized);
				if (idx <= 0) return;
				const ydoc = (order as unknown as { doc: import('yjs').Doc }).doc;
				ydoc.transact(() => {
					order.delete(idx, 1);
					order.insert(0, [normalized]);
				});
			});
		}
	};
	const selectedQuickCreateCollectionOption = selectedNoteId && openDoc && selectedNewNoteCollectionSeed && !selectedNoteReadOnly
		? {
			label: selectedNewNoteCollectionSeed.label,
			checked: selectedNoteMetadata.collectionId === selectedNewNoteCollectionSeed.collectionId,
			onChange: (next: boolean) => {
				assignNoteToCollection(openDoc, next ? selectedNewNoteCollectionSeed.collectionId : null);
			},
		}
		: undefined;
	const mobileSidebarVisualProgress = clampMobileSidebarProgress(mobileSidebarProgress);
	const isMobileSidebarActive = mobileSidebarVisualProgress > 0.001;
	const mobileShellStyle = {
		['--mobile-sidebar-open-progress' as const]: mobileSidebarVisualProgress.toFixed(4),
		['--app-mobile-search-viewport-offset' as const]: `${mobileSearchViewportOffsetTop}px`,
	} as React.CSSProperties;
	const blurPx = (mobileSidebarVisualProgress * 4).toFixed(2);
	const mobileSidebarBackdropStyle = {
		opacity: mobileSidebarVisualProgress,
		backdropFilter: `blur(${blurPx}px)`,
		WebkitBackdropFilter: `blur(${blurPx}px)`,
		pointerEvents: isMobileSidebarOpen && !isMobileSidebarDragging ? 'auto' : 'none',
	} as React.CSSProperties;

	// The row above the grid used to always show the workspace name, which took a whole row of a
	// phone screen to say something the sidebar already says. It's gone, so the row now only exists
	// when the view is NOT the plain one: a filter or sort, Trash/Archive/Images/Documents with their
	// way out, held-back changes from other people, or Bubble view's zoom. With none of those it
	// takes no space at all, and the cards start right under the header.
	const isSpecialScopeView = sidebarView === 'trash' || sidebarView === 'archive' || sidebarView === 'images' || sidebarView === 'documents';
	const showsPendingChangesChip = pendingNoteChangeSummary.structural > 0 && !isEditorOverlayOpen && isNoteGridSurfaceActive;
	const showsBubbleZoomChip = viewMode === 'bubble' && sidebarView !== 'images' && sidebarView !== 'documents';
	const showsFilterChips = (viewMode !== 'bubble' || sidebarView === 'images' || sidebarView === 'documents') && activeFilterChips.length > 0;
	const showsSpecialViewChip = !showsBubbleZoomChip && activeFilterChips.length === 0 && isSpecialScopeView;
	const showsEmptyTrashAction = sidebarView === 'trash' && canEditActiveWorkspace;
	// Archive and Trash get a Select button (and Archive a "Move all to trash") beside Empty trash.
	// A Keep import can leave a thousand notes in Archive; one menu each is not a plan.
	const showsScopeSelectActions = canEditActiveWorkspace && noteSelectionAvailable && (sidebarView === 'archive' || sidebarView === 'trash');
	// The phone sidebar runs bottom-up, so what you reach for most sits under your thumb: the
	// workspace you're in at the very bottom, the full workspace list just above it, then the
	// filters, with Images/Documents/Archive/Trash as a row of shortcuts at the top. Groups open upward. The
	// layout itself is CSS on .is-bottom-up (order + column-reverse), so the rows' own logic is
	// untouched. Bubble view keeps the old layout: its sidebar is three rows, with nothing to reorder.
	// (Recent-workspace rows were tried here and taken out again: the + button's row already does
	// that job, one tap from the same thumb.)
	const sidebarBottomUp = isMobileViewport && viewMode !== 'bubble';
	const noteGridScopeRowEmpty = !showsPendingChangesChip
		&& !showsBubbleZoomChip
		&& !showsFilterChips
		&& !showsSpecialViewChip
		&& !showsEmptyTrashAction
		&& !showsScopeSelectActions;

	return (
		<>
		{appLockGate}
		{!splashGone && (
			<div
				className={`splash-overlay${gridReady ? ' splash-fade-out' : ''}`}
			>
				<div className="splash-content">
					<img className="splash-icon" src={headerIconSrc} alt="" aria-hidden="true" />
					<div className="splash-spinner" aria-hidden="true" />
					{/* Two stages, because a fraction needs a denominator. Until the registry has
					    synced we genuinely do not know how many notes there are, so stage one says
					    what is happening without inventing a total; stage two counts them off.
					    A bare spinner for the whole wait was the complaint. */}
					{!gridReady ? (
						<p className="splash-progress" role="status" aria-live="polite">
							{startupSyncStatus.registrySynced && startupSyncStatus.totalOrdered > 0 && startupSyncStatus.loaded < startupSyncStatus.totalOrdered
								? t('app.splashSyncProgress')
									.replace('{synced}', String(Math.min(startupSyncStatus.loaded, startupSyncStatus.totalOrdered)))
									.replace('{total}', String(startupSyncStatus.totalOrdered))
								: t('grid.loadingNotes')}
						</p>
					) : null}
					{!gridReady && startupLooksSlow ? (
						<p className="splash-slow" role="status" aria-live="polite">
							{t('app.splashSlowConnection')}
						</p>
					) : null}
				</div>
			</div>
		)}
		<div
			style={mobileShellStyle}
			className={`test-harness-root${themeId.startsWith('catppuccin-') ? ' theme-catppuccin' : ''}${
				isFabOpen ? ' fab-open' : ''
			}${noteSelection.active && noteSelectionAvailable ? ' note-selecting' : ''}${sidebarIsCollapsed ? ' sidebar-collapsed' : ''}${isMobileSidebarOpen ? ' mobile-sidebar-open' : ''}${isMobileSidebarActive ? ' mobile-sidebar-active' : ''}${isEditorOverlayOpen ? ' editor-open' : ''}${isIosStandalonePwa ? ' ios-standalone-pwa' : ''}${isAndroidStandalonePwa ? ' android-standalone-pwa' : ''}${
				// Landscape branch: expose a root class so CSS can hard-disable the
				// portrait header morph transitions during rotation.
				isMobileLandscape ? ' mobile-landscape' : ''
			}`}
		>
			<header ref={headerRef} className="app-header">
				{isMobileViewport ? (
					<>
						<div className="app-header-toprow mobile-toprow">
							<button
								ref={sidebarToggleButtonRef}
								type="button"
								className="app-icon-button mobile-sidebar-btn"
								onClick={toggleSidebar}
								aria-label={isMobileSidebarOpen ? t('common.close') : t('app.expandSidebar')}
								title={isMobileSidebarOpen ? t('common.close') : t('app.expandSidebar')}
							>
								<FontAwesomeIcon icon={faTableColumns} />
							</button>
								<span className={`app-header-logo-stack mobile-app-icon is-${headerConnectionState}`} aria-hidden="true">
									<img className="app-header-logo" src={headerIconSrc} alt="" />
									<span className="app-header-connection-line" />
									<span className="app-header-beta-mark">{t('app.betaMark')}</span>
								</span>
							<button
								type="button"
								className={`app-icon-button mobile-search-btn${isMobileSearchOpen ? ' is-active' : ''}`}
								onClick={() => {
									if (isMobileSearchOpen) {
										closeMobileSearch();
										return;
									}
									openMobileSearch();
								}}
								aria-label={isMobileSearchOpen ? t('common.close') : t('app.globalSearchPlaceholder')}
								aria-pressed={isMobileSearchOpen}
								title={isMobileSearchOpen ? t('common.close') : t('app.globalSearchPlaceholder')}
							>
								<FontAwesomeIcon icon={isMobileSearchOpen ? faXmark : faMagnifyingGlass} />
							</button>
							<button
								type="button"
								className="app-icon-button app-notification-button mobile-notification-btn"
								onClick={openShareNotifications}
								aria-label={t('prefs.notifications')}
								title={t('prefs.notifications')}
							>
								<FontAwesomeIcon icon={faBell} />
								{totalNotificationCount > 0 ? (
									<span className="app-notification-badge" aria-hidden="true">
										{totalNotificationCount > 99 ? '99+' : totalNotificationCount}
									</span>
								) : null}
							</button>
							<button
								ref={viewModeToggleButtonRef}
								type="button"
								className={`app-icon-button mobile-appgrid-btn${isViewModePickerOpen ? ' is-active' : ''}`}
								onClick={toggleViewModePicker}
								aria-label={t('app.chooseView')}
								aria-pressed={isViewModePickerOpen}
								title={selectedViewModeOption.label}
							>
								{renderViewModeOptionIcon(selectedViewModeOption)}
								{renderInboxBadge()}
							</button>
							<button
								type="button"
								className="avatar-trigger mobile-avatar-btn"
								onClick={openPreferences}
								aria-label={t('prefs.title')}
								title={t('prefs.title')}
							>
								{authProfileImage ? <img className="avatar-img" src={authProfileImage} alt="" /> : <span aria-hidden="true">👤</span>}
							</button>
						</div>
						{/* Inert while closed: it's only see-through then, and an invisible field shouldn't be able to take the focus. */}
						<div className={`app-header-searchrow mobile-searchrow${isMobileSearchOpen ? ' is-open' : ''}`} inert={!isMobileSearchOpen}>
							<div className="mobile-search-overlay">
								<input
									ref={mobileSearchInputRef}
									type="search"
									name="global-search-mobile"
									autoComplete="off"
									autoCorrect="off"
									autoCapitalize="none"
									spellCheck={false}
									data-bwignore="true"
									data-lpignore="true"
									data-1p-ignore="true"
									className="app-header-search-input"
									value={searchQuery}
									onChange={(event) => setSearchQuery(event.target.value)}
									onKeyDown={(event) => {
										if (event.key === 'Escape') closeMobileSearch();
									}}
									placeholder={t('app.globalSearchPlaceholder')}
									aria-label={t('app.globalSearchPlaceholder')}
								/>
								<button
									type="button"
									className="app-icon-button mobile-search-close"
									onClick={clearSearchAndClose}
									aria-label={t('common.close')}
									title={t('common.close')}
								>
									<FontAwesomeIcon icon={faXmark} />
								</button>
							</div>
						</div>
					</>
				) : (
					<>
						<div className="app-header-left">
							<button
								ref={sidebarToggleButtonRef}
								type="button"
								className="app-icon-button"
								onClick={toggleSidebar}
								aria-label={sidebarIsCollapsed ? t('app.expandSidebar') : t('app.collapseSidebar')}
								title={sidebarIsCollapsed ? t('app.expandSidebar') : t('app.collapseSidebar')}
							>
								<FontAwesomeIcon icon={faTableColumns} />
							</button>
								<span className={`app-header-logo-stack is-${headerConnectionState}`} aria-hidden="true">
									<img className="app-header-logo" src={headerIconSrc} alt="" />
									<span className="app-header-connection-line" />
									<span className="app-header-beta-mark">{t('app.betaMark')}</span>
								</span>
						</div>
						<div className="app-header-search">
							<div className="app-header-search-field">
								<input
									type="search"
									name="global-search"
									autoComplete="off"
									autoCorrect="off"
									autoCapitalize="none"
									spellCheck={false}
									data-bwignore="true"
									data-lpignore="true"
									data-1p-ignore="true"
									className="app-header-search-input"
									value={searchQuery}
									onChange={(event) => setSearchQuery(event.target.value)}
									onKeyDown={(event) => {
										if (event.key === 'Escape' && searchQuery.trim()) clearSearch();
									}}
									placeholder={t('app.globalSearchPlaceholder')}
									aria-label={t('app.globalSearchPlaceholder')}
								/>
								{searchQuery.trim() ? (
									<button
										type="button"
										className="app-header-search-clear"
										onClick={clearSearch}
										aria-label={t('common.close')}
										title={t('common.close')}
									>
										<FontAwesomeIcon icon={faXmark} />
									</button>
								) : null}
							</div>
						</div>
						<div className="app-header-right">
							<button
								type="button"
								className="app-icon-button app-notification-button"
								onClick={openShareNotifications}
								aria-label={t('prefs.notifications')}
								title={t('prefs.notifications')}
							>
								<FontAwesomeIcon icon={faBell} />
								{totalNotificationCount > 0 ? (
									<span className="app-notification-badge" aria-hidden="true">
										{totalNotificationCount > 99 ? '99+' : totalNotificationCount}
									</span>
								) : null}
							</button>
							<button
								ref={viewModeToggleButtonRef}
								type="button"
								className={`app-icon-button${isViewModePickerOpen ? ' is-active' : ''}`}
								onClick={toggleViewModePicker}
								aria-label={t('app.chooseView')}
								aria-pressed={isViewModePickerOpen}
								title={selectedViewModeOption.label}
							>
								{renderViewModeOptionIcon(selectedViewModeOption)}
								{renderInboxBadge()}
							</button>
							<button
								type="button"
								className="avatar-trigger"
								onClick={openPreferences}
								aria-label={t('prefs.title')}
								title={t('prefs.title')}
							>
								{authProfileImage ? <img className="avatar-img" src={authProfileImage} alt="" /> : <span aria-hidden="true">👤</span>}
							</button>
						</div>
					</>
				)}
				{/* Keep the chooser anchored under the header controls so desktop and
				    installed-PWA layouts reuse the same safe-area geometry. */}
				<div ref={viewModePickerRef} className={`app-header-viewrow${isViewModePickerOpen ? ' is-open' : ''}`}>
					<div className="app-header-view-actions" role="group" aria-label={t('app.chooseView')}>
						{viewModeOptions.map((option) => (
							<button
								key={option.mode}
								type="button"
								className={`app-icon-button app-view-mode-option${viewMode === option.mode ? ' is-selected' : ''}`}
								onClick={() => selectViewMode(option.mode)}
								aria-label={option.label}
								title={option.label}
							>
								{renderViewModeOptionIcon(option)}
								{option.mode === 'inbox' ? renderInboxBadge() : null}
							</button>
						))}
					</div>
				</div>
			</header>

			{hasGlobalSearchResults && isMobileViewport ? (
				<>
					{/* Dims the grid so the results read as a layer above it rather than text sitting
					    on top of other text. It has to be its own element rather than a pseudo-element
					    on the surface: the surface is z-index 121 and so makes a stacking context, so
					    anything inside it — even at z-index -1 — still paints above the search input
					    row at 120 and would dim the field you are typing into. Inert on purpose;
					    dismissal stays with the X button, which is the behaviour that already exists. */}
					<div className="mobile-search-results-backdrop" aria-hidden="true" />
					<div className="mobile-search-results-surface">{renderGlobalSearchResults('global-search-results--mobile')}</div>
				</>
			) : null}

			{isMobileViewport && isMobileSidebarActive ? (
				<button
					type="button"
					className="mobile-sidebar-backdrop"
					style={mobileSidebarBackdropStyle}
					onPointerUp={(event) => closeBackdropFromPointerEvent(event, closeMobileSidebar)}
					onClick={(event) => {
						if (event.defaultPrevented) return;
						closeMobileSidebar();
					}}
					aria-label={t('common.close')}
				/>
			) : null}

			<div className={`app-shell${sidebarIsCollapsed ? ' sidebar-collapsed' : ''}`}>
				<aside
					ref={mobileSidebarRef}
					className={`app-sidebar${sidebarIsCollapsed ? ' is-collapsed' : ''}${isMobileSidebarOpen ? ' is-mobile-open' : ''}${isMobileSidebarDragging ? ' is-mobile-dragging' : ''}${sidebarBottomUp ? ' is-bottom-up' : ''}`}
					onClickCapture={() => {
						if (viewMode === 'inbox') {
							const target = lastContentViewModeRef.current;
							setViewMode(target);
							saveViewMode(target);
						}
					}}
				>
					<nav className="app-sidebar-nav" aria-label={t('grid.notes')}>
						{sidebarEntries.map((entry) => {
							const isGroup = entry.kind === 'group';
							const isOpen = entry.id === 'workspaces' && sidebarUsesBubbleSummaryMenus ? true : Boolean(sidebarGroupsOpen[entry.id]);
							const groupContent = sidebarGroupContent[entry.id] ?? [];
							const ariaLabel = entry.id === 'workspaces'
								? (sidebarUsesBubbleSummaryMenus
									? 'Workspaces'
									: sidebarBottomUp
										? t('app.sidebarWorkspaces')
										: `${t('workspace.sidebarTitle')}: ${activeWorkspaceName || t('workspace.unnamed')}`)
								: entry.label;
							// Bottom-up, the row that opens the workspace list sits right above the
							// current workspace, which already says "Workspace", so this one names what
							// it opens: the list of them.
							const label = sidebarBottomUp && entry.id === 'workspaces' ? t('app.sidebarWorkspaces') : entry.label;
							const isEntryActive =
								(entry.id === 'trash' && sidebarView === 'trash') ||
								(entry.id === 'archive' && sidebarView === 'archive') ||
								(entry.id === 'images' && sidebarView === 'images') ||
								(entry.id === 'documents' && sidebarView === 'documents') ||
								(entry.id === 'notes' && sidebarView === 'notes');
							return (
								<div key={entry.id} data-sidebar-entry={entry.id}>
									<button
										ref={(node) => {
											sidebarEntryButtonRefs.current[entry.id] = node;
										}}
										type="button"
										className={`app-sidebar-link${isGroup && isOpen ? ' is-open' : ''}${isEntryActive ? ' is-active' : ''}`}
										onClick={() => {
											// Expanding the rail is only the right response for a GROUP, whose
											// point is the list of children you can't see while collapsed.
											// A leaf — Notes, Trash, Images, Documents — has nothing to
											// expand into, so swallowing the click to open the sidebar made
											// you click twice to reach a view that was one click away, and
											// left you with a rail you hadn't asked to open. Leaves now fall
											// through to their own handlers below, which already do the
											// right thing on desktop.
											if (!isMobileViewport && sidebarIsCollapsed && isGroup) {
												if ((entry.id === 'collections' || entry.id === 'labels') && sidebarUsesBubbleSummaryMenus) {
													return;
												}
												if (entry.id === 'workspaces' && sidebarWorkspaces.length === 0) {
													void loadSidebarWorkspaces();
												}
												expandDesktopSidebarForEntry(entry.id, isGroup);
												return;
											}
											if (entry.id === 'workspaces') {
												if (sidebarUsesBubbleSummaryMenus) {
													if (sidebarIsCollapsed) {
														expandDesktopSidebarForEntry(entry.id, isGroup);
													}
													return;
												}
												if (isOpen) {
													closeWorkspaceSidebarGroup();
													return;
												}
												if (sidebarWorkspaces.length === 0) {
													void loadSidebarWorkspaces();
												}
												setSidebarGroupsOpen((prev) => ({ ...prev, workspaces: true }));
												return;
											}
											if ((entry.id === 'collections' || entry.id === 'labels') && sidebarUsesBubbleSummaryMenus) {
												return;
											}
											if (entry.id === 'trash' || entry.id === 'archive') {
												setActiveSharedFolder(null);
												if (isMobileViewport) {
													if (sidebarView !== entry.id) {
														openMobileSidebarHistoryView(entry.id);
													} else {
														closeMobileSidebar();
													}
												} else {
													setSidebarView(entry.id);
												}
												return;
											}
											if (entry.id === 'images' || entry.id === 'documents') {
												const nextView = entry.id === 'documents' ? 'documents' : 'images';
												setActiveSharedFolder(null);
												if (isMobileViewport) {
													if (sidebarView !== nextView) {
														openMobileSidebarHistoryView(nextView);
													} else {
														closeMobileSidebar();
													}
												} else {
													setSidebarView(nextView);
												}
												return;
											}
											if (entry.id === 'notes') {
												setActiveSharedFolder(null);
												setSidebarView('notes');
												setActiveCollectionId(null);
												setActiveLabelIds([]);
												setActiveReminderFilter('all');
												setActiveSortMode('manual');
												setActiveSortGrouping('none');
												if (isMobileViewport) closeMobileSidebar();
												return;
											}
											if (isGroup) {
												setSidebarGroupsOpen((prev) => ({ ...prev, [entry.id]: !Boolean(prev[entry.id]) }));
												return;
											}
											if (isMobileViewport) closeMobileSidebar();
										}}
										title={sidebarIsCollapsed ? ariaLabel : undefined}
										aria-label={ariaLabel}
										aria-expanded={isGroup ? isOpen : undefined}
									>
										<span className="sidebar-disclosure" aria-hidden="true">
											{isGroup ? <span className={`sidebar-disclosure-icon${isOpen ? ' is-open' : ''}`} /> : null}
										</span>
										<span className="sidebar-icon" aria-hidden="true">
											<FontAwesomeIcon icon={entry.icon as never} />
										</span>
										<span className={`sidebar-label${entry.sublabel ? ' has-sublabel' : ''}`}>
											{entry.sublabel ? <span className="sidebar-label-sublabel">{entry.sublabel}</span> : null}
											{label}
										</span>
									</button>

									{entry.id === 'workspaces' && !sidebarIsCollapsed ? (
										<SidebarWorkspacesMenu
											t={t}
											isOpen={isOpen}
											workspaceMenuRef={workspaceMenuRef}
											sidebarUsesBubbleSummaryMenus={sidebarUsesBubbleSummaryMenus}
											sidebarWorkspacesBusy={sidebarWorkspacesBusy}
											sidebarWorkspacesError={sidebarWorkspacesError}
											sidebarWorkspacesSorted={sidebarWorkspacesSorted}
											bubbleWorkspaceLegend={bubbleWorkspaceLegend}
											bubbleColorPickerWorkspaceId={bubbleColorPickerWorkspaceId}
											setBubbleColorPickerWorkspaceId={setBubbleColorPickerWorkspaceId}
											setBubbleColorPickerAnchorRect={setBubbleColorPickerAnchorRect}
											authWorkspaceId={authWorkspaceId}
											authUserId={authUserId}
											isMobileViewport={isMobileViewport}
											isMobileSidebarOpen={isMobileSidebarOpen}
											sidebarView={sidebarView}
											setSidebarView={setSidebarView}
											filterSidebarView={filterSidebarView}
											sidebarGroupsOpen={sidebarGroupsOpen}
											setSidebarGroupsOpen={setSidebarGroupsOpen}
											sharedFolderNames={sharedFolderNames}
											activeSharedFolder={activeSharedFolder}
											setActiveSharedFolder={setActiveSharedFolder}
											setPendingSharedFolderReveal={setPendingSharedFolderReveal}
											closeWorkspaceSidebarGroup={closeWorkspaceSidebarGroup}
											closeMobileSidebar={closeMobileSidebar}
											openWorkspaceSwitcher={openWorkspaceSwitcher}
											openSendInviteForWorkspace={openSendInviteForWorkspace}
											activateWorkspaceFromSidebar={activateWorkspaceFromSidebar}
											persistSharedWorkspaceSelection={persistSharedWorkspaceSelection}
										/>
									) : null}

									{entry.id !== 'workspaces' && isGroup && (entry.id === 'collections' || groupContent.length > 0) && !sidebarIsCollapsed ? (
										<SidebarGroupMenu
											t={t}
											entry={entry}
											isOpen={isOpen}
											groupContent={groupContent}
											sidebarUsesBubbleSummaryMenus={sidebarUsesBubbleSummaryMenus}
											openCollectionManagementModal={openCollectionManagementModal}
											setActiveSharedFolder={setActiveSharedFolder}
											setSidebarView={setSidebarView}
											filterSidebarView={filterSidebarView}
											isMobileViewport={isMobileViewport}
											closeMobileSidebar={closeMobileSidebar}
											openLabelManagementModal={openLabelManagementModal}
											collectionTree={collectionTree}
											renderCollectionSidebarNodes={renderCollectionSidebarNodes}
											activeLabelIds={activeLabelIds}
											activeReminderFilter={activeReminderFilter}
											noteGridCollaboratorFilter={noteGridCollaboratorFilter}
											workspaceCollaborators={workspaceCollaborators}
											setNoteGridCollaboratorFilter={setNoteGridCollaboratorFilter}
											setActiveLabelIds={setActiveLabelIds}
											applyReminderSidebarFilter={applyReminderSidebarFilter}
											clearReminderSidebarFilter={clearReminderSidebarFilter}
										/>
									) : null}

									{entry.id === 'sorting' && !sidebarIsCollapsed ? (
										<SidebarSortingMenu
											t={t}
											isOpen={isOpen}
											sortingPrimaryItems={sortingPrimaryItems}
											sortingNestedGroups={sortingNestedGroups}
											activeSortMode={activeSortMode}
											setActiveSortMode={setActiveSortMode}
											sortDirectionByMode={sortDirectionByMode}
											setSortDirectionByMode={setSortDirectionByMode}
											activeSidebarFilterItem={activeSidebarFilterItem}
											activeSortGrouping={activeSortGrouping}
											setActiveSortGrouping={setActiveSortGrouping}
											sidebarGroupsOpen={sidebarGroupsOpen}
											setSidebarGroupsOpen={setSidebarGroupsOpen}
											setSidebarView={setSidebarView}
											filterSidebarView={filterSidebarView}
											isMobileViewport={isMobileViewport}
											closeMobileSidebar={closeMobileSidebar}
											clearSidebarSortMode={clearSidebarSortMode}
											clearSidebarFilters={clearSidebarFilters}
											clearSidebarGrouping={clearSidebarGrouping}
											applySidebarFilterSelection={applySidebarFilterSelection}
										/>
									) : null}
								</div>
							);
						})}
						{sidebarBottomUp ? (
							<div className="sidebar-section-divider" data-sidebar-slot="workspaces-divider" aria-hidden="true" />
						) : null}
					</nav>
				</aside>

				<main className={`app-main${noteGridScopeRowEmpty ? ' is-plain-view' : ''}`}>
					{/* Inbox now supports quick-create via the same sticky bar; bubble view keeps its scope/zoom chip but hides create buttons via the inner condition. */}
					{(sidebarView === 'notes' || isSpecialScopeView) ? (
						<div ref={topControlsRef} className="app-main-sticky">
							{sidebarView === 'notes' && viewMode !== 'bubble' && activeWorkspaceSystemKind !== 'SHARED_WITH_ME' ? (
						// Reserve the button-row height unconditionally so the grid
						// doesn't shift down when canCreateNotesInCurrentContext resolves.
						<div className="top-actions">
							<div className="top-actions-cluster">
								<button
									type="button"
									className="top-action-primary"
									disabled={!canCreateNotesInCurrentContext}
									onClick={() => void openCreateEditorForCurrentContext('text')}
								>
									<FontAwesomeIcon icon={faPlus} />
									{t('app.createNewNote')}
								</button>
								{/* Revealed on hover/focus of the cluster (see .top-actions-expand
								    in layout.css) so every action stays one click away — no menu
								    to open first — while collapsing to a single control at rest. */}
								<div className="top-actions-expand">
									<button
										type="button"
										className="top-action-icon"
										disabled={!canCreateNotesInCurrentContext}
										onClick={() => void openCreateEditorForCurrentContext('checklist')}
										aria-label={t('app.createNewChecklist')}
										title={t('app.createNewChecklist')}
									>
										<FontAwesomeIcon icon={faListCheck} />
									</button>
									<button
										type="button"
										className="top-action-icon"
										disabled={!canCreateNotesInCurrentContext}
										onClick={() => void openCreateEditorForCurrentContext('drawing')}
										aria-label={t('app.addNewDrawing')}
										title={t('app.addNewDrawing')}
									>
										<FontAwesomeIcon icon={faPenNib} />
									</button>
									<button
										type="button"
										className="top-action-icon"
										disabled={!canCreateNotesInCurrentContext}
										onClick={() => {
											setSidebarView('notes');
											setIsQuickReminderOpen(true);
										}}
										aria-label={t('app.createQuickReminder')}
										title={t('app.createQuickReminder')}
									>
										<FontAwesomeIcon icon={faBell} />
									</button>
								</div>
							</div>
								</div>
							) : null}

							<div className={`note-grid-scope${noteGridScopeRowEmpty ? ' is-empty' : ''}`} aria-live="polite">
								{/* Changes other people made, held back until the user asks for them.
								    A sibling of the filter chips rather than part of any of them, because
								    it has to show with or without a filter on. Hidden while an editor is
								    open so it never interrupts writing. */}
								{showsPendingChangesChip ? (
									<div className="note-grid-pending-wrap" ref={pendingChipWrapRef}>
										<div
											ref={pendingChipRef}
											className="note-grid-scope-chip is-interactive note-grid-pending-chip"
											role="button"
											tabIndex={0}
											aria-haspopup="dialog"
											aria-expanded={isPendingChangesOpen}
											aria-label={t('grid.pendingChangesAria').replace('{count}', String(pendingNoteChangeSummary.structural))}
											onClick={togglePendingChangesPanel}
											onKeyDown={(event) => {
												if (event.key !== 'Enter' && event.key !== ' ') return;
												event.preventDefault();
												togglePendingChangesPanel();
											}}
										>
											{/* The one-shot pulse is replayed by REMOUNTING this ring on each count
											    change. The `key` used to sit on the clickable div itself, which is a
											    hazard regardless of anything else: a browser only fires `click` when
											    pointerdown and pointerup land on the SAME element, so a count change
											    mid-press would destroy the element and swallow the press. Keeping the
											    interactive element mounted and replacing only this decoration costs
											    nothing. (Not the cause of the mobile bug below - that was the missing
											    touch handler.) */}
											<span
												key={pendingNoteChangeSummary.structural}
												className="note-grid-pending-pulse"
												aria-hidden="true"
											/>
											<FontAwesomeIcon icon={faArrowsRotate} />
											<span className="note-grid-pending-count">{pendingNoteChangeSummary.structural}</span>
										</div>
										{isPendingChangesOpen && pendingChangesPanelPos ? ReactDOM.createPortal(
											<div
												ref={pendingPanelRef}
												className="note-grid-pending-panel"
												role="dialog"
												aria-label={t('grid.pendingChangesTitle')}
												style={{
													top: pendingChangesPanelPos.top,
													left: pendingChangesPanelPos.left,
													width: pendingChangesPanelPos.width,
												}}
											>
												<p className="note-grid-pending-breakdown">
													{t('grid.pendingChangesBreakdown')
														.replace('{new}', String(pendingNoteChangeSummary.added))
														.replace('{removed}', String(pendingNoteChangeSummary.removed))}
												</p>
												<button
													type="button"
													className="note-grid-pending-apply"
													onClick={() => {
														flushPendingNoteChanges();
														setIsPendingChangesOpen(false);
													}}
												>
													{t('grid.pendingChangesShow')}
												</button>
											</div>,
											document.body
										) : null}
									</div>
								) : null}
								{showsBubbleZoomChip ? (
									<div className="note-grid-scope-chip">
										<BubbleZoomSlider
											min={BUBBLE_ZOOM_MIN}
											max={BUBBLE_ZOOM_MAX}
											value={bubbleZoom}
											onChange={setBubbleZoom}
											ariaLabel="Bubble zoom"
										/>
									</div>
								) : showsSpecialViewChip ? (
									<div className="note-grid-scope-chip is-clearable">
										<ScrollingScopeChipLabel value={noteGridScopeLabel} />
										<button
											type="button"
											className="note-grid-scope-clear"
											onClick={exitSpecialSidebarView}
											aria-label={t('common.close')}
										>
											<FontAwesomeIcon icon={faXmark} />
										</button>
									</div>
								) : null}
								{showsFilterChips ? activeFilterChips.map((chip) => (
									<div
										key={chip.key}
										className={`note-grid-scope-chip is-clearable${chip.onPrimaryAction ? ' is-interactive' : ''}`}
										onClick={chip.onPrimaryAction}
										onKeyDown={(event) => {
											if (!chip.onPrimaryAction) return;
											if (event.key !== 'Enter' && event.key !== ' ') return;
											event.preventDefault();
											chip.onPrimaryAction();
										}}
										role={chip.onPrimaryAction ? 'button' : undefined}
										tabIndex={chip.onPrimaryAction ? 0 : undefined}
										aria-label={chip.onPrimaryAction ? chip.primaryAriaLabel : undefined}
									>
										<ScrollingScopeChipLabel title={chip.title} value={chip.value} />
										<button
											type="button"
											className="note-grid-scope-clear"
											onClick={(event) => {
																	// Keep clear/remove behavior independent from chip primary action.
												event.stopPropagation();
												chip.onClear();
											}}
											aria-label={t('common.close')}
										>
											<FontAwesomeIcon icon={faXmark} />
										</button>
									</div>
								)) : null}
								{showsEmptyTrashAction || showsScopeSelectActions ? (
									<div className="note-grid-scope-actions">
										{showsScopeSelectActions && !noteSelection.active ? (
											<button
												type="button"
												className="note-grid-scope-actionButton"
												onClick={() => noteSelection.start()}
											>
												{t('selection.select')}
											</button>
										) : null}
										{showsScopeSelectActions && sidebarView === 'archive' ? (
											<button
												type="button"
												className="note-grid-scope-actionButton"
												onClick={() => void runNoteBatch('trashAll', noteSelection.getVisibleIds())}
												disabled={batchProgress !== null}
											>
												{t('selection.trashAll')}
											</button>
										) : null}
										{showsEmptyTrashAction ? (
											<button
												type="button"
												className="note-grid-scope-actionButton"
												onClick={() => void handleEmptyTrashNow()}
												disabled={emptyTrashBusy}
											>
												{emptyTrashBusy ? t('common.loading') : t('app.emptyTrashNow')}
											</button>
										) : null}
									</div>
								) : null}

							</div>
								{hasGlobalSearchResults && !isMobileViewport ? renderGlobalSearchResults('global-search-results--sticky') : null}
						</div>
					) : null}

					<section className="editor-panel">
						{/* Branch: text editor open. */}
						{editorMode === 'text' ? <TextEditor onSave={onSaveText} onCancel={closeCreateEditor} toolbarMode={editorToolbarModePref} showMarkdownToggleEnabled={showMarkdownTogglePref} /> : null}
						{/* Branch: checklist editor open. */}
						{editorMode === 'checklist' ? (
							<ChecklistEditor
								onSave={onSaveChecklist}
								onCancel={closeCreateEditor}
								onShowBriefDialog={showBriefDialog}
								initialShowCompleted={checklistShowCompletedPref}
								allowQuickDelete={quickDeleteChecklistPref}
								toolbarMode={editorToolbarModePref}
								onShowCompletedChange={(next) => {
									commitChecklistShowCompletedPref(next);
								}}
								authUserId={authUserId}
							/>
						) : null}
					</section>

				{/* An encrypted workspace without its keys here says so in the grid's place, and offers the two ways in. */}
				{isNoteGridSurfaceActive && personChecks.takesOverGrid ? personChecks.panel : null}
				{isNoteGridSurfaceActive && encryptedWorkspaceLockedHere && !personChecks.takesOverGrid ? (
					<EncryptedWorkspaceLocked
						t={t}
						workspaceName={activeEncryptedWorkspaceName || t('workspace.unnamed')}
						devices={deviceChecks.devices}
						online={!authOfflineMode && connection.state !== 'offline'}
						fingerprint={deviceChecks.fingerprint}
						outOfDate={deviceChecks.outOfDateHere}
						archived={deviceChecks.archivedHere}
						onFoundPhrase={() => deviceChecks.findOldPhrase(authWorkspaceId ? { id: authWorkspaceId, name: activeEncryptedWorkspaceName || '' } : null)}
						onDelete={() => { if (authWorkspaceId) deviceChecks.deleteLocked(authWorkspaceId, activeEncryptedWorkspaceName || t('workspace.unnamed')); }}
						onUseFingerprint={deviceChecks.unlockWithFingerprint}
						onUseDevice={() => deviceChecks.setUp('device', authWorkspaceId ? { id: authWorkspaceId, name: activeEncryptedWorkspaceName || '' } : null)}
						onUsePhrase={() => deviceChecks.setUp('phrase', authWorkspaceId ? { id: authWorkspaceId, name: activeEncryptedWorkspaceName || '' } : null)}
					/>
				) : null}
				{/* NoteGrid stays mounted in bubble/inbox mode (display:none) so DocumentManager keeps docs loaded. */}
				<div style={{ display: isNoteGridSurfaceActive && !encryptedWorkspaceLockedHere && !personChecks.takesOverGrid ? undefined : 'none', position: 'relative' }}>
					<NoteGrid
						key={stableWorkspaceKeyRef.current}
						// Width behavior (desktop vs mobile, portrait/landscape) is centralized in NoteGrid.
						authUserId={authUserId}
						themeId={themeId}
						activeWorkspaceId={authWorkspaceId}
						selectedNoteId={selectedNoteId}
						canEditWorkspaceContent={canEditActiveWorkspace}
						sharedNotes={sidebarView === 'trash' ? [] : visibleSharedPlacements}
						sharedPlacementsHydrated={sharedPlacementsHydrated && sharedWorkspacesPrefetchInformed}
						activeCollaboratorFilter={noteGridCollaboratorFilter}
						activeCollectionId={activeCollectionId}
						activeLabelIds={activeLabelIds}
						collections={collections}
						labels={labels}
						reminderFilter={activeReminderFilter}
						noteReminderByDocId={noteReminderByDocId}
						sortMode={activeSortMode}
						sortDirection={activeSortDirection}
						sortGrouping={activeSortGrouping}
						refreshCollaboratorsToken={collaborationRefreshToken}
						maxCardHeightPx={maxCardHeightPx}
						noteCardFontScale={clampFontScale(noteCardFontScalePref)}
						noteCardCheckboxInteractions={noteCardCheckboxInteractionsPref}
						noteCardLinkInteractions={noteCardLinkInteractionsPref}
						noteCardCompletedInteractions={noteCardCompletedInteractionsPref}
						noteCardBannerTitlePosition={noteCardBannerTitlePositionPref}
						// When the trash view is active, NoteGrid switches to rendering trashed notes.
						showTrashed={sidebarView === 'trash'}
						showArchived={sidebarView === 'archive'}
						onAddCollaborator={canEditActiveWorkspace ? openCollaboratorModalForNote : undefined}
						onAddImage={openNoteImageModal}
						onAddDrawing={(noteId) => {
							void createAttachedDrawing(noteId);
						}}
						onAddReminder={openNoteReminderModal}
						onAddToCollection={openNoteCollectionModal}
						onAddLabels={openNoteLabelsModal}
						onBannerPickerOpenChange={setIsNoteBannerPickerOpen}
						selection={noteSelectionAvailable ? noteSelection : null}
						onTrashNote={(noteId) => {
							void onDeleteSelectedNote(noteId);
						}}
						onLeaveSharedNote={leaveSharedNoteFromMenu}
						onMoveToWorkspace={(noteId, title) => openMoveNoteModal(noteId, title)}
						onExportNote={(noteId) => void exportNote(manager, noteId)}
						onSetNoteArchived={(noteId, archived) => void setNoteArchived(noteId, archived)}
						onOpenAttachmentBrowser={openNoteAttachmentBrowser}
						onSelectCollaboratorFilter={setNoteGridCollaboratorFilter}
						// Tapping a chip on an archived card filters the archive, rather than leaving it.
						onSelectCollectionFilter={(collectionId) => {
							if (sidebarView !== 'archive') setSidebarView('notes');
							setActiveCollectionId(collectionId);
						}}
						onToggleLabelFilter={(labelId) => {
							if (sidebarView !== 'archive') setSidebarView('notes');
							setActiveLabelIds((current) => current.includes(labelId) ? current.filter((entry) => entry !== labelId) : [...current, labelId]);
						}}
									canReorder={canEditActiveWorkspace && !noteGridCollaboratorFilter && !activeCollectionId && activeLabelIds.length === 0 && activeReminderFilter === 'all' && activeSortMode === 'manual' && activeSortGrouping === 'none' && sidebarView === 'notes'}
									emptyStateLabel={noteGridEmptyStateLabel}
								onTouchReorderEnd={() => {
										if (viewMode === 'list' || viewMode === 'strip') {
											setSelectedNoteId(null);
										}
								}}
						onSelectNote={(id) => {
							// The card that was tapped is where the editor grows from (Motion/noteEditorMorph.ts).
							captureNoteMorphOrigin(id);
							// Branch: selecting a note should close the create editor.
							openNoteEditor(id, { replaceTop: editorMode !== 'none' });
						}}
						// onViewportReady fires as soon as the viewport-visible cards are
						// measured and stable — much sooner than onReady on large workspaces.
						// Use it only for true cold starts. Warm starts and workspace switches
						// wait for onReady so cached hydration/repack tail and late chip rows
						// remain hidden behind the splash.
						// Pins, card size and text size decide the first screen, so it waits for them.
						preferencesReady={gridPrefsApplied}
						onViewportReady={() => {
							if (splashDismissMode !== 'viewport') return;
							setGridReady(true);
							if (splashGone) return;
							// Give the CSS fade-out transition 500 ms to complete,
							// then unmount the overlay node entirely.
							clearTimeout(splashTimerRef.current);
							splashTimerRef.current = window.setTimeout(() => setSplashGone(true), 500);
						}}
						// onReady fires after ALL docs are loaded and the full layout has
						// settled. Warm starts and workspace switches dismiss here; cold
						// starts have usually already faded out via onViewportReady.
						onReady={() => {
							setGridReady(true);
							if (!splashGoneRef.current) {
								clearTimeout(splashTimerRef.current);
								splashTimerRef.current = window.setTimeout(() => setSplashGone(true), 500);
							}
						}}
						// Layout animations are managed internally by NoteGrid
						// (held until allDocsLoaded, then enabled after 2 rAFs).
						enableLayoutAnimations={true}
						// Device ID scopes the height cache so skeleton cards render
						// at the correct size for this device/viewport combination.
						deviceId={deviceId}
						layoutDensityKey={noteGridLayoutDensityKey}
						viewMode={viewMode === 'bubble' ? 'card' : viewMode}
						debugHostViewMode={viewMode}
						debugTransitionTraceId={viewTransitionTraceId}
						isVisible={viewMode !== 'bubble' && sidebarView !== 'images' && sidebarView !== 'documents'}
						hiddenNoteId={draftNoteId}
						listScrollAnchor={listScrollAnchor}
						onListScrollAnchorApplied={handleListScrollAnchorApplied}
						loadDrawingDoc={loadDrawingDoc}
						withheldNoteIds={withheldNoteIds}
						leavingNoteIds={batchLeavingIds}
						heldRemovedNoteIds={heldRemovedNoteIds}
						onNoteTrashedRemotely={handleNoteTrashedRemotely}
						onWithheldNoteResolved={handleWithheldNoteResolved}
						onNoteRestored={handleNoteRestored}
						pendingCardChanges={pendingCardChanges}
						onSyncProgress={(pending, detail) => {
							if (detail) {
								setStartupSyncStatus({
									pending,
									loaded: detail.loaded,
									totalOrdered: detail.totalOrdered,
									registrySynced: detail.registrySynced,
									digestShellCount: detail.digestShellCount,
									connectionState: detail.connectionState,
								});
							}
						}}
				/>
				</div>
				{sidebarView === 'images' ? (
					<WorkspaceImagesGallery
						authUserId={authUserId}
						collections={collections}
						labels={labels}
						activeCollectionId={activeCollectionId}
						activeLabelIds={activeLabelIds}
						activeCollaboratorFilter={noteGridCollaboratorFilter}
						reminderFilter={activeReminderFilter}
						noteReminderByDocId={noteReminderByDocId}
						sortMode={activeSortMode}
						sortDirection={activeSortDirection}
						sortGrouping={activeSortGrouping}
						refreshCollaboratorsToken={collaborationRefreshToken}
						sharedNotes={visibleSharedPlacements}
						searchQuery={deferredSearchQuery}
						onOpenNote={openNoteFromGallery}
					/>
				) : null}
				{sidebarView === 'documents' && viewMode !== 'bubble' && viewMode !== 'inbox' ? (
					<WorkspaceDocumentsGallery
						authUserId={authUserId}
						collections={collections}
						labels={labels}
						activeCollectionId={activeCollectionId}
						activeLabelIds={activeLabelIds}
						activeCollaboratorFilter={noteGridCollaboratorFilter}
						reminderFilter={activeReminderFilter}
						noteReminderByDocId={noteReminderByDocId}
						sortMode={activeSortMode}
						sortDirection={activeSortDirection}
						sortGrouping={activeSortGrouping}
						refreshCollaboratorsToken={collaborationRefreshToken}
						sharedNotes={visibleSharedPlacements}
						searchQuery={deferredSearchQuery}
						canEdit={canCreateNotesInCurrentContext}
						onOpenNote={openNoteFromGallery}
					/>
				) : null}
				{/* InboxView — activity feed for mentions and assignments */}
				{viewMode === 'inbox' && authUserId ? (
					<InboxView
						authUserId={authUserId}
						themeId={themeId}
						iconSrc={inboxIconSrc}
						refreshToken={inboxRefreshToken}
						onMarkReminderDone={handleMarkReminderDone}
						onOpenReminderModal={openNoteReminderModal}
						onOpenNote={async (noteId, workspaceId, roomId, scrollToNodeId) => {
							const callId = ++openNoteFromActivityCallIdRef.current;
							const superseded = (): boolean => openNoteFromActivityCallIdRef.current !== callId;
							setPendingMentionScrollNodeId(scrollToNodeId ?? null);
							if (noteId.startsWith('shared-placement:')) {
								// Pre-register the alias so DocumentManager can route immediately.
								if (roomId) ensureManualRoomAlias(noteId, roomId);
								// The refresh used to be awaited here so the access-lost guard effect
								// wouldn't mistake a not-yet-loaded placement for a revoke. It no longer
								// has to be: that effect returns early for any note we hold a manual room
								// alias for (set on the line above), waits out an in-flight refresh, and
								// only fires after a confirmation delay. So the reconciliation can happen
								// behind the open instead of in front of it — on a slow link that await was
								// several seconds of staring at the inbox.
								void refreshNoteShareStateRef.current();
								if (superseded()) return;
								// No getDocWithSync here either: the editor's own load effect calls it, and
								// it returns on IndexedDB hydration rather than waiting for the socket.
								openNoteEditor(noteId);
								return;
							}
							if (workspaceId && workspaceId !== authWorkspaceId) {
								// Previously accepted cross-workspace note: find the alias. Alias
								// notes live in the recipient's OWN (currently active) workspace,
								// so no workspace switch is needed to open them.
								const placement = sharedPlacements.find(
									(p) => p.sourceNoteId === noteId && p.sourceWorkspaceId === workspaceId
								);
								if (placement) {
									// The editor's load effect fetches the doc itself, offline-first.
									openNoteEditor(placement.aliasId);
									return;
								}
								// Direct cross-workspace mention (the user is a member of both
								// workspaces, not accessing this note through the share system) —
								// no alias exists. The note's Yjs room lives under
								// `${workspaceId}:${noteId}`, a different workspace than the one
								// currently active. Opening it by noteId alone while the wrong
								// workspace is active resolves to the wrong room — at best an
								// empty stub doc, at worst the server rejects the WS room as
								// "forbidden namespace" since sessions are authorized per
								// activated workspace (see DocumentManager / server.js Yjs WS
								// handler Do-Not-Touch notes), which crashed the app entirely.
								// Confirm access first when online (also catches trashed/deleted),
								// then switch the active workspace to the note's owner before
								// opening it — mirrors clicking that workspace in the sidebar.
								//
								// ...but ONLY if the reader is genuinely a member of that
								// workspace. access-check grants access for either membership or
								// an accepted share, and this branch used to treat both the same
								// and switch regardless. A share recipient isn't a member of the
								// sharer's workspace, so the switch landed them in a workspace
								// that the next /api/workspaces refresh didn't list — read as a
								// deleted workspace, which cleared the active workspace, showed
								// the "workspace no longer exists" notice and blanked the UI
								// (inbox cards included) until a manual reload. That's the whole
								// reason the server now says HOW access was granted.
								if (isNoteDenied(noteId)) return;
								let trashed = false;
								let accessVia: 'member' | 'collaborator' | null = null;
								try {
									const res = await fetch(`/api/notes/${encodeURIComponent(noteId)}/access-check`);
									if (superseded()) return;
									if (res.status === 404) {
										showBriefDialog(t('links.noteMissingToast'));
										return { noteMissing: true };
									}
									if (!res.ok) {
										markNoteDenied(noteId);
										return;
									}
									const body: { access?: boolean; trashed?: boolean; via?: string } = await res.json();
									trashed = Boolean(body?.trashed);
									if (body?.via === 'member' || body?.via === 'collaborator') accessVia = body.via;
								} catch {
									// Offline / network error: no reliable local signal exists for a
									// note whose room lives under a workspace that isn't currently
									// active (a cached doc, if any, would be keyed to whichever
									// workspace was active when it was last loaded — not necessarily
									// this one). Fall through and attempt the switch+open
									// optimistically; activateWorkspaceFromSidebar itself is
									// offline-safe (switches locally first).
								}
								if (superseded()) return;
								// Offline, or an older server that doesn't report `via` yet: the
								// workspace list we already hold is itself the membership answer,
								// since it only ever contains workspaces this user belongs to. An EMPTY
								// list means it hasn't loaded, not that the user belongs to nothing —
								// answering "not a member" off that would be guessing, so that one case
								// keeps the old behaviour.
								const knownWorkspaces = sidebarWorkspacesRef.current;
								const isWorkspaceMember = accessVia === 'member'
									|| (accessVia === null && (knownWorkspaces.length === 0 || knownWorkspaces.some((workspace) => workspace.id === workspaceId)));
								if (!isWorkspaceMember) {
									// Reached through the share system, not membership. The note has
									// to be opened as the alias sitting in the reader's OWN
									// workspace; there is no version of this where we send them
									// into someone else's workspace.
									const { placements } = await listSharedNotePlacements(authWorkspaceId ?? '')
										.catch(() => ({ placements: [] as SharedNotePlacement[] }));
									if (superseded()) return;
									const placementForNote = placements.find((p) => p.sourceNoteId === noteId && p.sourceWorkspaceId === workspaceId)
										?? placements.find((p) => p.sourceNoteId === noteId)
										?? sharedPlacementsRef.current.find((p) => p.sourceNoteId === noteId && p.sourceWorkspaceId === workspaceId)
										?? null;
									if (!placementForNote) {
										// Access exists but nothing has been placed in this workspace
										// yet — i.e. the invitation is still sitting unaccepted.
										showBriefDialog(t('share.mentionNeedsAcceptToast'));
										return;
									}
									if (trashed) {
										showTrashedNoteLinkToast(noteId);
										return;
									}
									// Same order as the alias branch above: register the alias so
									// DocumentManager can route immediately, then let the refresh
									// land the placement in state so the access-lost guard effect
									// doesn't mistake it for a revoke.
									ensureManualRoomAlias(placementForNote.aliasId, placementForNote.roomId);
									void refreshNoteShareStateRef.current();
									if (superseded()) return;
									openNoteEditor(placementForNote.aliasId);
									return;
								}
								await activateWorkspaceFromSidebar(workspaceId);
								if (superseded()) return;
								if (trashed) {
									showTrashedNoteLinkToast(noteId);
									return;
								}
								openNoteEditor(noteId);
								return;
							}
							// Same-workspace mention — the common case, and the one every self-mention,
							// "X accepted your share" and assignment card goes through.
							//
							// This used to await an access-check before opening anything, which made
							// clicking a card network-FIRST in an offline-first app: on a slow mobile
							// link it was several seconds of nothing happening, and because that was a
							// bare fetch with no timeout or AbortController, a stalled request could
							// hold the open hostage far longer than that. The note is already on this
							// device. The only thing the server can add is "actually, it's gone", which
							// is rare and can be said afterwards.
							//
							// So: open from the local doc now, verify behind it, and correct if the
							// answer comes back bad. A trashed or deleted note briefly opens and then
							// closes itself with a toast, which is a far better trade than making
							// everyone wait for the common case to be confirmed fine.
							if (isNoteDenied(noteId)) return;
							if (unavailableNoteIdsRef.current.has(noteId)) {
								showBriefDialog(t('links.noteMissingToast'));
								return;
							}
							if (superseded()) return;
							openNoteEditor(noteId);
							void (async () => {
								const closeIfStillOpen = (): void => {
									setSelectedNoteId((current) => (current === noteId ? null : current));
								};
								try {
									const res = await fetchWithTimeout(`/api/notes/${encodeURIComponent(noteId)}/access-check`, {
										timeoutMs: INBOX_ACCESS_CHECK_TIMEOUT_MS,
										requestName: 'inbox-note-access-check',
									});
									if (superseded()) return;
									if (res.status === 404) {
										markNoteUnavailable(noteId);
										closeIfStillOpen();
										showBriefDialog(t('links.noteMissingToast'));
										return;
									}
									if (!res.ok) {
										markNoteDenied(noteId);
										return;
									}
									const body: { access?: boolean; trashed?: boolean } = await res.json();
									if (superseded()) return;
									if (body?.trashed) {
										closeIfStillOpen();
										showTrashedNoteLinkToast(noteId);
									}
								} catch {
									// Offline, or slower than the deadline: the local doc is the answer,
									// which is the entire point. Only act on what's knowable here — if
									// the cached copy says trashed, say so; otherwise leave it open.
									if (superseded()) return;
									const localDoc = manager.peekDoc(noteId);
									if (localDoc && Boolean(localDoc.getMap('metadata').get('trashed'))) {
										closeIfStillOpen();
										showTrashedNoteLinkToast(noteId);
									}
								}
							})();
						}}
						unavailableNoteIds={unavailableNoteIds}
						onAllArchived={bumpInboxRefreshToken}
						onActivityChanged={bumpInboxRefreshToken}
						pendingSelfMentions={pendingSelfMentions}
						onPendingDismissed={(id) => {
							dismissPendingSelfMention(id);
							setPendingSelfMentions(getPendingSelfMentions());
						}}
						onServerNodeIdsLoaded={(nodeIds) => {
							clearMatchedPendingSelfMentions(nodeIds);
							setPendingSelfMentions(getPendingSelfMentions());
						}}
					/>
				) : null}

				{/* BubbleView overlays the grid — NoteGrid stays mounted above (display:none) */}
				{viewMode === 'bubble' && sidebarView !== 'images' && authWorkspaceId ? (
						<BubbleView
							workspaces={sidebarWorkspaces as BubbleWorkspaceInfo[]}
							activeWorkspaceId={authWorkspaceId}
							authUserId={authUserId}
							sharedPlacements={visibleSharedPlacements}
							themeId={themeId}
							zoom={bubbleZoom}
							showTrashed={sidebarView === 'trash'}
							reminderFilter={activeReminderFilter}
							noteReminderByDocId={noteReminderByDocId}
							searchQuery={deferredSearchQuery}
							sidebarIsCollapsed={sidebarIsCollapsed}
							hiddenNoteId={draftNoteId}
							debugTransitionTraceId={viewTransitionTraceId}
							onSelectNote={handleBubbleNoteSelect}
							workspaceColorOverrides={bubbleWorkspaceColorOverrides}
						/>
					) : null}
				</main>
			</div>
			{crossWorkspaceNote ? (
				<CrossWorkspaceNoteModal
					noteId={crossWorkspaceNote.noteId}
					docId={crossWorkspaceDocId}
					workspaceId={crossWorkspaceNote.workspaceId}
					workspaceName={crossWorkspaceNote.workspaceName}
					themeId={themeId}
					authUserId={authUserId}
					websocketUrl={manager.getWebsocketUrl()}
					readOnly={crossWorkspaceReadOnly}
					onAddCollaborator={canOpenCrossWorkspaceCollaboratorModal ? ({ noteId, docId, title }) => openCollaboratorModalForNote(noteId, title, { docId, canManage: true }) : undefined}
					onAddImage={crossWorkspaceReadOnly ? undefined : ({ noteId, docId, title }) => openNoteImageModal(noteId, docId, title)}
					onAddDrawing={undefined}
					onAddReminder={crossWorkspaceReadOnly ? undefined : ({ noteId, docId, title }) => openNoteReminderModal(noteId, docId, title)}
					onAddToCollection={crossWorkspaceReadOnly ? undefined : ({ noteId, doc, docId, title }) => openNoteCollectionModal(noteId, title, { docId, doc })}
					onAddLabels={crossWorkspaceReadOnly ? undefined : ({ noteId, doc, docId, title }) => openNoteLabelsModal(noteId, title, { docId, doc })}
					onShowBriefDialog={showBriefDialog}
					initialShowCompleted={checklistShowCompletedPref}
					allowQuickDelete={quickDeleteChecklistPref}
					onLeaveSharedNote={crossWorkspacePlacement
						? () => leaveSharedNoteFromMenu(crossWorkspacePlacement.aliasId, crossWorkspacePlacement.roomId)
						: undefined}
					onClose={closeCrossWorkspaceNote}
				/>
			) : null}
			{bubbleColorPickerWorkspaceId && bubbleColorPickerAnchorRect ? (
				<BubbleWorkspaceColorPicker
					workspaceId={bubbleColorPickerWorkspaceId}
					anchorRect={bubbleColorPickerAnchorRect}
					themeId={themeId}
					selectedToken={bubbleWorkspaceColorOverrides[bubbleColorPickerWorkspaceId]}
					onPick={(token) => handleBubbleWorkspaceColorChange(bubbleColorPickerWorkspaceId, token)}
					onClose={() => {
						setBubbleColorPickerWorkspaceId(null);
						setBubbleColorPickerAnchorRect(null);
					}}
				/>
			) : null}
			{/* A document opened from a search result, without opening its note first. */}
			{searchDocumentView ? (
				(searchDocumentView.document.fileExtension || getNoteDocumentExtension(searchDocumentView.document.fileName, searchDocumentView.document.mimeType)) === 'pdf'
					|| (searchDocumentView.document.conversionStatus === 'COMPLETE' && Boolean(searchDocumentView.document.viewPdfUrl))
					? (
						<React.Suspense fallback={null}>
							<SearchResultPdfViewer
								document={searchDocumentView.document}
								authUserId={authUserId}
								canEdit={false}
								initialSearch={searchDocumentView.query}
								onClose={() => setSearchDocumentView(null)}
								onDownload={(target) => void downloadSearchDocument(target)}
							/>
						</React.Suspense>
					) : (
						<DocumentTextViewer
							document={searchDocumentView.document}
							conversionEnabled={getDocumentConversionEnabled()}
							onClose={() => setSearchDocumentView(null)}
							onDownload={(target) => void downloadSearchDocument(target)}
						/>
					)
			) : null}
			{/* A picture opened from a search result, with what matched in it. */}
			{searchImageView ? (
				<SearchImageMatchViewer
					matches={searchImageView.matches}
					startIndex={searchImageView.index}
					noteTitle={searchImageView.noteTitle}
					docId={searchImageView.docId}
					query={searchImageView.query}
					onClose={() => setSearchImageView(null)}
				/>
			) : null}
			<NoteMediaBrowserModal
				isOpen={noteAttachmentBrowserState?.kind === 'images'}
				docId={noteAttachmentBrowserState?.kind === 'images' ? noteAttachmentBrowserState.docId : null}
				doc={noteAttachmentBrowserState?.kind === 'images' ? activeAttachmentBrowserDoc : null}
				authUserId={authUserId}
				canEdit={noteAttachmentBrowserState?.kind === 'images' ? noteAttachmentBrowserState.canEdit : false}
				noteTitle={noteAttachmentBrowserState?.kind === 'images' ? noteAttachmentBrowserState.title : null}
				onClose={closeNoteAttachmentBrowser}
				onAddImage={noteAttachmentBrowserState?.kind === 'images' && noteAttachmentBrowserState.canEdit ? () => {
					closeNoteAttachmentBrowser();
					openNoteImageModal(noteAttachmentBrowserState.noteId, noteAttachmentBrowserState.docId, noteAttachmentBrowserState.title);
				} : undefined}
			/>
			<NoteLinkBrowserModal
				isOpen={noteAttachmentBrowserState?.kind === 'links'}
				docId={noteAttachmentBrowserState?.kind === 'links' ? noteAttachmentBrowserState.docId : null}
				doc={noteAttachmentBrowserState?.kind === 'links' ? activeAttachmentBrowserDoc : null}
				authUserId={authUserId}
				canEdit={noteAttachmentBrowserState?.kind === 'links' ? noteAttachmentBrowserState.canEdit : false}
				noteTitle={noteAttachmentBrowserState?.kind === 'links' ? noteAttachmentBrowserState.title : null}
				onClose={closeNoteAttachmentBrowser}
				onDeleteLink={noteAttachmentBrowserState?.kind === 'links' && noteAttachmentBrowserState.canEdit ? handleDeleteUrlPreviewFromBrowser : undefined}
				onAddUrlPreview={noteAttachmentBrowserState?.kind === 'links' && noteAttachmentBrowserState.canEdit ? handleAddUrlPreviewFromBrowser : undefined}
			/>
			<NoteDrawingBrowserModal
				isOpen={noteAttachmentBrowserState?.kind === 'drawings'}
				doc={noteAttachmentBrowserState?.kind === 'drawings' ? activeAttachmentBrowserDoc : null}
				canEdit={noteAttachmentBrowserState?.kind === 'drawings' ? noteAttachmentBrowserState.canEdit : false}
				noteTitle={noteAttachmentBrowserState?.kind === 'drawings' ? noteAttachmentBrowserState.title : null}
				onClose={closeNoteAttachmentBrowser}
				onAddDrawing={noteAttachmentBrowserState?.kind === 'drawings' && noteAttachmentBrowserState.canEdit ? () => {
					void createAttachedDrawing(noteAttachmentBrowserState.noteId);
				} : undefined}
				onOpenDrawing={noteAttachmentBrowserState?.kind === 'drawings' ? (drawingId) => openAttachedDrawing(noteAttachmentBrowserState.noteId, drawingId) : undefined}
				onDeleteDrawing={noteAttachmentBrowserState?.kind === 'drawings' && noteAttachmentBrowserState.canEdit ? (drawingId) => deleteAttachedDrawing(noteAttachmentBrowserState.noteId, drawingId) : undefined}
				loadDrawingDoc={noteAttachmentBrowserState?.kind === 'drawings' ? drawingBrowserLoadDoc : undefined}
			/>
			<NoteDocumentBrowserModal
				isOpen={noteAttachmentBrowserState?.kind === 'documents'}
				docId={noteAttachmentBrowserState?.kind === 'documents' ? noteAttachmentBrowserState.docId : null}
				doc={noteAttachmentBrowserState?.kind === 'documents' ? activeAttachmentBrowserDoc : null}
				authUserId={authUserId}
				canEdit={noteAttachmentBrowserState?.kind === 'documents' ? noteAttachmentBrowserState.canEdit : false}
				noteTitle={noteAttachmentBrowserState?.kind === 'documents' ? noteAttachmentBrowserState.title : null}
				onClose={closeNoteAttachmentBrowser}
				onShowBriefDialog={showBriefDialog}
			/>
			<NoteImageUploadModal
				isOpen={Boolean(noteImageModalState)}
				docId={noteImageModalState?.docId ?? null}
				authUserId={authUserId}
				offlineMode={authOfflineMode}
				noteTitle={noteImageModalState?.title ?? null}
				noteType={noteImageModalState?.noteType}
				onClose={closeNoteImageModal}
			/>
			{briefDialogMessage ? (
				<div className="brief-dialog" role="status" aria-live="polite">
					{briefDialogMessage}
				</div>
			) : null}

			{trashedNoteLinkToast ? (
				<div className="trashed-note-link-toast" role="status" aria-live="polite">
					<span className="trashed-note-link-toast-message">{t('links.noteTrashedToast')}</span>
					<button type="button" className="trashed-note-link-toast-restore" onClick={handleRestoreTrashedNoteLink}>
						{t('noteMenu.restoreNote')}
					</button>
					<button type="button" className="trashed-note-link-toast-dismiss" onClick={dismissTrashedNoteLinkToast} aria-label={t('common.close')}>
						✕
					</button>
				</div>
			) : null}

			{workspaceDeletedNotice ? (
				<div className="workspace-deleted-dialog-backdrop" role="presentation">
					<section className="workspace-deleted-dialog" role="dialog" aria-modal="true" aria-label={t('workspace.deletedTitle')}>
						<h2 className="workspace-deleted-dialog-title">{t('workspace.deletedTitle')}</h2>
						<p className="workspace-deleted-dialog-body">
							{workspaceDeletedNotice.hasOtherWorkspaces ? t('workspace.deletedMessage') : t('workspace.deletedMessageNoFallback')}
						</p>
						<div className="workspace-deleted-dialog-actions">
							{workspaceDeletedNotice.hasOtherWorkspaces ? (
								<button
									type="button"
									onClick={() => {
										setWorkspaceDeletedNotice(null);
										openWorkspaceSwitcher();
									}}
								>
									{t('workspace.chooseAnother')}
								</button>
							) : null}
							<button
								type="button"
								onClick={() => setWorkspaceDeletedNotice(null)}
							>
								{t('common.close')}
							</button>
						</div>
					</section>
				</div>
			) : null}

			{noteSelection.active && noteSelectionAvailable ? (
				<NoteSelectionBar
					scope={noteSelectionScope}
					count={noteSelection.ids.size}
					progress={batchProgress}
					onClose={noteSelection.exit}
					onSelectAll={noteSelection.selectAll}
					onSelectNone={noteSelection.selectNone}
					onInvert={noteSelection.invert}
					onTrash={() => void runNoteBatch('trash', [...noteSelection.ids])}
					onArchive={() => void runNoteBatch('archive', [...noteSelection.ids])}
					onUnarchive={() => void runNoteBatch('unarchive', [...noteSelection.ids])}
					onRestore={() => void runNoteBatch('restore', [...noteSelection.ids])}
					onDeleteForever={() => void runNoteBatch('deleteForever', [...noteSelection.ids])}
				/>
			) : null}

			{/* The + button would sit right on top of the selection bar, and a new note mid-pick makes no sense. */}
			{showMobileFab && !noteSelection.active ? (
				<MobileFab
					isOpen={isFabOpen}
					onToggle={toggleFab}
					onCreateReminder={handleFabCreateReminder}
					onCreateText={handleFabCreateText}
					onCreateChecklist={handleFabCreateChecklist}
					onCreateDrawing={handleFabCreateDrawing}
					fabIconSrc={fabIconSrc}
					userId={authUserId}
					deviceId={deviceId}
					t={t}
					workspaces={quickCreateWorkspaces}
					currentWorkspaceId={authWorkspaceId}
					onSelectWorkspace={handleQuickSwitchWorkspace}
				/>
			) : null}

			{/* Branch: selection exists but doc not yet loaded.
			   Mutual exclusion: suppress when a create editor is active to prevent
			   stacked overlays (both at z-index 220). */}
			{editorMode === 'none' && selectedNoteId && (!openDoc || openDocId !== selectedNoteId) ? (() => {
				// While an open is animating (from nothing selected to this note) the morph's surface
				// IS the loading state, so this goes see-through over it, and the words only turn up
				// if loading is genuinely slow. Opaque as before otherwise: reduced motion, or the
				// editor reloading for another note after a link, where nothing animates. On the
				// render that changes the selection the morph hasn't started yet, which is what the
				// committed-selection check covers.
				const isMorphing = !prefersReducedMotion()
					&& (committedSelectedNoteIdForMorphRef.current === null || isNoteOpenMorphing(selectedNoteId));
				return (
					<div role="presentation" style={{ position: 'fixed', inset: 0, zIndex: 220, background: isMorphing ? 'transparent' : 'var(--color-surface)' }}>
						<div
							className={isMorphing ? 'editor-loading-text-delayed' : undefined}
							style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', opacity: 0.35 }}
						>
							{t('app.loadingEditor')}
						</div>
					</div>
				);
			})() : null}
			{/* Branch: single active editor for the selected note.
			   Same mutual exclusion guard as above. */}
			{editorMode === 'none' && selectedNoteId && openDoc && openDocId === selectedNoteId ? (
				String(openDoc.getMap<any>('metadata').get('type') ?? 'text') === 'drawing' ? (
						<DrawingEditorLoader
							noteId={selectedNoteId}
							docId={selectedNoteDocId}
							themeId={themeId}
							doc={openDoc}
							awareness={manager.getAwareness(selectedNoteId)}
							onClose={closeNoteEditor}
							onSave={selectedNoteIsPendingNew ? saveDrawingEditor : closeNoteEditor}
							onDelete={onDeleteSelectedNote}
							onToggleArchived={toggleSelectedNoteArchived}
							onAddCollaborator={canOpenSelectedNoteCollaboratorModal ? () => openCollaboratorModalForNote(selectedNoteId, openDoc.getText('title').toString()) : undefined}
							onAddImage={selectedNoteReadOnly ? undefined : () => {
								if (!selectedNoteDocId) return;
								openNoteImageModal(selectedNoteId, selectedNoteDocId, openDoc.getText('title').toString(), 'drawing');
							}}
							onAddReminder={selectedNoteReadOnly ? undefined : () => {
								if (!selectedNoteDocId) return;
								openNoteReminderModal(selectedNoteId, selectedNoteDocId, openDoc.getText('title').toString());
							}}
							onAddToCollection={selectedNoteReadOnly ? undefined : () => openNoteCollectionModal(selectedNoteId, openDoc.getText('title').toString(), { docId: selectedNoteDocId, doc: openDoc })}
							onAddLabels={selectedNoteReadOnly ? undefined : () => openNoteLabelsModal(selectedNoteId, openDoc.getText('title').toString(), { docId: selectedNoteDocId, doc: openDoc })}
							onTogglePin={selectedNoteReadOnly ? undefined : toggleSelectedNotePin}
							isPendingNew={selectedNoteIsPendingNew}
							readOnly={selectedNoteReadOnly}
							userId={authUserId}
						/>
				) : (
					<NoteEditor
						noteId={selectedNoteId}
						docId={selectedNoteDocId}
						authUserId={authUserId}
						themeId={themeId}
						doc={openDoc}
						scrollToMentionNodeId={pendingMentionScrollNodeId}
						restoreDocumentId={restoreDocumentId}
						onRestoreDocumentHandled={clearRestoreDocumentId}
						quickCreateCollectionOption={selectedQuickCreateCollectionOption}
						onClose={closeNoteEditor}
						onSavePendingNew={selectedNoteIsPendingNew ? savePendingNewNoteAndClose : undefined}
						onDelete={onDeleteSelectedNote}
						onToggleArchived={toggleSelectedNoteArchived}
						isPendingNew={selectedNoteIsPendingNew}
						onAddCollaborator={canOpenSelectedNoteCollaboratorModal ? () => openCollaboratorModalForNote(selectedNoteId, openDoc.getText('title').toString()) : undefined}
						onAddImage={selectedNoteReadOnly ? undefined : () => {
							if (!selectedNoteDocId) return;
							const rawType = String(openDoc.getMap<any>('metadata').get('type') ?? '');
							const noteType = rawType === 'checklist' ? 'checklist' : rawType === 'drawing' ? 'drawing' : 'text' as const;
							openNoteImageModal(selectedNoteId, selectedNoteDocId, openDoc.getText('title').toString(), noteType);
						}}
						onAddDrawing={selectedNoteReadOnly ? undefined : () => {
							void createAttachedDrawing(selectedNoteId);
						}}
						onOpenDrawing={(drawingId) => openAttachedDrawing(selectedNoteId, drawingId)}
						onDeleteDrawing={selectedNoteReadOnly ? undefined : (drawingId) => deleteAttachedDrawing(selectedNoteId, drawingId)}
						loadDrawingDoc={(drawingId) => loadDrawingDoc(selectedNoteId, drawingId)}
						onAddReminder={selectedNoteReadOnly ? undefined : () => openNoteReminderModal(selectedNoteId, selectedNoteDocId, openDoc.getText('title').toString())}
						reminderAt={readReminderLookupValue(noteReminderByDocId, selectedNoteDocId, selectedNoteId)}
						reminderFired={readReminderFiredLookupValue(noteReminderFiredByDocId, selectedNoteDocId, selectedNoteId)}
						onMarkReminderDone={selectedNoteReadOnly ? undefined : () => handleMarkReminderDone(selectedNoteId, selectedNoteDocId, openDoc.getText('title').toString())}
						onAddToCollection={selectedNoteReadOnly ? undefined : () => openNoteCollectionModal(selectedNoteId, openDoc.getText('title').toString(), { docId: selectedNoteDocId, doc: openDoc })}
						onAddLabels={selectedNoteReadOnly ? undefined : () => openNoteLabelsModal(selectedNoteId, openDoc.getText('title').toString(), { docId: selectedNoteDocId, doc: openDoc })}
						onTogglePin={selectedNoteReadOnly ? undefined : toggleSelectedNotePin}
						onOpenNote={openLinkedNote}
						noteNavDepth={noteNavHistory.length - 1}
						onNavBack={noteNavHistory.length > 1 ? handleNoteNavBack : undefined}
						onNavForward={noteNavForwardStack.length > 0 ? handleNoteNavForward : undefined}
						canNavForward={noteNavForwardStack.length > 0}
						onShowBriefDialog={showBriefDialog}
						readOnly={selectedNoteReadOnly}
						initialShowCompleted={checklistShowCompletedPref}
						findQuery={noteFind && noteFind.noteId === selectedNoteId ? noteFind.query : null}
						onFindClose={() => setNoteFind(null)}
						allowQuickDelete={quickDeleteChecklistPref}
						toolbarMode={editorToolbarModePref}
						showMarkdownToggleEnabled={showMarkdownTogglePref}
						hideFormattingToolbar={Boolean(noteImageModalState)}
						onShowCompletedChange={(next) => {
							commitChecklistShowCompletedPref(next);
						}}
						onSelfMentionInserted={selectedNoteReadOnly ? undefined : (noteId, workspaceId, nodeId, noteTitle) => {
							const entry = addPendingSelfMention({
								noteId,
								workspaceId,
								nodeId,
								noteTitle,
								insertedAt: new Date().toISOString(),
								actorId: authUserId ?? '',
								actorName: null,
								actorAvatarUrl: authProfileImage,
							});
							setPendingSelfMentions((prev) => [entry, ...prev.filter((p) => p.id !== entry.id)]);
						}}
					/>
				)
			) : null}

			<PreferencesModal
					activeWorkspaceId={authWorkspaceId}
				isOpen={isPreferencesOpen}
				onClose={() => {
					if (goBackIfOverlayHistory()) return;
					setIsPreferencesOpen(false);
				}}
				onCloseDirect={closePreferencesDirectly}
				t={t}
				isLightTheme={isLightTheme(themeId)}
				quickDeleteChecklist={quickDeleteChecklistPref}
				showMarkdownToggle={showMarkdownTogglePref}
				editorToolbarMode={editorToolbarModePref}
				noteCardCheckboxInteractions={noteCardCheckboxInteractionsPref}
				noteCardLinkInteractions={noteCardLinkInteractionsPref}
				noteCardCompletedInteractions={noteCardCompletedInteractionsPref}
				deleteAfterDays={trashDeleteAfterDaysPref}
				installAvailable={pwaState.canInstall}
				installMethod={pwaState.installMethod}
				installBusy={pwaInstallBusy}
				onInstallApp={async () => {
					setPwaInstallBusy(true);
					try {
						const outcome = await promptInstallApp();
						if (outcome === 'accepted') {
							showBriefDialog(t('prefs.installAcceptedToast'));
						}
					} finally {
						setPwaInstallBusy(false);
					}
				}}
				onQuickDeleteChecklistChange={(next) => {
					commitQuickDeleteChecklistPref(next);
				}}
				onShowMarkdownToggleChange={(next) => {
					commitShowMarkdownTogglePref(next);
				}}
				onEditorToolbarModeChange={(next) => {
					commitEditorToolbarModePref(next);
				}}
				onNoteCardCheckboxInteractionsChange={(next) => {
					commitNoteCardCheckboxInteractionsPref(next);
				}}
				onNoteCardLinkInteractionsChange={(next) => {
					commitNoteCardLinkInteractionsPref(next);
				}}
				onNoteCardCompletedInteractionsChange={(next) => {
					commitNoteCardCompletedInteractionsPref(next);
				}}
				onDeleteAfterDaysChange={(next) => {
					setTrashDeleteAfterDaysPref(next);
					if (authStatus !== 'authed') return;
					if (authOfflineMode) return;
					void updateUserPreferences(deviceId, { deleteAfterDays: next });
				}}
				onOpenAppearance={openAppearanceFromPreferences}
				onOpenUser={openUserFromPreferences}
				connectionState={connection.state}
				deviceId={deviceId}
				onUserManagement={openUserManagementFromPreferences}
				isGlobalAdmin={isGlobalAdmin}
				showUserManagement={isGlobalAdmin}
				userManagementDisabled={isGlobalAdmin && isUserManagementOffline}
				showSendInvite={isGlobalAdmin}
				onSendInvite={openSendInviteFromPreferences}
				onSignOut={() => void confirmAndSignOut()}
				authUserId={authUserId}
				isSupporter={authIsSupporter}
				supporterShowPublic={authSupporterShowPublic}
				onSupporterVisibilityChange={(showPublic) => setAuthSupporterShowPublic(showPublic)}
				onInboxCleared={bumpInboxRefreshToken}
				onImportRequested={() => setIsImportFlowOpen(true)}
				encryptedWorkspaceIds={encryptedWorkspaceIds}
				recoveryOutOfDate={deviceChecks.recoveryOutOfDate}
				unsignedRemoval={deviceChecks.unsignedRemoval}
				superseded={deviceChecks.superseded}
				onSetUpThisDevice={(startWith) => deviceChecks.setUp(startWith, null)}
				onTypeNewPhrase={() => deviceChecks.setUp('phrase', null)}
				encryptedWorkspaceNames={encryptedWorkspaceNames}
				onFindOldPhrase={() => deviceChecks.findOldPhrase(null)}
			/>

			{isImportFlowOpen && authUserId ? (
				<ImportFlow
					workspaces={sidebarWorkspaces as import('./components/Workspaces/WorkspaceSwitcherModal').WorkspaceListItem[]}
					userId={authUserId}
					deviceId={deviceId}
					onClose={() => setIsImportFlowOpen(false)}
					onImported={() => void loadSidebarWorkspacesRef.current()}
					onFinishedUnseen={(count) => setImportCompletedNotification({ count })}
					onOpenWorkspace={(workspaceId) => void activateWorkspaceFromSidebar(workspaceId)}
				/>
			) : null}

			<CollectionManagementModal
				isOpen={isCollectionManagementOpen}
				onClose={() => setIsCollectionManagementOpen(false)}
				collections={collections}
				onCreate={handleCreateCollection}
				onRename={handleRenameCollection}
				onDelete={handleDeleteCollection}
				onGetCollectionNoteCount={(collectionId) =>
					readWorkspaceRenderSnapshot(authWorkspaceId)?.notes.filter((n) => n.collectionId === collectionId).length ?? 0
				}
			/>

			<NoteCollectionModal
				isOpen={Boolean(noteCollectionModalState)}
				onClose={() => setNoteCollectionModalState(null)}
				collections={collections}
				selectedCollectionId={noteCollectionMetadata.collectionId}
				noteTitle={noteCollectionModalState?.title}
				onCreate={handleCreateCollection}
				onRename={handleRenameCollection}
				onDelete={handleDeleteCollection}
				onGetCollectionNoteCount={(collectionId) =>
					readWorkspaceRenderSnapshot(authWorkspaceId)?.notes.filter((n) => n.collectionId === collectionId).length ?? 0
				}
				onSelectCollection={handleSelectNoteCollection}
			/>

			<NoteLabelsModal
				isOpen={Boolean(noteLabelsModalState)}
				onClose={() => setNoteLabelsModalState(null)}
				labels={labels}
				selectedLabelIds={noteLabelsMetadata.labelIds}
				noteTitle={noteLabelsModalState?.title}
				onToggleLabel={handleToggleNoteLabel}
				onCreateLabel={handleCreateLabel}
				onUpdateLabel={handleUpdateLabel}
				onDeleteLabel={handleDeleteLabel}
				onGetLabelNoteCount={(labelId) =>
					readWorkspaceRenderSnapshot(authWorkspaceId)?.notes.filter((n) => n.labelIds.includes(labelId)).length ?? 0
				}
			/>

			<NoteLabelsModal
				isOpen={Boolean(labelManagementModalState)}
				onClose={() => setLabelManagementModalState(null)}
				labels={labels}
				onCreateLabel={handleCreateLabel}
				onUpdateLabel={handleUpdateLabel}
				onDeleteLabel={handleDeleteLabel}
				onGetLabelNoteCount={(labelId) =>
					readWorkspaceRenderSnapshot(authWorkspaceId)?.notes.filter((n) => n.labelIds.includes(labelId)).length ?? 0
				}
				showSelection={false}
			/>

			<ReminderModal
				isOpen={Boolean(noteReminderModalState)}
				onClose={() => setNoteReminderModalState(null)}
				reminderAt={readReminderLookupValue(noteReminderByDocId, noteReminderModalState?.docId, noteReminderModalState?.noteId ?? null)}
				noteTitle={noteReminderModalState?.title}
				onSave={handleSaveNoteReminder}
			/>

			<QuickReminderModal
				isOpen={isQuickReminderOpen}
				onClose={() => setIsQuickReminderOpen(false)}
				onSave={(value) => {
					void handleCreateQuickReminder(value);
				}}
			/>

			{shareIntoNote.draft && authWorkspaceId ? (
				<ShareDestinationScreen
					draft={shareIntoNote.draft}
					status={shareIntoNote.status}
					manager={manager}
					authUserId={authUserId}
					workspaceId={authWorkspaceId}
					workspaceName={resolvedActiveWorkspaceName || t('workspace.unnamed')}
					workspaceCanEdit={canEditActiveWorkspace}
					workspaceNameById={workspaceNameById}
					sharedPlacements={sharePlacementsForScreen}
					collections={collections}
					labels={labels}
					offlineMode={authOfflineMode}
					onClose={shareIntoNote.cancel}
					onNewNote={shareIntoNote.newNote}
					onPick={shareIntoNote.pick}
				/>
			) : shareIntoNote.covering ? (
				<ShareArrivingCover onClose={shareIntoNote.cancel} />
			) : null}

			{/* Rendered here, at the top level, rather than from the menu that triggers it - so it
			    is never a child overlay and there is no orphaned __moreMenu entry to consume. */}
			<ConfirmModal
				open={Boolean(pendingSharedTrash)}
				title={t('share.trashSharedTitle')}
				body={[
					sharedTrashWhoLine,
					t('share.trashSharedConsequence'),
				]}
				confirmLabel={t('share.trashSharedConfirm')}
				cancelLabel={t('common.cancel')}
				busy={sharedTrashBusy}
				onConfirm={() => void confirmSharedTrash()}
				onCancel={cancelSharedTrash}
			/>

			<MoveNoteModal
				isOpen={Boolean(moveNoteModalState)}
				onClose={closeMoveNoteModal}
				onSelectWorkspace={(workspaceId) => void handleMoveNoteToWorkspace(workspaceId)}
				t={t}
				// The whole list: the modal leaves out the open workspace, Shared With Me and anything you
				// can't edit itself, and needs the rest to tell same-named workspaces apart.
				workspaces={sidebarWorkspaces}
				currentWorkspaceId={authWorkspaceId}
				noteTitle={moveNoteModalState?.title ?? ''}
				busy={moveNoteBusy}
				error={moveNoteError}
			/>

			<UserModal
				isOpen={isUserOpen}
				onClose={() => {
					if (goBackIfOverlayHistory()) return;
					setIsUserOpen(false);
					setUserModalError(null);
				}}
				onBack={backToPreferencesFromUser}
				t={t}
				currentProfileImage={authProfileImage}
				displayName={authIdentity?.name ?? null}
				email={authIdentity?.email ?? null}
				busy={userModalBusy}
				error={userModalError}
				onSignOutOtherDevices={signOutOtherDevices}
				onChangePassword={(currentPassword, newPassword) => changePassword(currentPassword, newPassword, t, locale)}
				online={!authOfflineMode && connection.state !== 'offline'}
				onSave={handleSaveUserAvatar}
			/>

			<AppearanceModal
				isOpen={isAppearanceOpen}
				onClose={() => {
					if (goBackIfOverlayHistory()) return;
					setIsAppearanceOpen(false);
				}}
				onBack={backToPreferencesFromAppearance}
				t={t}
				themeId={themeId}
				onThemeChange={handleThemeChange}
				themeOptions={themeOptions}
				language={locale}
				onLanguageChange={(next) => setLocale(next as LocaleCode)}
				languageOptions={languageOptions}
				noteCardFontScale={noteCardFontScalePref}
				onNoteCardFontScaleChange={handleNoteCardFontScaleChange}
				onNoteCardFontScaleCommit={commitNoteCardFontScaleChange}
				noteEditorFontScale={noteEditorFontScalePref}
				onNoteEditorFontScaleChange={handleNoteEditorFontScaleChange}
				onNoteEditorFontScaleCommit={commitNoteEditorFontScaleChange}
				noteCardMaxHeightPx={noteCardMaxHeightPref}
				onNoteCardMaxHeightPxChange={handleNoteCardMaxHeightChange}
				onNoteCardMaxHeightPxCommit={commitNoteCardMaxHeightChange}
				noteCardBannerTitlePosition={noteCardBannerTitlePositionPref}
				onNoteCardBannerTitlePositionChange={handleNoteCardBannerTitlePositionChange}
				onNoteCardBannerTitlePositionCommit={commitNoteCardBannerTitlePositionChange}
			/>

			<UserRegistrationInviteModal
				isOpen={isSendInviteOpen && sendInviteContext?.kind === 'registration'}
				onClose={() => {
					if (goBackIfOverlayHistory()) return;
					setIsSendInviteOpen(false);
				}}
				t={t}
			/>

			<SendInviteModal
				isOpen={isSendInviteOpen && sendInviteContext?.kind === 'workspace'}
				onClose={() => {
					if (goBackIfOverlayHistory()) return;
					setIsSendInviteOpen(false);
				}}
				t={t}
				authUserId={authUserId}
				authProfileImage={authProfileImage}
				workspaceId={sendInviteContext?.kind === 'workspace' ? sendInviteContext.workspaceId : authWorkspaceId}
				workspaceName={sendInviteContext?.kind === 'workspace' ? sendInviteContext.workspaceName : activeWorkspaceName}
				peopleWaiting={personChecks.awaiting}
				openingPersonFor={personChecks.openingFor}
				peopleProblem={personChecks.bellProblem}
				onCheckPerson={personChecks.checkPerson}
			/>

			{deviceChecks.element}
			{personChecks.element}
			{encryptedSignOut.element}
			<ShareNotificationsModal
				isOpen={isShareNotificationsOpen}
				onClose={() => setIsShareNotificationsOpen(false)}
				deviceRequests={deviceChecks.requests}
				peopleWaiting={personChecks.awaiting}
				openingPersonFor={personChecks.openingFor}
				peopleProblem={personChecks.bellProblem}
				onCheckPerson={personChecks.checkPerson}
				onAnswerDeviceRequest={(request) => {
					setIsShareNotificationsOpen(false);
					deviceChecks.answer(request);
				}}
				authUserId={authUserId}
				sharedFolderNames={sharedFolderNames}
				failedLinkNotifications={failedLinkNotifications}
				firedReminders={firedReminders}
				pendingReminderCount={pendingReminderNotificationCount}
				onClearReminders={() => {
					setFiredReminders([]);
					setPendingReminderNotificationCount(0);
					void acknowledgeReminderNotifications().catch(() => undefined);
				}}
				// Clearing failed-link notifications: persist the dismissed IDs so the
				// entries don't re-appear on the next refreshNoteShareState call, and
				// subtract their count from the badge immediately.
				onClearFailedLinks={() => {
					const ids = failedLinkNotifications.map((f) => f.id);
					if (ids.length > 0) {
						const next = new Set([...dismissedFailedLinkIdsRef.current, ...ids]);
						dismissedFailedLinkIdsRef.current = next;
						if (authUserId) {
							try {
								localStorage.setItem(`freemannotes.dismissedFailedLinks.v2:${authUserId}`, JSON.stringify([...next]));
							} catch { /* ignore */ }
							void updateUserPreferences(deviceId, {
								dismissedFailedLinkIds: Object.fromEntries([...next].map((id) => [id, true] as const)),
							});
						}
					}
					setPendingShareNotificationCount((prev) => Math.max(0, prev - failedLinkNotifications.length));
					setFailedLinkNotifications([]);
				}}
				onOpenReminder={(reminder) => {
					setIsShareNotificationsOpen(false);
					void (async () => {
						if (reminder.workspaceId && reminder.workspaceId !== authWorkspaceId) {
							await activateWorkspaceFromSidebar(reminder.workspaceId, { activeSharedFolder: null });
						}
						if (reminder.noteId) {
							const mobileOverlay = shouldUseMobileOverlayHistory(isMobileViewport);
							openNoteEditor(reminder.noteId, {
								fromExternalDeepLink: mobileOverlay,
								replaceTop: !mobileOverlay,
							});
						}
					})();
				}}
				hasAppUpdateNotification={hasAppUpdateNotification}
				hasAppUpdatedNotification={hasAppUpdatedNotification}
				onApplyAppUpdate={() => void applyPwaUpdate()}
				onDismissAppUpdate={() => {
					setPwaUpdateDismissed(true);
					deferPwaUpdate();
				}}
				onDismissAppUpdated={() => acknowledgePwaUpdated()}
				onAcceptedPlacement={(args) => void handleAcceptedSharedPlacement(args)}
				onAcceptedWorkspaceInvite={(workspaceId) => {
					setIsShareNotificationsOpen(false);
					void activateWorkspaceFromSidebar(workspaceId, { activeSharedFolder: null });
				}}
				onOpenFailedLink={(failure) => {
					setIsShareNotificationsOpen(false);
					void (async () => {
						if (failure.openWorkspaceId && failure.openWorkspaceId !== authWorkspaceId) {
							await activateWorkspaceFromSidebar(failure.openWorkspaceId, {
								activeSharedFolder: failure.folderName ?? null,
							});
						} else if (failure.folderName) {
							setActiveSharedFolder(failure.folderName);
						}
						if (failure.openNoteId) {
							openNoteEditor(failure.openNoteId, { replaceTop: true });
						}
					})();
				}}
				onChanged={() => {
					bumpCollaborationRefreshToken();
					void refreshNoteShareState();
					// Accepting a share from someone never collaborated with before must
					// make them selectable in the Collaborators modal / @ mention dropdown
					// right away — both read from module-level singleton caches that
					// otherwise only refresh once per session at login.
					void refreshPriorCollaboratorsCache();
					invalidateWorkspaceMembersCache();
				}}
				inboxUnreadCount={inboxUnreadCount + pendingSelfMentions.length}
				onOpenInbox={() => {
					setIsShareNotificationsOpen(false);
					selectViewMode('inbox');
				}}
				importCompletedNotification={importCompletedNotification}
				onDismissImportCompleted={() => setImportCompletedNotification(null)}
			/>

			{showPwaInstallPrompt ? (
				<div
					className="pwa-install-backdrop"
					role="presentation"
					onClick={() => dismissPwaInstallPrompt(false)}
				>
					<div
						className="pwa-install-dialog"
						role="dialog"
						aria-modal="true"
						aria-label={t('pwa.installTitle')}
						onClick={(e) => e.stopPropagation()}
					>
						<img className="pwa-install-icon" src="/pwa-192x192.png" alt="" aria-hidden="true" />
						<div className="pwa-install-title">{t('pwa.installTitle')}</div>
						<p className="pwa-install-body">{t('pwa.installBody')}</p>
						<div className="pwa-install-actions">
							<button
								type="button"
								className="pwa-install-btn-primary"
								onClick={() => void handlePwaInstallNow()}
							>
								{t('pwa.installNow')}
							</button>
							<button
								type="button"
								className="pwa-install-btn-secondary"
								onClick={() => dismissPwaInstallPrompt(false)}
							>
								{t('pwa.installLater')}
							</button>
						</div>
					</div>
				</div>
			) : null}

			<CollaboratorModal
				isOpen={Boolean(collaboratorModalState)}
				onClose={closeCollaboratorModal}
				authUserId={authUserId}
				docId={collaboratorModalState?.docId ?? null}
				offlineCanManageHint={canProbablyManageSharing(collaboratorModalState?.docId, sidebarWorkspaces)}
				noteTitle={collaboratorModalState?.title ?? ''}
				isPendingNew={collaboratorModalNoteIsPendingNew}
				onAccessRemoved={handleCollaboratorAccessRemoved}
				onSelfRemoved={handleCollaboratorSelfRemoved}
				onChanged={() => {
					bumpCollaborationRefreshToken();
					void refreshNoteShareState();
					void refreshPriorCollaboratorsCache();
					invalidateWorkspaceMembersCache();
				}}
			/>

			{noteAccessLostState && selectedNoteId === noteAccessLostState.noteId ? (
				<NoteAccessLostOverlay onDismiss={handleAcknowledgeNoteAccessLost} />
			) : null}

			<WorkspaceSwitcherModal
				isOpen={isWorkspaceSwitcherOpen}
				onClose={() => {
					if (goBackIfOverlayHistory()) return;
					setIsWorkspaceSwitcherOpen(false);
				}}
				t={t}
				authUserId={authUserId}
				onWorkspaceActivated={handleWorkspaceActivated}
				onBeforeWorkspaceDelete={handleBeforeWorkspaceDelete}
				onWorkspaceDeleted={(deletedWorkspaceId, nextActiveWorkspaceId) => void handleWorkspaceDeleted(deletedWorkspaceId, nextActiveWorkspaceId)}
				onActiveWorkspaceRenamed={() => void refreshActiveWorkspace()}
				onBeforeWorkspaceActivated={() => {
					// Disable WS before switching room namespaces. The new workspace's
					// rooms must not connect until the server session cookie is updated.
					manager.setWebsocketEnabled(false, 'onBeforeWorkspaceActivated');
				}}
				onWorkspaceActivationComplete={(workspaceId) => {
					// Server confirmed the new session cookie — safe to open WS rooms.
					if (manager.getActiveWorkspaceId() === workspaceId) {
						manager.setWebsocketEnabled(true, 'onWorkspaceActivationComplete');
					}
				}}
				onEncryptedWorkspaceCreated={(workspaceId) => manager.markEncryptedWorkspaces([workspaceId])}
			/>

			<UserManagementModal
				isOpen={isUserManagementOpen}
				onClose={() => {
					if (goBackIfOverlayHistory()) return;
					setIsUserManagementOpen(false);
				}}
				currentUserId={authUserId}
			/>
		</div>
		</>
	);
}
