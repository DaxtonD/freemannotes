import React from 'react';
import { createBecomeDeviceApi, PairingRequestError, PairingUnreachableError } from '../../core/e2ee/pairingApi';
import { thisDeviceName } from '../../core/e2ee/deviceNames';
import { announceKeysChanged } from '../../core/e2ee/keysHere';
import { deviceKeyStore } from '../../core/e2ee/keyStore';
import { type AwaitingPerson, type CheckFacts, listAwaiting, readCheckFacts, readPersonKeys, setUpToJoin } from '../../core/e2ee/personCheckApi';
import { PersonJoinerFlow } from '../../core/e2ee/personCheckFlow';
import { confirmSetup, discardUnconfirmedSetup, prepareJoinSetup } from '../../core/e2ee/workspaceKeys';
import { useFlowSnapshot } from './deviceCheckShared';
import { CheckSomeoneIn } from './CheckSomeoneIn';
import { JoinEncryptionSteps } from './JoinEncryptionSteps';
import { TurnOnNotifications } from './TurnOnNotifications';
import { WaitingToBeCheckedIn } from './WaitingToBeCheckedIn';
import { useWakeOnPeopleNews } from './peopleNews';

// People in an encrypted workspace, on this device (encrypted-workspaces-plan.md decision 66): the
// waiting panel and the check from the side of the person being checked in, and setting up encryption
// to join. Kept out of App.tsx, which only asks for the panel and draws it in the grid's place.
//
// A check is open only while the panel is showing and the device is online: the person checking you in
// sees it appear, and knows you're there. One that runs out (ten minutes) or is stopped on the other
// phone is replaced by a fresh one straight away; one that ended badly (a picture that didn't match,
// something failing) waits for Try again, so the person sees what happened. Nothing here is a timer:
// the flow moves when the server wakes it (/ws/metadata, reason "e2ee-people"), when the page comes
// back, and when the connection does.

export { PEOPLE_NEWS_EVENT } from './peopleNews';

export type WaitingWorkspace = { id: string; name: string; ownerUserId: string | null; ownerName: string | null };

