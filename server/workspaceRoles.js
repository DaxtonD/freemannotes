'use strict';

function normalizeWorkspaceRole(input, fallback = 'VIEWER') {
	const value = String(input || '').trim().toUpperCase();
	if (value === 'OWNER') return 'OWNER';
	if (value === 'ADMIN') return 'ADMIN';
	if (value === 'EDITOR') return 'EDITOR';
	if (value === 'VIEWER') return 'VIEWER';
	if (value === 'MEMBER') return 'VIEWER';
	return fallback;
}

function isWorkspaceOwner(role) {
	return normalizeWorkspaceRole(role, '') === 'OWNER';
}

function canManageWorkspace(role) {
	const normalized = normalizeWorkspaceRole(role, 'VIEWER');
	return normalized === 'OWNER' || normalized === 'ADMIN';
}

function canEditWorkspaceContent(role) {
	const normalized = normalizeWorkspaceRole(role, '');
	return normalized === 'OWNER' || normalized === 'ADMIN' || normalized === 'EDITOR';
}

function canViewWorkspace(role) {
	const normalized = normalizeWorkspaceRole(role, '');
	return normalized === 'OWNER' || normalized === 'ADMIN' || normalized === 'EDITOR' || normalized === 'VIEWER';
}

/**
 * What somebody hears when they try to decide who gets in and may not. The code is for the app,
 * which has its own words for it (src/core/sharingRefusal.ts). It also tells a change made offline
 * and sent later that this is a real "no" and not a bad connection, so it stops being sent.
 */
const CANNOT_MANAGE_SHARING = {
	error: 'Only the owner or an admin of this workspace can change who has access',
	code: 'CANNOT_MANAGE_SHARING',
};

module.exports = {
	CANNOT_MANAGE_SHARING,
	normalizeWorkspaceRole,
	isWorkspaceOwner,
	canManageWorkspace,
	canEditWorkspaceContent,
	canViewWorkspace,
};