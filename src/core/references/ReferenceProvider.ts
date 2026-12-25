// Reference provider registry — all @-mention autocomplete sources register here.

export type ReferenceEntityType = 'note' | 'user';

export interface ReferenceResult {
	id: string;
	type: ReferenceEntityType;
	label: string;
	sublabel?: string;
	avatarUrl?: string | null;
	/** For type='note': the Yjs metadata 'type' field (text|rich|checklist|drawing) */
	noteType?: string;
	/** For type='user': role assigned at insertion time ('VIEWER' | 'EDITOR', default 'EDITOR') */
	editRole?: 'VIEWER' | 'EDITOR';
	/** For type='user': can't see the note yet, so mentioning them invites them (asks the role first). */
	willInvite?: boolean;
}

export interface ReferenceGroup {
	/** Unique within one list. Defaults to `type`; a provider with two groups names them. */
	key?: string;
	type: ReferenceEntityType;
	groupLabel: string;
	results: ReferenceResult[];
	/** Shown in place of results: why there's nobody, and what to do about it. */
	message?: string;
}

/** Where the @ was typed. The people you can mention depend on the note. */
export interface ReferenceSearchContext {
	docId: string | null;
}

export interface ReferenceProvider {
	type: ReferenceEntityType;
	groupLabel: string;
	search(query: string, context: ReferenceSearchContext): Promise<ReferenceResult[]>;
	/** For a provider whose results come in more than one group, or that can explain an empty one. */
	searchGroups?(query: string, context: ReferenceSearchContext): Promise<ReferenceGroup[]>;
}

const _providers: ReferenceProvider[] = [];

export function registerReferenceProvider(provider: ReferenceProvider): void {
	if (_providers.some((p) => p.type === provider.type)) return;
	_providers.push(provider);
}

export async function searchReferenceProviders(query: string, context: ReferenceSearchContext = { docId: null }): Promise<ReferenceGroup[]> {
	const perProvider = await Promise.all(
		_providers.map(async (provider): Promise<ReferenceGroup[]> => {
			if (provider.searchGroups) return provider.searchGroups(query, context).catch(() => []);
			return [{
				type: provider.type,
				groupLabel: provider.groupLabel,
				results: await provider.search(query, context).catch(() => [] as ReferenceResult[]),
			}];
		})
	);
	return perProvider.flat().filter((g) => g.results.length > 0 || Boolean(g.message));
}