export function usePersonChecks(args: {
	t: (key: string) => string;
	userId: string | null;
	appDeviceId: string;
	online: boolean;
	/** The open workspace when it's encrypted and this person waits to be checked in to it. */
	waiting: WaitingWorkspace | null;
	keysHere: boolean | null;
	/** Someone may have let this person in: reload the workspace list, and let waiting rooms try their keys again. */
	onMaybeLetIn: () => void;
	/** The check screen is about to open over whatever opened it (the bell closes). */
	onCheckScreenOpen?: () => void;
}): {
	takesOverGrid: boolean;
	panel: React.ReactNode;
	element: React.ReactNode;
	/** People waiting for this person to check them in: the bell's cards. */
	awaiting: readonly AwaitingPerson[];
	/** Which card is fetching its facts before the check screen opens ("workspaceId|userId"). */
	openingFor: string | null;
	/** A locale key when a card couldn't open, said on the card. */
	bellProblem: string | null;
	checkPerson: (person: AwaitingPerson) => void;
} {
	const { t, userId, waiting, keysHere, online } = args;
	const waitingId = waiting?.id ?? null;
	const onMaybeLetInRef = React.useRef(args.onMaybeLetIn);
	onMaybeLetInRef.current = args.onMaybeLetIn;
	const onCheckScreenOpenRef = React.useRef(args.onCheckScreenOpen);
	onCheckScreenOpenRef.current = args.onCheckScreenOpen;

	// No keys here: does this account have encryption at all? If it does, the locked panel's ways in
	// (another device, the phrase) apply; if not, it sets up to join.
	const [identityOnServer, setIdentityOnServer] = React.useState<{ userId: string; has: boolean } | null>(null);
	React.useEffect(() => {
		if (!userId || !waitingId || keysHere !== false || !online) return;
		let alive = true;
		void createBecomeDeviceApi().readOwnKeys()
			.then((answer) => { if (alive) setIdentityOnServer({ userId, has: Boolean(answer.identity) }); })
			.catch(() => undefined);
		return () => {
			alive = false;
		};
	}, [keysHere, online, userId, waitingId]);
	const needsSetUp = Boolean(waitingId) && keysHere === false && identityOnServer?.userId === userId && identityOnServer.has === false;

	// The check, while the panel shows, the keys are here and the device is online.
	const [flow, setFlow] = React.useState<PersonJoinerFlow | null>(null);
	const [attempt, setAttempt] = React.useState(0);
	const runCheck = Boolean(userId && waitingId && keysHere === true && online);
	React.useEffect(() => {
		if (!runCheck || !userId || !waitingId) return;
		const next = new PersonJoinerFlow({ userId, workspaceId: waitingId, appDeviceId: args.appDeviceId, label: thisDeviceName(), store: deviceKeyStore() });
		setFlow(next);
		void next.start();
		return () => {
			// Left the panel, went offline or the workspace changed: nobody should be left answering it.
			void next.cancel();
			setFlow((current) => (current === next ? null : current));
		};
		// `attempt` starts a fresh check after one ran out or was stopped.
	}, [args.appDeviceId, attempt, runCheck, userId, waitingId]);
	const snapshot = useFlowSnapshot(flow);
	const state = snapshot?.state ?? null;

	// Ran out, or stopped on the other phone: a fresh one at once, so whoever checks can start again.
	React.useEffect(() => {
		if (state?.stage === 'ended' && (state.reason === 'gone' || state.reason === 'ended-elsewhere')) setAttempt((n) => n + 1);
		// Taken out, or already let in some other way: the list will say which.
		if (state?.stage === 'ended' && state.reason === 'access-changed') onMaybeLetInRef.current();
	}, [state]);

	useWakeOnPeopleNews(Boolean(waitingId), () => {
		void flow?.wake();
		// After the check, the next news is usually Dan letting them in; the list says whether.
		onMaybeLetInRef.current();
	});

	// Who is checking them in, by name, once someone has answered.
	const holderUserId = state && 'holderUserId' in state ? state.holderUserId : null;
	const [holderName, setHolderName] = React.useState<{ id: string; name: string | null } | null>(null);
	React.useEffect(() => {
		if (!holderUserId || !waitingId || holderName?.id === holderUserId) return;
		let alive = true;
		void readPersonKeys(holderUserId, waitingId)
			.then((found) => { if (alive) setHolderName({ id: holderUserId, name: found.name ?? null }); })
			.catch(() => undefined);
		return () => {
			alive = false;
		};
	}, [holderName?.id, holderUserId, waitingId]);

	// Setting up to join.
	const [joinOpen, setJoinOpen] = React.useState(false);
	const [joining, setJoining] = React.useState<null | 'keys' | 'joining'>(null);
	const [joinProblem, setJoinProblem] = React.useState<null | 'connection' | 'password' | string>(null);
	React.useEffect(() => {
		if (!needsSetUp) setJoinOpen(false);
	}, [needsSetUp]);
	const join = React.useCallback(async (phraseWords: string[], grant: string) => {
		if (!userId) return;
		const store = deviceKeyStore();
		setJoinProblem(null);
		setJoining('keys');
		try {
			const setup = await prepareJoinSetup({ store, userId, appDeviceId: args.appDeviceId, phraseWords });
			setJoining('joining');
			if (setup) await setUpToJoin({ ...setup, grant });
			await confirmSetup(store, userId);
			announceKeysChanged();
			setJoinOpen(false);
		} catch (error) {
			if (error instanceof PairingUnreachableError) setJoinProblem('connection');
			else if (error instanceof PairingRequestError && error.code === 'E2EE_PASSWORD_NEEDED') setJoinProblem('password');
			else if (error instanceof PairingRequestError && error.code === 'E2EE_IDENTITY_EXISTS') {
				// Set up on another device a moment ago: the keys made here never counted.
				await discardUnconfirmedSetup(store, userId).catch(() => false);
				announceKeysChanged();
				setJoinProblem('encrypt.identityExists');
			} else {
				console.warn('[e2ee] could not set up to join', error);
				setJoinProblem('encrypt.checkFailed');
			}
		} finally {
			setJoining(null);
		}
	}, [args.appDeviceId, userId]);

	// ---- letting people in ----------------------------------------------------------------------

	// Who is waiting for this person to check them in. Online only: it's a question for the server,
	// and the check itself needs both online anyway.
	const [awaiting, setAwaiting] = React.useState<AwaitingPerson[]>([]);
	const refreshAwaiting = React.useCallback(() => {
		if (!userId || !online) return;
		void listAwaiting().then(setAwaiting).catch(() => undefined);
	}, [online, userId]);
	React.useEffect(() => {
		if (!userId) setAwaiting([]);
		else refreshAwaiting();
	}, [refreshAwaiting, userId]);
	useWakeOnPeopleNews(Boolean(userId), refreshAwaiting);

	// The check screen opens with its facts already there, so nothing arrives late and moves the buttons.
	const [openingFor, setOpeningFor] = React.useState<string | null>(null);
	const [bellProblem, setBellProblem] = React.useState<string | null>(null);
	const [checking, setChecking] = React.useState<{ person: AwaitingPerson; facts: CheckFacts } | null>(null);
	const checkPerson = React.useCallback((person: AwaitingPerson) => {
		const key = `${person.workspaceId}|${person.userId}`;
		setOpeningFor(key);
		setBellProblem(null);
		void readCheckFacts(person.userId, person.workspaceId)
			.then((facts) => {
				onCheckScreenOpenRef.current?.();
				setChecking({ person, facts });
			})
			.catch(() => setBellProblem('checkIn.factsFailed'))
			.finally(() => setOpeningFor((current) => (current === key ? null : current)));
	}, []);
	// The live row, so a check that appears after a nudge is seen by the screen.
	const checkingRow = checking ? awaiting.find((row) => row.workspaceId === checking.person.workspaceId && row.userId === checking.person.userId) ?? checking.person : null;

	const takesOverGrid = Boolean(waitingId) && (keysHere === true || needsSetUp);
	const panel = takesOverGrid && waiting ? (
		<WaitingToBeCheckedIn
			t={t}
			workspaceName={waiting.name}
			askedName={waiting.ownerUserId && waiting.ownerUserId !== userId ? waiting.ownerName : null}
			holderName={holderName?.id === holderUserId ? holderName.name : null}
			online={online}
			needsSetUp={needsSetUp}
			state={state}
			unreachable={Boolean(snapshot?.unreachable)}
			onSetUp={() => setJoinOpen(true)}
			onConfirm={() => void flow?.confirm()}
			onTryAgain={() => setAttempt((n) => n + 1)}
			notify={(
				<TurnOnNotifications
					t={t}
					place="joining"
					workspaceName={waiting.name}
					personName={waiting.ownerUserId && waiting.ownerUserId !== userId ? waiting.ownerName : null}
				/>
			)}
		/>
	) : null;
	const element = joinOpen && waiting ? (
		<JoinEncryptionSteps
			t={t}
			name={waiting.name}
			online={online}
			joining={joining}
			problem={joinProblem}
			onCancel={() => { if (!joining) setJoinOpen(false); }}
			onJoin={(words, grant) => void join(words, grant)}
		/>
	) : null;
	const checkElement = checking && checkingRow && userId ? (
		<CheckSomeoneIn
			t={t}
			userId={userId}
			person={checkingRow}
			facts={checking.facts}
			online={online}
			onRefresh={refreshAwaiting}
			onClose={() => {
				setChecking(null);
				refreshAwaiting();
			}}
		/>
	) : null;
	return { takesOverGrid, panel, element: <>{element}{checkElement}</>, awaiting, openingFor, bellProblem, checkPerson };
}
