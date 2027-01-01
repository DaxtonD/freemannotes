# Changelog

Every notable change to this project, logged here in more or less chronological order. Some of these fixes we're proud of. Some of them are here because we broke something first and then had to go fix it, and honesty seemed better than pretending it never happened.

## 1.57.1 - 2027-01-01

Same day, second release. 1.57.0 had been out for about an hour when `npm audit` pointed out that two libraries under it had published holes, so here we are again, still in our pyjamas.

### Fixed

- **The library behind every live connection is patched.** `ws` carries every note sync and every live update between your devices and the server, and the versions we shipped had four published ways for a stranger to knock the server over: make it hold on to memory it should let go, crash it with one malformed frame, keep decompressing past the size limit, or block it while it parses. No account needed, because it happens before anyone signs in. Both copies are updated (the server's own, 8.23.4, and the older one inside `y-websocket`, 6.2.9).
- **The page parser under link previews is patched.** When you paste a link, the server reads that page to build its preview card, and one library in that chain (`domutils`, three levels down) could be made to take quadratic time, or run out of stack, on a page built to be deeply nested. The damage was already contained: link previews are read in a separate worker that gets stopped if it runs past its time limit, so the worst a nasty page could do was get its own preview thrown away. Still, nobody should need a worker to protect them from a library, so the vulnerable copy is gone. Nothing upstream had fixed it yet, so we pin the fixed version ourselves.

### Behind the scenes

- `npm audit` for production dependencies now reports **0 vulnerabilities**. The four moderate ones left are in build tools (`glob` and `minimatch` under the PWA plugin), which never reach the server or your browser.
- `tests/dependency-pins.test.js` reads the lockfile and fails if any copy of `ws` or `domutils` slips back below its patched version, or if the pins that hold them disappear. It was checked against 1.57.0's lockfile first and failed on all three counts, as it should. CONTRIBUTING, "Local Setup", explains both pins and when the `domutils` one can go.
- No database changes, no new settings.

## 1.57.0 - 2027-01-01

Built between Boxing Day and New Year's Eve, shipped on New Year's Day, which is either dedication or a cry for help. We gave the app a lock, then spent an afternoon finding out that password managers are much better at sharing passkeys than our screens were at explaining it. Then we let you paint the whole thing whatever colour you like, because it's a holiday.

### Added

- **A fingerprint lock.** Preferences → Lock → "Ask for my fingerprint to open Freeman". From then on Freeman shows nothing, not even workspace names, until your phone or computer checks your fingerprint, face, screen lock or PIN. Every time it opens, after 5 minutes away, or after an hour away, your pick. It follows you to every device you sign in on, works offline, and asks for the fingerprint by itself as soon as the lock appears. Your password works too, if your finger doesn't.
- **One passkey for every device, if your password manager keeps it.** Bitwarden, Google Password Manager and Apple Passwords all sync passkeys, so the one you make on your phone also opens your computer. Preferences → Lock now has a "This device" box that says which passkey this device uses, a Try it now button to find out, and a list of your passkeys instead of a list of "devices", which is what convinced the first tester his computer wasn't locked when it very much was.
- **Change your password without being locked out first.** Your account window (Preferences → your name) has a Password section now. Until today the only way to change it was "Forgot password", which meant emailing yourself a link from the sign-in screen like a stranger. It asks for the current one (so a phone you left unlocked can't lock you out), signs out every other device, switches off your access keys, kills any reset link still sitting in your inbox, and emails you to say it happened. If that email ever surprises you, Forgot password takes the account back.
- **A heads-up after signing in.** Signing in with your password doesn't ask for your fingerprint straight after (you just proved who you are), and on a device that has never used it, a card at the bottom now says the lock is on, so it doesn't come as a surprise the next time you open the app.
- **Your own theme.** Preferences → Appearance → Theme → "Your theme". Pick four colours (background, cards, text, accent) and the rest are worked out from them the way the built-in themes do it, or tick "Show every colour" and pick all 13 yourself. The whole app changes as you pick, and a line warns you if the text would be hard to read. It lives on this device only: clear the browser's data and it's gone, which is the price of not making the server care about your colour choices.

### Changed

- **The Workspaces window, rebuilt.** It used to be a list with four buttons on every workspace, and on a phone it read like a control panel. Now it's one card per workspace: tap it to open it, and rename, export and delete live under its own More. One New workspace button at the bottom. It fills the screen on a phone, and the Create button sits right under the name so the keyboard can't hide it.
- **Switching workspaces doesn't wait for the list to refresh any more.** On a slow connection that was up to 8 seconds of looking at a list you weren't allowed to tap.
- **Two people on one server can both have a workspace called "Groceries".** Names used to be unique across the whole server, which is a weird rule for a family app where everybody has a Groceries. Now they're unique per person. If someone shares their "Family" with you and you already have one, anywhere you pick a workspace from a list (moving a note, the + button's row, import, access keys) theirs says whose it is: "Family (Kathy)".
- **Accepting a note into Shared With Me offers the folders you already have.** Before, putting it into "Mom" meant picking "a subfolder" and typing Mom again, and typing "mom" made a second folder. Now each folder is its own choice, and a typed name that matches one goes into it.
- **Export says when it can't work.** The server puts an export together, so with no connection the Export button is greyed out with a line saying so, instead of sitting on "Exporting…" until you came back online.
- **Personal and Shared with me can't be renamed from the window.** The server already refused Shared with me, with an error. Personal it allowed, and since the app recognises Personal by its name, renaming it made it look like any other workspace, Delete button and all.
- **Themes go lightest to darkest in every family.** Catppuccin went light to dark, Gruvbox dark to light, and the rest were whatever order they were typed in. Now every family reads the same way. The list also fills a phone screen instead of stopping short of the bottom, and the theme you're using is scrolled into view when you open it, instead of hiding three screens down.

### Fixed

- **"Delete trashed notes after 30 days" finally deletes trashed notes after 30 days.** Turns out the cleanup only ever looked at one workspace, a leftover the server makes for itself on first start, which none of you have ever put a note in. Everybody's actual trash just sat there, on the server, for ever. It also read "Never" as "30 days", which would have been a fun surprise for whoever fixed the first bug without noticing the second. Both fixed, together. And the server now keeps its own clock for when something went into the trash, instead of believing whatever date the last phone to touch the note wrote into it, because "permanently deleted" is a bad thing to hang on a phone that thinks it's 1970. **Heads up: anything already in your trash gets your full setting counted from the day you update, not from when you trashed it.** So nothing vanishes the morning after; it goes 30 days later (or whatever you set), like it says on the tin. Restore what you want back before then.
- **The Personal rename refusal is the server's now too.** The window stopped offering it; now anything that asks gets told no.
- **Deleting a workspace while offline picked the next one to open from an out-of-date list.**
- **Selecting your password closed the window.** Drag across the text in the new Password fields, let go a hair past the window's edge, and the whole thing vanished. Browsers hand that click to whatever holds both ends of it, which was the dimmed background, which took it as "close". Now only a press that starts and ends beside a Preferences window closes it.
- **Your account window on a phone, less of a mess.** The Back button sat in a strip that let everything scroll past above and below it, and choosing a new photo shoved Save and Cancel off the bottom with no hint there was anything down there. The windows you open from Preferences now take the whole screen, Back stays put, and a new photo gets its own screen with Save right under it.
- **The phone's Back button on New workspace goes back to the list.** It used to close the whole Workspaces window, along with the name you'd just typed, because as far as Back was concerned that screen didn't exist.
- **Accepting a workspace invitation from the bell asked if you wanted to exit.** Phones only. Opening the new workspace stepped the Back history one entry too far, over the guard that stops Back from leaving the app, so Android popped "Press back again to exit" at someone who had just said yes to something. Opening a reminder that lives in another workspace did the same. The step back now stops at the guard.
- **Making, renaming or deleting a workspace with no connection says "Failed to fetch" no more.** The window only queued changes when the browser admitted it was offline, and a phone in airplane mode, red connection bar and all, can still swear blind to the browser that it's online. Now anything that can't reach the server gets queued and sent later, whatever the browser claims.
- **A workspace made offline could get stuck "waiting to sync" for good.** If the first try actually reached the server and only the answer got lost, every retry was refused as "name already exists", by itself, and everything queued behind it waited too. The retry now finds the workspace it already made.
- **A document added offline said "Uploading…".** It wasn't, it couldn't, and now it says "Waiting to upload" until the app can actually reach the server.
- **Cancelling a new drawing, then tapping Done on the note, closed the note and opened it again.** Phones only. The drawing left a second copy of the note in the back history, and Done stepped back onto it. Now closing a new drawing steps back to the note itself.
- **The drawing editor could sit on "Loading editor…" for ever.** That was its crash screen, believe it or not: whatever went wrong while opening a drawing looked like loading that never finished, with no way out but closing the app. Most likely culprit: Freeman updated itself while it was open, and the old version's drawing editor had already gone. Now it says the drawing couldn't open, and offers Close, Try again and Reload Freeman.
- **The code button turned the wrong text into code.** In a note, the lines you make with Shift+Enter are one paragraph underneath, and the button converted the whole paragraph: put the cursor on an empty line between two others, press it, and the text below became code with a stray gap above it. Now it takes just the line the cursor is on, and on an empty line it gives you an empty code line to type into.
- **A phone's delete key couldn't remove a checkbox.** Cursor right after the box, press delete, nothing. Phone keyboards send delete as a different kind of event from a computer's Backspace, and the checklist only listened for the computer kind. Now delete at the start of an item turns it back into a plain line on a phone too.
- **The "send my @mention notifications now" call made when you close a note now checks you can write in that note.** Before, any signed-in person could make another note's pending mention notifications go out a little early. Nothing new was ever sent and nothing was revealed, but the check belonged there, so now it goes through the same rule as opening the note.
- **Taking someone off a workspace now reaches a connection that was still opening at that very moment.** Removing somebody closes their open note connections so they have to come back through the access check. A connection only counted as open once its note had finished loading, though, which takes a few trips to the database, so one caught mid-way at the moment of the removal sailed in on the answer from a second earlier and kept showing that note's live edits until a reload. The membership cache had the same blind spot: a lookup that started before the removal and finished after it put "still a member" back for 30 seconds. Narrow, and it needed exact timing, but "removed" should mean removed. Both are fixed (`server/liveConnections.js`, `server/workspaceAccess.js`).

### Things a web app can't do

- **Keep your notes out of the phone's Recent apps picture.** Android takes that picture as the app leaves the screen, before a web page hears about it. We tried covering the screen the moment Freeman lost focus; the picture still won, and Freeman went blank behind every notification shade, so that came back out. Native apps can block the picture, and they're on the list. Meanwhile, swiping Freeman away takes the picture with it.

### For people running a server

- **The fingerprint lock needs your https address.** Browsers only do fingerprints on a secure page, and a passkey made on one address doesn't work on another, so set it up through the address people actually use. DEPLOYMENT.md has a section on it.
- **Three database changes, applied on start** (the lock's passkeys, the server's own record of when a note went into the trash, and workspace names becoming unique per person instead of per server). No new settings.

### Behind the scenes

- New in CONTRIBUTING: "The Fingerprint Lock", "Your Own Theme", "The Trash Auto-Delete Goes by the Server's Own Record" and "Taking Access Away Reaches Sockets Still Being Let In".
- 15 new test files, among them the trash cleanup's (which pins "nothing already in the trash is deleted on the first run"), the Back-history guard, your theme's colour maths, and the two editor fixes.

## 1.56.4 - 2026-12-28

A bug report that started as "88 notes stuck loading" and ended as "two workspaces swapped address books". Nothing was lost, which we only knew for certain after measuring it, so we measured it first this time.

### Fixed

- **A workspace's note list only holds its own notes.** Each workspace keeps a list of its notes, and a device could sync one workspace's list into another workspace, both ways. Notes from one workspace then turned up in the other as cards that loaded for ever, because the note itself was never there, and reinstalling didn't help, because the server had the mixed-up list too. A list entry carries the note's title, so the titles of one workspace's notes could be seen by the people in the other. The notes themselves were always safe in their own workspace. How it got there: while the app was between workspaces (signing out, or back in, without a reload) it could open the note list without saying whose it was, one copy got shared by every workspace, and the server filed it under whichever workspace your sign-in last pointed at. Now a room always names its workspace or isn't opened, the server refuses a list that holds another list's entries, and a device whose list gets refused throws its copy away, reloads once and tells you why.
- **Lists that already mixed are put right when the server starts.** Any note listed in two workspaces stays where it actually lives and comes out of the other one, along with the empty placeholder it left behind. Anything it can't decide it leaves alone and logs, and once the lists are clean it finds nothing to do. Look for `[crossed-lists]` in the log after updating.

### Behind the scenes

- The rule and why it exists: CONTRIBUTING, "A Room Always Names Its Workspace". The check is `server/registryCrossover.js`, the repair `server/crossedListRepair.js`, and the device's half is `src/core/roomNames.ts`.
- 47 new tests, one of which builds a real DocumentManager with stand-in storage and connections to prove it never opens a room without its workspace or wires a doc under someone else's. Every part of the fix was undone in turn to check a test fails, and the repair was run against a real database before it touched anybody's.

## 1.56.3 - 2026-12-28

Another one turned up by the encryption review, and once again it had nothing to do with encryption. At this point the encryption branch is mostly a very expensive bug detector.

### Fixed

- **A reminder only reads a note you can still open.** Setting a reminder took the note's id on trust. When it went off, the server put the start of the note (about 180 characters) and its workspace's name into the push and the email, and nobody had checked whether you could open that note in the first place. Ids are long random strings nobody guesses, so in practice that meant people who used to have access: someone taken off a shared note or removed from a workspace still has the ids on their devices, and could have had the start of a note read out to them, one reminder at a time. Now setting one needs a note you can open, filed under a workspace you're in, and the server asks again when it goes off. If you've lost access since, you still get the reminder you asked for, but it says "You no longer have access to this note." instead of quoting it, and the note isn't read at all.
- **A refused reminder no longer jams the ones behind it.** Reminders set offline wait in a queue and go out in order. One the server refused would have stayed at the front for ever, with everything behind it waiting politely. A refusal now comes with a code the app knows, so it drops that one and carries on.

### Behind the scenes

- The "who may read this note" rule now lives once, in `findNoteRoomReader` (`server/roomAccess.js`), and the live note rooms use the same one. Two copies of an access check drift apart, and the December audit is what that looks like.
- `tests/reminder-access.test.js`: 15 tests, including the app telling a refusal apart from a dropped connection. Each part of the fix was broken in turn to make sure a test notices.

## 1.56.2 - 2026-12-25

Christmas, and a security fix, because of course. This one turned up while the encryption work was being reviewed, which is exactly why you review things.

### Fixed

- **Removing someone from a workspace now closes everything they had open, however their app spelled the workspace's address.** A workspace id is a long string of letters, numbers and hyphens, and the database will happily take it in capitals, without the hyphens or in curly braces and find the same workspace. The bit that closes a removed person's connections only looked for the normal spelling. So an app modified to open a note with, say, the id in capitals kept that note open after the person was removed, until they closed it themselves. It took someone who was already a member and an app doctored on purpose, but removed means removed. A note now has to use the standard spelling or it doesn't open at all.
- **The same trick, smaller: the membership cache.** For up to 30 seconds after a removal, a request with a differently spelled id could still get in, because the server remembered "member" under each spelling separately. One spelling now, so a removal clears it.

### Behind the scenes

- The check that decides who may open a note moved out of `server.js` into its own file, `server/roomAccess.js`, with tests, so it can be checked without starting a server. Same rules as before, plus the spelling one.

### For people running a server

- **Nothing to do.** No new settings, no database changes.

## 1.56.1 - 2026-12-25

A bug that's been sitting on the list since the first of December, finally dealt with. Three weeks of photos showing up twice and a spinner that just... sat there.

### Fixed

- **A photo you add shows up once.** Not once, then twice, then once again, and not twice for good either. Double-tapping Add, having the app open in two places, or a weak signal that lost the server's answer so the phone tried again: every one of those could save the same photo twice. Now each photo carries the id your phone gave it when you picked it, the server keeps exactly one photo per id, and a late resend gets the one it already has. A photo you've deleted stays deleted even if a stale copy of it turns up afterwards.
- **The flicker.** The app was supposed to hide its own "waiting to upload" copy once the server had the photo, and it matched them by name and file size. The server shrinks every photo when it saves it. So the size never matched, ever, and for a moment you saw both. Good plan, nobody checked it.
- **"Reading text" goes away by itself.** When the server finished reading the text in a photo, it told precisely nobody, so every other device kept spinning until you closed and reopened the note. It now says when it's done, the spinner clears everywhere, and the photo's words show up in search straight away.

### For people running a server

- **Nothing to do.** One new column on the photos table, added on start. No new settings.

## 1.56.0 - 2026-12-25

Merry Christmas. We spent ours teaching the app to let other programs in, very carefully, after spending Christmas Eve finding out how many ways it was letting people in without asking.

### Added

- **Access keys, so a program can work with your notes.** Preferences → Access keys makes a key for one workspace you can edit. A script on your computer (or, later, another app) can then read that workspace's notes and photos, make notes and checklists there, and change the notes it made itself. That's all it can do. It can't trash, share, label or move anything, touch anybody else's notes, or see your other workspaces, and the server checks every single change against that instead of trusting the program to behave.
  - **Making one asks for your password**, so somebody who picks up your unlocked phone can't quietly make themselves a key.
  - **The key is shown once.** We keep only a fingerprint of it, so not even a copy of the database gets anyone in. Lose it, switch it off, make another.
  - **Every key in the list says, in words, whether it works and why not**, like "You can't edit Family any more, so this key can't be used." No little grey icons to decode.
  - **Switching one off works on the very next request.** So does a password reset or "Sign out other devices", which now switches your keys off too and says so.
  - **A ready-made program comes with the source**: `scripts/notes/notes-cli.cjs` lists, reads, makes and changes notes in Markdown. Checklists you tick on your phone stay ticked when it rewrites them.

### For people running a server

- **Nothing to set up.** One new table, made on start, and no new settings.
- **If your proxy or Cloudflare blocks things that aren't browsers** (Bot Fight Mode, some firewall rules), programs using a key will be turned away before they reach the app. DEPLOYMENT.md, "Access Keys", says what to let through.

### Behind the scenes

- **The security review before release earned its keep.** It found that a cleverly built change could slip past the check on what a key may touch, and flip things like "trashed" on a note the key had made. It never left this computer, it's fixed, and there are tests that try it every time now. We said yesterday that new code is where new holes come from. Turns out we meant it.

## 1.55.0 - 2026-12-24

The last of the Christmas Eve audit. Every finding is fixed, and one of the "fixes" turned up a problem of its own, which is about how this whole day has gone.

### Security

- **An @mention only invites someone if you could have shared the note anyway.** Mentioning somebody who can't see a note sends them an invitation to it: that's the feature. But anyone who could type in the note could do it, including somebody you'd shared just that one note with, whom the Share box would have turned away. Worse, the server didn't know who had typed a mention. It guessed from whoever changed the note last, so with two people in a note it could credit yours to them, or theirs to you. Now it knows exactly who placed each mention, and only someone who can share the note gets an invitation out of it. Anyone else's mention of a person who can't see the note does nothing and tells them nothing, because telling them would show them the title of a note they can't open.

- **Typing a name to invite someone only finds people you know.** It used to look the name up across every account on the server, and then helpfully show you that person's email address. Now a name only matches people you share a workspace with or have shared notes with. Anyone else needs their email address, which you'd already have. Two people you know with the same name? It asks you to pick, instead of picking for you.

- **Suggestions only come from people you've dealt with.** The list behind the @ list and the Share box held everyone that anyone in your workspaces had ever shared a note with, names and emails, and view-only members saw it too. Now it's the people you share a workspace with and the people you've shared with yourself.

- **The Docker image's code is read-only to the app.** It runs as an ordinary user, but that user owned all of `/app`, so anything that ever got to run code in the container could have rewritten the server for next time. Now it can only write to its uploads, logs and text recognition models. Testing that turned up something nobody had noticed: every freshly created container was quietly downloading a piece of Prisma (the database toolkit) from the internet at start-up, because the image was built with the wrong one. It's built in properly now, so start-up no longer depends on someone else's download server.

- **A file path check now means what it says.** The check that keeps requests inside the app's own files would also have let one wander into a sibling folder whose name merely started the same way. Nothing lived there worth having, but still.

- **Checked, and fine:** we tried to make the office-file converter (Gotenberg) fetch web addresses hidden inside Word, OpenDocument and Excel files, five different ways. It fetched none of them.

### Added

- **The @ list knows which note it's in.** People who can already see the note come first. Below them, only if you can share the note, come people you know who would be invited by the mention. If you type a name nobody on the note has, it says so and what to do about it.

- **Mentions say what's going on, in words.** "Sam · invited" or "Elena · no access", in the editor, in checklist rows and on note cards, and they update the moment somebody accepts, declines or is removed. Tap one for the whole story, and (if you can share the note) a button to invite them.

- **The Share box says how you know each person** ("In your Family workspace", "You shared a note with them"), and leaves out anybody who can already see the note.

### Changed

- **"Viewer or Editor?" is only asked when it means something:** when the person you're mentioning is about to be invited, and it now says that's why it's asking.

### Behind the scenes

- **The debug log** (`DEBUG_LOGGING=1`) is written to `/app/logs/freeman-debug.log` in the container, set by the new `DEBUG_LOG_DIR`. You don't need to set it.

## 1.54.0 - 2026-12-24

Round four, and the end of the Christmas Eve pile. These are the smaller ones. None of them would let a stranger into your notes alone, but each was a door left on the latch, and a public repo is a bad place to leave a list of those lying around.

### Security

- **Other sites can't show the app inside their own page.** Nothing told browsers who was allowed to frame Freeman Notes, so any page could load it invisibly over its own and steer your click onto something like "Delete workspace". Now only the app itself may. **If you show it in a dashboard** like Homarr or Home Assistant, it'll be a blank box there until you add the dashboard's address to the new `ALLOW_FRAMING_FROM` setting. Every response also tells the browser not to second-guess file types, and links you follow to other sites no longer tell them which page you came from, so an address with a share link in it stays here.

- **A page policy is coming, in practice mode first.** The app's pages now carry a full list of what they're allowed to load and run, which is the browser's best defence if a script ever sneaks in somewhere. For now browsers only report what it *would* block, because getting that list wrong breaks the app for everybody. If your log shows lines starting `[csp] would block`, please open an issue with them (they never include full addresses). Once it's quiet, it gets switched on for real.

- **Live connections have to come from the app's own page.** The connections that carry your notes as you type checked your sign-in cookie and nothing else. Browsers send that cookie to a sibling address too, so if you self-host something else on the same domain and it ever got compromised, it could have opened your notes as you, in the background. Now a connection has to come from the app's own address. Behind a proxy the app works that out from what the proxy forwards, with or without Cloudflare; if one is refused, the log says so and to check `APP_URL`.

- **Sign-up is closed once the first account exists.** A fresh server on the internet was a race: sign-up was open by default and the first account becomes the admin. Now anyone can make that first account, and after that people join by an admin's invitation, or anyone can sign up if you set `AUTH_ALLOW_REGISTER=true`. Somebody turned away is told why and what to do instead.

- **Every request has a size limit.** A lot of the server read whatever you sent it, however big, into memory. One of them, the debug log, didn't even need you signed in, so anyone could fill memory and disk for free. Requests are capped now (imports get more room), and the debug log needs a sign-in and has a limit of its own.

- **Uploads are checked before they're kept.** A file was received in full, and only then did the server check you were allowed to add it to that note. Now each file waits at the door until that answer comes back, and a refused one is never stored anywhere.

- **Push notifications only go to real push services.** The address your device registers for notifications could be anything, and the server would happily send to it, which made it a way to get the server to knock on doors it shouldn't. Only the browsers' own push services are accepted now.

- **Taking someone's admin away takes effect at once.** Admin powers were read from the sign-in cookie, so a demoted admin kept them until that cookie was renewed. Now they come from the account on every request.

- **Smaller leaks, plugged.** A share link's preview showed the email address of whoever made the link to anyone holding it; it shows their name now. The "forgot password" page took longer to answer for addresses that have an account than for ones that don't, which was a slow way of asking "is this person here?"; it answers straight away now and sends the email afterwards. The readiness check and a debugging trace said more than they needed to, to people who didn't need to know.

### Changed

- **`AUTH_ALLOW_REGISTER` now defaults to closed.** If you run the Compose file and want strangers to be able to sign up, set it to `true`. Unraid installs keep whatever value they already have. Invitations work either way.

- **New optional setting `ALLOW_FRAMING_FROM`**, for dashboards allowed to show the app, separated by spaces. It's in the Compose file, `.env.docker.example` and the Unraid template (under advanced), and [DEPLOYMENT.md](DEPLOYMENT.md#security-headers) explains it, along with why HSTS belongs at your HTTPS proxy and not here.

## 1.53.0 - 2026-12-24

Round three. The sun has set on Christmas Eve and we are still in here.

### Security

- **One link can't freeze the server any more.** Paste a link and the server reads the page to build its preview. It did that on the same thread that runs everything else, with patterns that slow down badly on a page built to defeat them: 640 KB of tags that never close held the whole server for eight seconds, during which nobody's notes synced and nothing answered. A bigger page could have done it for minutes. Reading a page now happens off to the side, two at a time, and gets stopped after ten seconds. A page like that costs one link its preview and nothing else.

- **The sign-in signing secret is never a placeholder.** Every sign-in is signed with `AUTH_JWT_SECRET`, and whoever knows it can sign in as anyone. The Compose file filled in `change-me-before-beta` if you never set it, which is printed right there in the repo, and the server shrugged and started anyway. Now the app ignores that and every other placeholder from our example files, plus anything under 32 characters, and makes its own long random secret the first time it starts, keeping it in the database. You don't have to set it at all any more; if you do set a proper one, yours wins. **If you'd been running on the placeholder, everybody signs in again once after this update.** Everyone else won't notice a thing. [DEPLOYMENT.md](DEPLOYMENT.md#the-signing-secret) has the details, including how to change it.

- **Library updates for the known problems.** The editor's paste handling had a cross-site scripting hole upstream, the Word-document reader and the office-file parser could be made very slow by a crafted upload, and a handful of others had advisories of their own. All updated. The editor (TipTap) moved from 3.20 to 3.35 in one go, every part of it together, and email moved from nodemailer 8 to 11.

### Changed

- **`AUTH_JWT_SECRET` is optional.** The Unraid template no longer insists on it, the example env files leave it empty, and the Compose file no longer makes one up.

### Behind the scenes

- **A new `server_setting` table** for things the server makes for itself, the signing secret being the first. The migration runs on start.
- **If your emails stop after this update,** look for `EENVELOPE` in the log. nodemailer 11 refuses a badly written sender address it used to quietly fix, so `SMTP_FROM` should look like `Freeman Notes <notes@example.com>` or just `notes@example.com`.

## 1.52.0 - 2026-12-24

Round two of the Christmas Eve audit. Same day, same coffee, fewer swear words.

### Security

- **Resetting your password now actually locks the other person out.** A sign-in was a signed cookie the server never looked at again, so nothing could end one early. If you reset your password because you thought someone had your account, their copy carried on working as if nothing had happened, which is the exact opposite of the point. Now every account has a sign-out time, and any sign-in from before it is refused on every request and every open connection. Resetting your password from the email link signs out every device, including the one you used. An admin setting a new password for you does the same. And an account that's been turned off is refused everywhere, not just at the sign-in screen.

- **Taking somebody off a note or a workspace takes effect while they're looking at it.** Access was checked once, when a note opened, so somebody you'd removed (or made view-only) could keep reading and typing into whatever they already had open until their app happened to reconnect. On a phone that stays open, that could be days. Now their open notes are closed the moment you change them, and reopen only if they're still allowed in, at whatever they're allowed to do now. Deleting a workspace does the same for everyone in it.

### Added

- **Sign out other devices.** Preferences → User, under your name and email. Left yourself signed in on a phone you sold, or a computer at work? This signs out everywhere except where you pressed it, and that device stays signed in, open notes and all.

- **Being signed out says why.** Whoever gets signed out lands on the sign-in screen with the reason: the password was changed, an admin set a new one, another device signed them out, or the account was turned off. No more wondering whether the app just forgot you.

### Behind the scenes

- **Two new columns on the user table** for the sign-out time and its reason. The migration runs on start like every other one; there's nothing to set up, and nobody is signed out by updating.

## 1.51.0 - 2026-12-24

The day after the link-preview report, we sat down and went through every route that decides who gets to see what. Not a fun Christmas Eve. Most of what we found wasn't clever, it was just checks nobody had made, which is somehow worse. All of it is fixed below. Update soon.

### Security

- **Sharing one note with somebody now shares one note.** A note's attached drawings have their own access, handed out when you open the note. That hand-out checked that you could open the note, and then gave you whatever room you asked for, so somebody you'd shared a single grocery list with could ask for any other note in your workspace and get it. It now only hands out real drawings: never another note, and never a workspace's own lists. If you run your own copy, `docker exec freemannotes node server/auditAttachedDrawingGrants.js` lists any access that shouldn't exist, and changes nothing.

- **Taking somebody off a note keeps them off.** Removed people could walk straight back in: accept the old invitation again, accept another one still waiting from an @mention, reuse the link they joined with, or use a link they'd made themselves before you removed them. Their access to the note's drawings also stayed. All of those are shut. Only somebody who can still manage the note can let them back on, and inviting them again brings the drawings back too. Leaving a note yourself works the same way: to come back, you need a new invite.

- **Removing someone from a workspace turns off its links.** Every link to that workspace, and every email invitation nobody used yet, stops working, so the person you removed can't rejoin with a link they kept. Before you confirm, you're told so, and afterwards you're told how many links stopped and who made them, so you can send fresh ones. Anybody who opens a dead link is told why it's dead and to ask for a new one. That goes for every kind of dead link now: expired, turned off, note deleted, or you're no longer on the note. No more Refresh button that could never help.

- **Only the people who run a workspace can share from it.** View-only members could make edit links, invite people and change collaborators' roles. The app never showed them the buttons, but the server didn't care, and somebody who knows how to send a request doesn't need buttons. Now the Share box, links and role changes need a workspace owner or admin. Changing someone's role also changes it on the note's drawings and on any invitation they haven't answered yet, and making an admin into anything less stops their links at once.

- **Guessing passwords got a hell of a lot harder.** The sign-in limit counted guesses per address, and it read that address from a header anyone can write, so it counted nothing. We tried 200 guesses with made-up addresses and all 200 went through. Now there are three limits that don't trust anything the visitor says: 10 wrong passwords in 15 minutes (or 50 in a day) per account, wherever they come from; the same again, counted separately, for a browser that has signed in to that account before, so a stranger hammering your account can't lock you out of your own phone; and 30 in 15 minutes per real address for everyone else. When you're paused, the app says why, for how long, and that resetting your password gets you in now. Reset emails are capped at five an hour per address. Sign-in no longer gives away which email addresses have accounts.

- **One sign-in request could freeze the whole server.** No account needed: a fake email address long enough made the server's email check grind, and nothing capped how big the request could be. 80 KB of nonsense held up everyone for three seconds, and it got four times worse every time it doubled. Requests to sign in are now capped and the check can't go slow.

- **New passwords can't be the ones everybody guesses first.** `password1`, `P@ssw0rd!!`, `Summer2024!` and `12345678` all used to pass, because they're long and have a number in them. Signing up, resetting a password and an admin setting one now refuse the 10,000 most common passwords, with the decoration seen through, plus runs and repeats, and passwords made from your own name or email address. You're told why, with a suggestion. Passwords you already have keep working; nobody gets locked out of anything.

### Fixed

- **Somebody who'd just joined a workspace could be told they weren't a member** for up to 30 seconds after joining. Not anymore.

- **Offline, Accept said "Declined" and Decline said "Accepted".** The two messages were swapped. They aren't anymore. Christ.

- **"Generate link" could hand you a dead link.** It reused the link saved on your device without checking it still worked, so after a link was turned off you could keep sending the corpse. It now asks the server every time, and if it can't reach the server, it shows the saved one and says it hasn't been checked.

- **Sharing changes made offline that the server turns down now say why.** Some were dropped without a word and others were retried for ever.

### Behind the scenes

- **`TRUSTED_PROXY_COUNT`** is a new, optional setting for how many proxies sit between your visitors and the app. Most setups, Cloudflare included, are worked out on their own and need nothing. It's in the Compose file, `.env.docker.example` and the Unraid template, and [DEPLOYMENT.md](DEPLOYMENT.md#who-a-request-is-from) says how to check yours.

## 1.50.1 - 2026-12-23

### Security

- **Link previews and "add image from URL" no longer fetch addresses on your own network.** Paste a link and the server fetches the page to build the preview card. It would fetch any address at all, including the machine it runs on and the home network around it, and it followed redirects wherever they went. So anyone with an account could point it at your router's admin page, your NAS or another container, and read the title and opening text back out of their own note. "Add image from URL" was worse: it kept whatever image came back, ran OCR on it, and its error messages said which internal addresses answered. Both now go through one guard. It looks the address up once, refuses anything private or local, checks every redirect, connects only to the address it checked, and gives up after one overall time limit and size cap. Ugur Celik ([ucsurf](https://uc.surf)) reported it privately with a working proof and a suggested fix; thank you. If you want previews of your own network's pages and trust every account on your instance, `ALLOW_PRIVATE_NETWORK_FETCH=true` lets private addresses through (the server itself and cloud metadata addresses stay blocked either way). And while you're here: if you don't need strangers signing up, `AUTH_ALLOW_REGISTER=false`.

### Behind the scenes

- **Link previews read each page once.** The fallback parser for thin pages used to fetch the page a second time on its own, with no checks at all. It now reads the copy we already have, which is also one request fewer to sites that don't love bots.

## 1.50.0 - 2026-12-22

### Changed

- **Search results say what they found, and where.** Search "hair" with a grocery list holding the item "Hair dye - see pic" and a photo of the box, and you got a card wearing a photo of your rewards card, quoting the checklist, with a badge saying "OCR" over it, plus a row underneath reading "Hair Dye.png IMPORTANT... LOREAL" that didn't say it was a picture at all. Every part of that was technically true and the whole of it was baffling. Now the card is the note: its own banner or colour (the rewards card was just whichever picture the server happened to find first), and its own words, with the match marked. When the note's own text didn't match (only something inside it did), the card says "No match in the note itself" instead of borrowing someone else's words. The badge is gone. Each row underneath says what it is (Image, Document or Link) above its name, with what matched below: the text the camera read, without the file name glued to the front of it, or for a link, the bit of the page that matched when its title doesn't show it.

- **Searching offline lists the pictures, documents and links that matched too.** Last release's notes said pictures only come back from the server. That was wrong: your phone has always searched the names and text of the pictures, documents and links it has stored. It just never said which one had matched, so the list looked different the moment you went online. Now it builds the same rows the server does, and going online adds to the list instead of rearranging it. Open a picture from an offline search and you get the preview stored on your phone when the full picture never made it down.

- **The "note" filter chip is called "Note text",** because that's what it filters by.

### Behind the scenes

- **The rows under a result stay where they are when the second answer arrives.** Your phone's results usually land first and the server's a moment later. The server listed a note's pictures, documents and links in whatever order the database felt like, so rows could swap places under your eyes; it now uses the order the note itself does, the same one the phone stores. The phone's and the server's copies of "which rows, saying what" are run through the same test cases, so they can't quietly drift apart. They already had: the phone was still trimming snippets the old way, with dots at both ends, which the server stopped doing ages ago.

## 1.49.1 - 2026-12-22

### Fixed

- **Search results stopped jumping around while you just sat there.** Type a search, take your hands off the phone, and the list kept changing: 30 results, then 18, then 12, then 30 again, with "Loading…" blinking in between. Offline it was quick and steady. The search quietly started over every time the app refreshed its list of shared notes, its collections or its labels, and online those get refreshed all the time: on any change anyone makes in the workspace, and on every push notification. Each restart threw away the server's half-finished answer, showed this device's quick results, then its fuller ones, then the server's again, and on a slow connection the server's answer sometimes never arrived at all. Now a search uses those lists as they were when you stopped typing and runs once. A share that arrives mid-search shows up in your next one. Found by Dax, who noticed it was happening while he wasn't typing, which pinned it.

- **There's an Images filter now.** Pictures did have filters, two of them, called "OCR" and "Image name", which is what a database would call them. One "Images" chip now, next to "Document". Pictures only come back from the server, so the restarts above could also stop either chip appearing at all.

- **Filter chips on a computer can all be reached.** A row with more chips than fit scrolled sideways, which is great with a finger and impossible with a mouse wheel. On a computer the chips wrap onto another line instead. Phones still swipe.

### Behind the scenes

- **The sync report now times searches.** With `?syncDiag=1` on, each search gets a line when it starts, one when this device's results arrive, and one for the server's, including how much of the wait was the server's own work (loading every note versus reading them) and over how many notes. Searching online is still slower than it should be, and the server re-reads every note you can see on every search; this is to find out how much that costs before deciding what to do about it.

## 1.49.0 - 2026-12-22

### Added

- **Notes opened from search show you what was found.** Tap a note in your search results and it opens already scrolled to the first match, with every match ringed and the one you're on filled in. A strip at the top says "inbox · 1 of 7", with arrows to step through them and an X to clear the rings. The rings look nothing like a highlight you made yourself (those are plain fills), they're only drawn on your screen and never saved into the note, so nobody else ever sees them, and you can type away with them showing; a ring just follows its word. If a match is hiding in a collapsed section or among the ticked-off checklist items, that part opens for this visit only: next time you open the note it's folded up again, just how you left it. The note's title gets ringed too. And if the note normally jumps to the bottom when it opens, it doesn't when you came from search, because the match is the point. Checked end to end on a phone-sized screen, including a checklist where the rings refused to move or go away until we told the rows they were allowed to.

## 1.48.1 - 2026-12-22

### Fixed

- **A picture in your search results now opens the picture.** Tapping one opened a little window of every picture in that note instead, and left you to find the right one yourself. Now it opens the picture you tapped, with the text the search found in it shown along the bottom and the word you searched for marked. If the note had other matching pictures, the arrows (or a swipe) step through those.

- **The search bar stopped coming back from the dead.** Open a picture or a document from your search results, close it, and there was the search bar again: open, empty, and in the way. Opening one only cleared the text you'd typed and left the bar itself sitting underneath. Now opening anything from search closes the bar properly, and Back from the picture takes you to where you were before you searched, in one press. (The first try at this fix left a ghost copy of the grid behind, so the next Back did nothing at all. The end-to-end test caught it before you could.)

- **The X on the Documents (or Images) chip really leaves.** Open the Documents gallery, open search, tap the X on the "Documents / Personal" chip, and you got the notes grid with the search bar stuck open. Close the search, or press Back, and the Documents gallery came right back. The X only repainted the top layer, and the gallery's own layer underneath survived to be landed on. Now the X steps back off the gallery and everything open on top of it, straight to the grid, without the gallery flashing past on the way. Back from there offers to exit, like it should.

## 1.48.0 - 2026-12-22

### Changed

- **The Images and Documents galleries finally look like they belong to the same app.** They'd grown up apart: images three across with the note's title and no name at all, documents two across with the file name and no date, different headers, a download button on one and nothing on the other. Now both use the same card, two across on a phone: the picture, the file's name, the note it's in, then one line like "PDF · 212 KB · 2 pages · Dec 9". The label and people counts are gone. They described the note, not the file, the sidebar's filters already cover them, and on most cards they said "0 · 0" with great confidence. Opening a picture still shows its note, collection and labels at the top.

- **Photos stop being called "photo-1".** Our camera numbered every shot from 1, starting over each time it opened, so a grocery list could end up holding five "photo-1"s. Phones are no better: IMG_2041, PXL_20261205_183022, Screenshot_20261205-1830_Chrome. A name like that is now never shown. The picture is called by when it was added ("Dec 18, 4:12 PM") instead, in the galleries, in a note's attachments sheet and in the viewer (search results just say "Image", with the bit that matched underneath). A name you typed always shows, sorting by Name puts the nameless ones after the named, and renaming one starts with an empty box rather than "photo-1".

### Added

- **A "···" button on every gallery card, with Open note at the top.** You could find a photo of the furnace label in the gallery, but you couldn't get from there to the note it lived in. Now you can, and Done brings you back to the gallery right where you were. Pictures also get Share and Download, which documents already had.

### Fixed

- **The picture viewer finally zooms the way your fingers expect.** Pinching grew the picture out of the middle of the screen, wherever your fingers were, and moving both fingers did nothing at all. The pinch only ever looked at how far apart your fingers were, never where. Now the bit of picture between your fingers stays between your fingers while you zoom, and moving them moves the picture. Worse, once you were zoomed in, flicking around the photo kept throwing you to the next one: any long pan that reached the edge counted as "next please", and so, now and then, did lifting your last finger after a pinch. Zoomed in, a drag is now only ever a pan. It glides after a flick, stretches a little at the edges and springs back. To change picture, zoom out and swipe. And while you're not zoomed, the picture follows your finger as you swipe, so you can see it going. Double tap zooms in on the spot you tapped, and double tap again to zoom back out. Checked with real two-finger touch on a phone-sized screen, measured to the pixel.

- **A card's menu on the left-hand side of a phone hung off the edge of the screen.** It was lined up with its button's right edge, and a left-column button doesn't have a menu's width of room to its left. It now slides back on screen before it's drawn.

### Behind the scenes

- **The galleries ask the server less.** They asked who every note with attachments was shared with, on every open, to fill in the people count. With the count gone, they only ask while the people filter is on.

## 1.47.2 - 2026-12-22

### Fixed

- **Dragging attachments into order works with a finger, and with an S Pen at all.** In the attachments sheet, picking up a photo, link, drawing or document by its grip mostly just... didn't. The list was using the drag library's own touch handling, which waits a beat to see if you mean it and gives up the instant your finger moves during that beat. Which is exactly what a finger does when you press and drag in one motion, i.e. every time. A stylus is even twitchier on glass, so the S Pen never got anything off the ground. The list now uses the same drag handling as checklists (which never had this problem): little wobbles are ignored, and the row lifts as soon as you actually move. The grip is a bit wider on phones too, so you don't need sniper aim to find it.

### Added

- **A little buzz while you drag attachments.** A tick when the row lifts, and a lighter one each time the others shuffle to make room, so you can feel where it'll land without squinting at it.

## 1.47.1 - 2026-12-22

### Fixed

- **Back no longer reopens a note you just closed with Done.** Open a note, swipe the attachments sheet up, press Done with it still showing, and you land on the grid like you should. Then press Back, expecting the "exit the app?" prompt, and the note you just left pops right back open. The sheet keeps a history entry of its own on top of the note's, so Back closes the sheet before the note, and Done never took it off: it couldn't step back past an entry that wasn't the note's, so it closed the note in place and left both entries sitting there for the next Back to trip over. The drawing editor's sheets had exactly this bug a week ago and got fixed then; the attachments sheet, the one that's been around longest, never got the memo. Now Done (and Cancel) close the sheet, take its entry off, and close the note once that has landed. Found by Dax, who narrowed it down to "only when the sheet is open" before we'd written a line of code.

### Behind the scenes

- **The sync report now records the back button.** Built to catch the bug above before Dax pinned it down by hand, and kept because the Android back button has made fools of us from the source more times than we'd like to count. With `?syncDiag=1` on, the report gets a BACK BUTTON / HISTORY list of the last 80 history steps: what was pushed and replaced, where each Back landed, which way Done went, and whether Chrome thought a finger was involved. Does nothing unless the report is switched on.

## 1.47.0 - 2026-12-22

### Added

- **Share into a note you already have.** Sharing a photo, a downloaded PDF or some selected text to Freeman Notes used to make a new note, every time, which is great right up until you want the recipe's ingredients on the grocery list. Now a "Save to" screen asks first: New note (one tap, same as before), the notes you last shared into, this workspace's notes in grid order, and a search that reaches every workspace. Text goes on the end of a note as new lines; on a checklist, each line becomes an item at the bottom, with the "- " and "•" bullets taken off, and ticked-off copies cleared the same way typing does it. Photos and documents attach like they always have. Then the note opens at the bottom, right on what you added. A note you can only view, or a drawing when you're sharing text, stays in the list greyed out with the reason underneath, rather than vanishing or failing after you pick it. Late search results go underneath the ones already showing, so nothing jumps just as your thumb lands on it. And if you pick a note that hasn't reached your phone yet while you're offline, it says so on that row and lets you pick something else; the share isn't lost. The screen is up from the moment the share opens the app; the first build showed the grid first and dropped the screen on top of it a beat later, which was just long enough to wonder what had broken.

### Fixed

- **The attachments handle no longer vanishes when a photo lands in an open note.** Share a photo into a note and it opens with the photo on its way in; a moment later the little drag handle above the toolbar disappeared. When the photo turned up, the attachments panel scrolled it "into view", and scrollIntoView doesn't stop at the panel: it scrolled the 28-pixel strip that shows the closed sheet's handle, by about 300 pixels, so the handle slid out of its own window. A guard against exactly this existed, but it was "don't scroll for half a second after opening", which works right up until a phone takes longer than half a second to load the photo. Now the panel only scrolls its own list, and the strip can't be scrolled at all.

- **A note could get stuck on "Loading editor…" for good after sharing to the app.** Share a photo into the grocery list, leave, share another, and the list wouldn't open any more, while every other note did, until you cleared the app's data. Each share opens a fresh copy of the app, and the old copy, paused by Android in the background, could be paused in the middle of saving that note on the phone. A paused save keeps its hold on the note's storage, so the new copy waited behind it, politely and for ever. Now, on phones and tablets, the app stops starting new saves the moment it goes into the background and makes them when you come back (nobody edits a hidden app, and anything arriving from others is on the server anyway). The diagnostics that pinned this down stay in `?syncDiag=1`. And if a note's copy on the phone ever can't be read at all, the app now says so in the diagnostics and fetches the server's copy, instead of waiting without a word.

## 1.46.0 - 2026-12-21

### Added

- **Checklists stop collecting duplicates of what you've already bought.** Add "Milk" to a list with a ticked-off "Milk" in its history (or, on a grocery list as old as ours, twenty of them) and the completed copies are cleared out the moment you move on from the item: Enter, another row, or Done. The row you typed stays exactly where you put it. This is the opposite of the auto-merge we pulled in November, which revived last week's milk and dragged it back into the list along with whatever it was carrying; here nothing in the active list moves, the completed section just gets shorter. Completed items with sub-items, or under a different parent item, are left alone, and so is anything that only starts with what you typed ("Egg" doesn't touch "Eggs").

- **Import from Evernote.** Export a notebook (or several) as `.enex` and hand the files over. Notes come with their titles, tags as labels, created and edited dates, and attachments: photos and PDFs go up the usual way, and anything we can't keep (voice memos, mostly) is named on the review screen rather than quietly dropped. Formatting comes too, including headings, lists, highlights, links, tables and code blocks. Evernote has written to-dos two different ways over the years and real exports mix both, so we read both; a note that's nothing but to-dos becomes a checklist. Several notebooks become collections, a clipped web page keeps the page it came from, and importing the same export twice doesn't double anything.

- **Joplin's JEX export opens directly.** Joplin's "Export all → JEX" is a tar file with a different name, and we didn't read tar at all, so it just sat there being a file. Now it opens like a ZIP does, reading only the headers until a note actually needs its photo, so a JEX full of pictures doesn't land in memory all at once.

### Fixed

- **Closing search with back no longer leaves the keyboard stuck open.** On a phone, closing the search bar with the X was fine, but closing it with back left the (now invisible) search box holding the focus, so the keyboard kept popping up for it: on the grid, over every note you opened, with no formatting toolbar because the note never had the focus. Done brought you back to the grid with the keyboard still up. Search now lets go of the focus however it's closed, and the hidden box can't take it back.

- **Bear notes no longer all come in called "text".** Bear exports each note as a little folder named after the note, with the words in a file called `text.md`. We were naming notes after the file. Now they're named after the folder, which also stops being mistaken for a collection, and the pictures inside come along.

- **Joplin: a note of nothing but checkboxes is a checklist now**, like it already was from every other app. And a picture whose record forgot its file extension (Joplin does this, at least for SVGs, as a real export showed us on day one) is found by its id instead of being reported missing.

- **Re-importing doesn't leave an empty label behind.** Import a Keep export, then import it again with "Label every note" ticked, and you got a shiny new "Keep" label in the sidebar on precisely nothing: the notes were all here already, so the import (rightly) left them alone, but it made the label first and asked questions later. Now the label is only made once at least one note is actually new, and it only goes on the new ones. Notes you already had, from an earlier import or otherwise, are never touched.

## 1.45.0 - 2026-12-21

### Added

- **Label an import so you can find it again.** Importing into a workspace that already has notes now offers to put one label on every imported note ("From Google Keep" unless you say otherwise), so one tap in Labels shows just the import, and the rest of your notes stay out of the way. It's ticked by default, the name is yours to change, and undoing the import takes the label away with it. Importing into a new or empty workspace doesn't ask, because there it would tell you nothing.

### Fixed

- **Imported notes slot in by date instead of piling up on top.** A Keep note from August used to sit above the note you wrote in Freeman on October 1st, because every import went in at the very top whatever its age. Now each imported note lands just above the first note that's older than it, so the two histories interleave the way you'd expect. It goes by when a note was made, because that's how Freeman places its own notes. Notes already imported keep their spot; switch the grid's sort to Date created to see them in order.

- **Batch-trashed notes stay trashed.** Trash a pile of notes your phone had never opened (say, a Keep import done on the PC) and some of them wandered back onto the grid. The phone wrote "trashed" into an empty copy of each note before the server's copy arrived, and when it did, the two writes had never heard of each other, so Yjs settled it with what amounts to a coin toss. We checked: 1,000 lost out of 2,000. Now the phone remembers what you asked for and, once the real note lands, checks it held and says it again if not. Second time round it wins outright. Works offline too: the note goes when you press the button, and the rest sorts itself out whenever the server turns up. Same fix for restore, archive and unarchive.
- **A batch moves the grid once, not forty times.** Select twenty notes, hit trash, and the grid used to reshuffle every time a group of twelve finished, which looked about as calm as it sounds. Now every selected card leaves together the moment you press the button, the grid closes up once, and the saving carries on quietly behind the count in the bar.

## 1.44.1 - 2026-12-21

### Fixed

- **Dragging attachments works on the first try on a phone.** In 1.44.0 the first drag lifted the row about a millimetre and then froze, and you had to grab it again. To keep the dragged row above the sheet we drew a copy of it at the top of the page, and the drag library quietly removes the original while the copy is up, including the grip under your finger. A phone keeps sending your finger's movement to whatever you first touched, so with that gone, the movement went nowhere. Desktop didn't care, because a mouse doesn't work that way. Now you drag the real row, and we correct for the sheet's own position so it still lands under your finger.

## 1.44.0 - 2026-12-21

### Added

- **Sort a note's attachments, or put them in your own order.** A note with a couple of photos never needed this. A note with dozens of photos, links, drawings and PDFs did, and all it could do was list them newest first. Each tab in the attachments sheet now has a sort button: newest, oldest, by name (where "Invoice 9" comes before "Invoice 10", like a person would expect), or custom. Links keep their old default, the order they appear in the note. In list view every row has a grip, so drag things wherever you like and the tab switches to your custom order. The order belongs to the note, so everyone on it sees the same arrangement, and it works offline like everything else. Anything added after you've arranged a tab lands at the top, where you'd look for it. Card view shows your order but can't drag, because the drag library only does straight lines.

## 1.43.2 - 2026-12-21

### Added

- **It says "beta" now, because it is.** Nothing anywhere admitted it, so people found out the fun way. There's a little "beta" tucked on the FN logo, a Beta pill and a short heads-up on the sign-in screen, and Preferences → About says it plainly and has a **Report a bug** button that goes straight to the GitHub bug form. The README, the Unraid template (which now carries Unraid's own beta flag, so Community Applications labels it) and the install description say so too. The home-screen icon deliberately doesn't: at 48 pixels a beta tag is a smudge, and changing an installed icon twice is a chore for everyone.

## 1.43.1 - 2026-12-21

### Fixed

- **Pinned notes are there when the app opens, not a beat later.** The grid draws from a saved snapshot on launch, and that snapshot only has room for about 400 notes. It kept them in the order they're stored, which ignores pins, and new notes go in at the front. So the Keep import shoved a thousand-odd notes ahead of the old pinned ones, they fell off the end, and every cold start drew the whole grid without them and then popped them in on top once they'd loaded. Pinned notes get first claim on the snapshot now. It needs one launch to save the new snapshot, so the first open after updating may still do it, and after that they're just there.
- **The Images and Documents galleries show up straight away.** Opening either one used to start with an empty screen, and the photos crawled in over about 20 seconds for 75 of them. The next time you opened it, it did the whole thing again. Offline it was instant, which was the clue. The gallery asked the server about every single note in the workspace, one request per note, six at a time. A note's photos didn't appear until its turn came. Then it started the whole walk again from the top every time another note finished loading, which on open is about once per note. After a Keep import that's a thousand-odd notes, so yes. Now everything your device already knows goes on screen in one go. The server gets asked about the lot in one request per 200 notes, and only what changed gets redrawn. It also stopped looking up who each note is shared with for notes that have no photos to show, which was another thousand requests nobody could see the result of.

### Added

- **Select a bunch of notes and deal with them at once.** Pick "Select" from any card's menu, or the Select button above Archive and Trash, then tap cards to tick them. A bar at the bottom has All, None and Invert, plus whatever makes sense where you are: Archive and Trash on the grid, Unarchive and Trash in Archive, Restore and Delete forever in Trash. Phone Back or Esc gets you out. This exists because a Keep import dumped a thousand-odd notes into Archive, and deleting them one menu at a time is how you end up hating software.
- **"Move all to trash" in Archive.** One button, one "are you sure", done. If any of those notes are shared with people, you get told once, not a thousand times.

### Changed

- **The sidebar shortcuts stay at the top.** On the phone, Images, Documents, Archive and Trash used to float up and out of sight the moment you opened a filter. They're pinned to the top of the drawer now, and whatever scrolls under them goes soft and blurry instead of colliding with them. They're also just big plain icons with their names under them, picked by a family vote from five mockups after a brief and regrettable glass-and-brushed-metal phase.

### Fixed

- **Moving a note to the trash is instant.** Tapping "Move to trash" used to leave the card sitting there for a few seconds. Before trashing anything we asked the server whether the note was shared (so we could warn you that trashing ends the share), and we waited for the answer, on two bars of signal, every time. The phone already knew: it keeps that list to draw the little people chip on the card. It asks itself now.

## 1.42.0 - 2026-12-20

### Added

- **Shortcuts on the app icon.** Long-press it on Android for New note, New checklist and Quick reminder (right-click it in the Windows taskbar and New drawing is there too). Android only has room for three: Chrome helps itself to the fourth spot for "Site settings", which we found out when Quick reminder quietly turned into it. The icons are the dark tile now, after the first ones turned out to be light grey on a white plate, which is a bold choice for something you're meant to see. It works offline too. Android refreshes installed apps on its own schedule, so the shortcuts can take a day to turn up; reinstalling shows them straight away. iPhones don't offer these for home-screen apps, sorry.
- **Share to Freeman Notes.** On Android, pick Freeman Notes in any app's Share menu (Windows' Share works too) and you land in a new note already holding what you shared: a link with its preview, some text, photos, PDFs and office files. It works offline; the note syncs when you're back. Videos and other things a note can't hold get named instead of quietly vanishing. The first try got a black screen saying "Method Not Allowed": your phone learned it could share to us before the part of the app that catches shares had updated, so the share went to the server, which had never heard of it. The server now passes the text and links along, and only asks you to reopen the app and share files again. Like the shortcuts, Android may take a day to offer it, or reinstall. iPhones don't let home-screen apps receive shares, which is becoming a theme.
- **Parts that touch are connected, like CAD.** In drawings and PDF markup, drop or move a symbol so one of its ends lands on another symbol's end, or on a rail, and it snaps the last few units and joins up. Pull them apart later and the connection stretches into a wire instead of quietly letting go. Undo takes back the move and the joint together. Deleted a joint because you wanted two parts to just sit next to each other? Nudging one won't sneak it back.

### Changed

- **You choose the DNS servers in Docker Compose.** We had Google's hard-coded, which is a funny thing to find in an app about keeping your notes to yourself. They're still the defaults, so nothing changes unless you set `DNS_SERVER_1` and `DNS_SERVER_2`.

### Fixed

- **Leaving a shared note from Bubble view leaves it.** It used to put the note in the owner's trash, and everyone else's, while you stayed on it as a collaborator: the exact opposite of leaving. The grid and the editor learned this months ago. Bubble view never got the memo.
- **Swiping in a note on your phone no longer scrolls the notes behind it.** Start a swipe on the bottom toolbar, or above an open attachments panel, and the grid underneath went for a ride. One missing line of CSS, which is the same missing line we've fixed in about nine other places. It's in the rules now.
- **Workspace invitations in the bell show who sent them.** Note invitations had the sender's picture all along. Workspace ones got a lonely letter in a circle.
- **"Shared a note with you" now says which note.** In the inbox and in the notification. The code that writes the card always had room for a title; nobody ever handed it one.

## 1.41.0 - 2026-12-19

### Added

- **An Archive you can actually open.** The app has known what an archived note is for ages. What it never had was anywhere to see one, or a button to make one. We noticed when an import politely filed 1,057 notes into a room with no door. There's now an Archive in the sidebar, on the phone too, and Archive / Unarchive in every note's menu.
- **iPhone notifications, without paying Apple a cent.** Apple quietly allowed normal web notifications on iPhones in iOS 16.4, with the same keys Android uses. We were still sending every iPhone down the Firebase road, the one with the developer account and the annual fee, so they got email instead. Add the app to your home screen, turn notifications on in Preferences, done. None of us owns an iPhone, so if you do: please tell us it works.
- **Archiving a note you've shared only tidies your side.** The people you shared it with keep it where it was. Inside a workspace it's archived for everyone in it, the same way Trash works.

### Fixed

- **Bubble view leaves archived notes out**, like the grid does.

## 1.40.0 - 2026-12-19

### Added

- **Import your notes.** Import was half built and hidden; now it's finished and it's in every build. Google Keep is the one we've beaten on properly: 1,343 real notes went in with their text, checklists, colours, pins, labels, archive, dates and photos, and every word came out the other side. Point it at your Takeout folder or zip and it tells you what it found, and what it can't bring along, before it touches anything. Put the notes in a new workspace or one you already have. Readers for Obsidian, Notion, Joplin, OneNote, Markdown and plain text are in there too. They've had a lot less abuse than Keep, so if one of them does something daft, tell us.
- **Importing the same thing twice is fine.** It skips the notes you already have. If the tab dies half way, pick the same export again and it carries on, including photos that never made it. Changed your mind? Every import can be undone.
- **Export a whole workspace.** You get a zip of Markdown files, with their photos, documents, labels and collections. The old one was, to be blunt, bad: it lost all the formatting, skipped every second note with the same name, and turned seven shared notes into one empty file called "Untitled". Notes can be exported and imported again without changing a thing. We checked that with a quarter of a million made-up notes, because we no longer trusted ourselves.

### Fixed

- **A big workspace no longer takes seven minutes and a tranquilizer to load on a new device.** After that 1,343-note import, the grid filled with grey cards that resized, jumped and vanished while you tried to scroll. The grid was working out the entire workspace again every time one note showed up, every note opened its own connection to the server, and 1,057 archived notes were drawn as normal ones until somebody told the grid otherwise. Now notes come a hundred at a time, whatever's on your screen first, and a card isn't drawn until we know what it is. The server hands over all 1,343 in under half a second.
- **Importing doesn't rearrange the grid while it runs.** The new notes show up together when it's done.
- **A huge workspace can't fill up the browser's storage any more.** The saved picture of the grid was up to 3.4 of the 5 million characters a browser allows, and once that's full every save fails without a word.

### Changed

- **The setup docs were checked against the code, line by line.** A fair few were wrong. DEPLOYMENT.md is rewritten and now mentions Gotenberg, which it had never heard of. The Unraid template lost two settings that did nothing.
- **Redis really is optional in Docker Compose now.** Set an empty `REDIS_URL` and it's left alone. The container also warns you at startup if you're still using the example login secret.

## 1.39.0 - 2026-12-18

### Changed

- **Drawings are rebuilt on the PDF markup tools, and Excalidraw is gone.** Marking up PDFs turned out to be a better drawing tool than the drawing tool, so drawings now run on the same engine with no PDF behind them, just white pages. Open a new drawing and the pen is already out on a blank page: drag and you're drawing. Undo and redo float in the corner where they never move. The page pill in the bottom corner adds pages and bookmarks them. This first version is the Simple set: select, pen, highlighter, eraser, line, arrow, rectangle, ellipse and text. The title, colour, reminders, collaborators and the ⋯ menu all work as before.
- **Drawing cards show the drawing, cropped to what's drawn.** The thumbnail is drawn straight from the markup instead of booting all of Excalidraw just to paint a card, so a grid full of drawings loads faster.
- **A drawing exports as a PDF**, one page per page, through the same writer that exports marked-up documents.
- **A drawing's tool bar on a phone is one row now, and it doesn't scroll.** It had grown into two rows you swiped back and forth through, hunting for the one thing you wanted, which is a fine way to run a filing cabinet. Now it's seven tools and a colour button, and they all fit. Tap a tool that's already on and its choices open above it, all at once and with names; what you pick is what that spot on the bar becomes. Colour, width, line style and fill share one panel. Pick something on the page and the row swaps to what you can do with it (turn, copy, front, back, delete), and the X swaps it back. Start drawing with a panel still open and it gets out of the way without making you tap twice. PDF markup on a phone keeps its old bar for now.
- **Cards don't change colour to match their banner any more.** A banner used to repaint its whole card: body, title row and border. That was charming when a few notes had one. Then we gave every note a banner, and the grid turned into a paint swatch book. Now the banner is a picture on a normal card, in your theme's colours or the note's own. If you liked the swatch book, **Color cards from their banner** in Appearance, right under "Banners for every note", puts it back exactly as it was, on this device.
- **Every editor says Cancel and Done, in words.** The ✕ and the floppy disk are gone. Nobody has seen a floppy disk since the last time someone defragmented, and a ✕ that sometimes meant "throw this away" and sometimes meant "close, it's saved" was a coin toss. Notes, checklists and drawings all work the same now. A **new** one has Cancel (throws it away) and, once there's something worth keeping, Done. An **open** one saves as you go, so it only has Done. On a phone they sit bottom right where the icons were (top right on a drawing, whose bottom edge is its tool bar); on a desktop they've moved up to the title row.
- **The app got a lot lighter.** Excalidraw took about 5.8 MB of JavaScript, a stylesheet loaded on every start, and 234 font files (209 of them slices of one Chinese font) that every phone downloaded on install. That's 14 MB less for a jobsite hotspot to choke on. The drawing libraries and the server code behind them went too.

### Added

These came for drawings, but the engine is shared, so PDF markup gets them too.

- **Filled shapes.** Rectangles and ellipses can be filled from the new Fill row. A filled shape picks and erases from anywhere inside it, not just its outline, and the fill shows on the card thumbnail and in exported PDFs.
- **Bring to front and send to back**, as buttons beside Cut and Copy, or Ctrl+Shift+] and Ctrl+Shift+[. A group keeps its own order when it moves, and a pasted copy lands on top.
- **Turn anything boxy to any angle.** Rectangles, ellipses, text and symbols get a rotate handle on a stalk above the selection: drag it round like a clock hand. It sticks to upright and sideways when you're close, and Shift turns in 15° steps. Space still does a quick quarter turn, and now that works on boxes and text too, not just symbols. Turned things resize from the corner you'd expect (the opposite one stays put), turned text can still be typed into where it sits, and the card thumbnail and the PDF export both draw it turned.

- **Dashed and dotted lines.** Pen strokes, lines, arrows, rectangles and ellipses get a Solid / Dashed / Dotted row beside the widths, for a new line or a selected one. The dashes scale with the line's width, and the page, the card thumbnail and the exported PDF all draw the same pattern. An older version of the app just draws them solid.

Drawings only (a paint bucket on someone else's print isn't a thing anyone needs):

- **Advanced mode.** A switch in the drawing's header (a sliders icon on a phone, "Advanced" on a desktop) turns on the rest of the PDF markup kit: symbols, revision clouds, move markers, measuring with a page scale, layers, and graph paper when you add a page. It's the same pop-up, Layers panel and scale panel you already know from prints, minus what a drawing has no use for (callouts, comments, stamps, Count circuits, trade sets). Each drawing remembers its mode on your device, and new ones start Simple. Switching back to Simple only hides the extra tools: everything you drew with them stays on the page.
- **A fill bucket** (G, as in Photoshop). Tap a rectangle or ellipse to fill it with the bucket's colour, or tap empty page to colour the page itself. It fills the innermost shape you can actually see where you tapped, so a small box inside a big one gets the small one whichever was drawn first. The page colour is one colour for the whole drawing, every page, and it shows on the card thumbnail and in the exported PDF. Missed a shape and flooded the page? Undo takes it back like any stroke. "No fill" pours white back onto the page, or takes a shape's fill away.
- **More shapes, under one Shapes button** (X). Pick Triangle, Diamond, Polygon or Polyline from its row. Triangles and diamonds drag out like a box and do everything a box does: fill, turn, dash, resize. Polygons and polylines go down a click (or tap) per corner. Click the first corner to close a polygon, or double-click, press Enter, or hit Finish. Backspace (or the button beside Finish) takes back the last corner. Select one later and every corner has its own handle. Polygons fill and bucket-fill like any other shape; a polyline is open, so it can't. PDF markup gets the Shapes button too, because a revision triangle is a thing on real prints.
- **Rounded corners** for rectangles: an on/off button in the Rectangle tool's row, and on a selected rectangle.
- **A Layers button in the drawing's header** in Advanced mode, the same stacked-layers button the PDF viewer has in its top bar. The tool bar's layer chip still opens it too.
- **Schematic symbols, 67 of them.** A new Schematic group in the symbol library, North American (NEMA / ANSI) style, for ladder diagrams and circuit sketches: control relay, contactor and timer coils; normally open and closed contacts, on-delay and off-delay timer contacts, 3-pole contactor contacts; overloads; push buttons; SPST, SPDT, DPST and DPDT switches; Hand-Off-Auto; pressure and float switches and thermostats (NO and NC), limit switches (NO, NC, held closed and held open); timer contacts drawn the NEMA way, arrow up for on-delay and arrow down for off-delay; fuses; 1-, 2- and 3-pole breakers; transformers; single- and three-phase motors; pilot lamps, buzzers, speakers; AC and DC supplies, ground and terminal blocks; diodes, zeners, LEDs, SCRs, bridge rectifiers; resistors, potentiometers, NTC and PTC thermistors, photocells; capacitors, inductors; NPN, PNP and N- and P-channel MOSFET transistors; op-amps; and AND, NAND, OR, NOR, XOR and NOT gates. They all share one scale with their leads on the same line, so a row of them lines up as a rung. Each one names itself as it goes down (CR1, CR2, PB1, M1…), numbered through the whole drawing, and a contact takes the label of the coil you placed last, because it belongs to it. The label always reads left to right, above the symbol or beside it when it's turned, and it's a field in the options row when the symbol is selected: type to rename it, clear it to hide it. A pilot lamp's lens takes the fill colour, so red, green and amber lights are a tap of the fill bucket. Select one and orange dots show its terminals, which is where wires will attach in a later release. In PDF markup too, since the symbol library is shared. An older version of the app draws the symbols but not their labels or lens colour.
- **Page sizes.** In Advanced mode the Pages panel has a Size block for the page you're on: Letter, Legal, Tabloid, A4, A3 and ARCH C, D and E, landscape or portrait. Each page has its own size, like a print set, and a page you add copies the one you added it from, so set page 1 to Tabloid and the rest follow. What's drawn stays exactly where it was, pinned from the top-left corner. Going smaller (or turning a landscape page portrait) would cut part of the drawing off, so it asks first instead of quietly hiding your work, and Undo puts the old size back either way. The exported PDF comes out at the real paper size. Simple mode keeps whatever size the pages already are and just doesn't offer to change it.
- **A Hand for phones.** The drawing tool bar has a Hand at the front on a phone: while it's on, a one-finger drag just moves the page around, with nothing selected or drawn by accident. Pick any tool to draw again. A drawing that already has something on it opens with the Hand on a phone, because the first thing anyone does there is look around; a new, empty one still opens with the pen out.
- **"Dean is drawing on Base, which you've hidden."** Which layers are showing is yours alone, which is the whole point of layers, and also how a coworker once drew on Base for ten solid minutes while it sat hidden on the other screen, and two people stared at a page where absolutely nothing was happening. Now, when someone else's work lands on a layer you've hidden, a banner over the page says who, and which layer, with **Show** and **Dismiss**. Once per layer per visit, so a coworker on a roll doesn't bury you in banners, and it never unhides anything by itself. Work they did while you were away gets "drew on" instead of "is drawing on". The tool bar's layer chip also shows an eye-slash and how many layers are hidden for as long as any are, and both the banner and the chip pulse when a notice arrives, with the same ring the + button fires on a long press. On a phone, if the chip has scrolled out of sight in its row, that row's edge pulses instead. In PDF markup and drawings, Simple mode included (layers hidden in Advanced stay hidden there, and the banner's Show is then the way back). To know whose work it is, every markup now remembers who saved it last; older versions of the app ignore that and show up as "Someone". The same goes for a layer you've faded to 30% or less, where a pen line goes faint pink and a highlight basically gives up: "Dean is drawing on Base, which you've faded to 20%", with **Base to full** to turn it back up. Fading above that stays quiet, because that's just tracing. Showing a layer that was hidden *and* faded that far brings it back to full too, or you'd unhide it straight into a ghost.
- **Wires.** A Wire tool (J, as in join, because W was already the measured path), in Advanced drawings and in PDF markup. While it's out, every symbol shows its terminals as little orange dots: schematic symbols where their leads are, anything else at the middle of each side, so flowcharts and one-lines wire up too. Drag from one terminal to another and you get a wire that's actually attached at both ends, square by default (one bend, whichever way you dragged) or Straight from the tool's row. Let go on the middle of a wire instead and it tees off it, with a junction dot. Move, turn or resize a symbol and its wires follow it as you drag, and anything teed onto them follows those, all as one Undo. Delete a symbol and its wires stay put with a hollow loose end where it was, rather than vanishing; Undo the delete and they're attached again without anyone touching them. A wire is the same weight as the symbols it joins instead of a fat pen line. Select one and drag either end to move it to another terminal, or off into space to let go. Copy and paste a coil with its wires and the copies stay wired to each other, not to the originals. It all prints in the PDF export, dots and all. An older version of the app draws a wire as a plain line.
- **Ladder rails.** **Add rails** in the Wire tool's row puts a pair of rails in the biggest clear part of the page you're looking at, because the control circuit is forever sharing a sheet with the power circuit and the last thing you want is rails dropped on your motor. They come selected, so it's obvious they move (drag a rail) and resize (drag a corner). They're labelled 100 and 200 to start, and the Left rail and Right rail fields change that to whatever your prints use. **Transformer** puts the control transformer's secondary across the top, coil in the middle and core over it, the leads running down into the rails; leave it off when you're only drawing the control side. Wires tee onto either rail with a junction dot and follow the pair when it moves. A tap between the rails reaches the rungs, not the rails. The weight matches the symbols already on the page. An older version of the app draws the pair as a plain rectangle.
- **Wire numbers, done for you.** On a page with rails, every wire carries a number, and every wire in a connected net carries the same one: anything on the left rail takes its label, anything on the right rail takes that one, and each net of its own gets the next free number above the left rail's. They follow your labels, not ours: call the left rail 1 and new wires count 2, 3, 4; call it L1 or X1 and they count from 1. Numbers stick once given, so adding a rung next week doesn't quietly renumber a panel that's already been wired and labelled (the one thing worse than no wire numbers is wrong ones). Join two nets and they keep the lower number; split one and the piece that broke off gets a new one. When you do want them tidy, **Renumber** on the selected rails numbers the whole page afresh, top to bottom. They print in the PDF export.

### Fixed

- **Photos other people added to a note didn't show up until you restarted the app.** The app times how long photos take to load, and one that took longer than 1.8 seconds got the whole connection filed under "poor". Going easy on a poor connection is sensible for photos. It also applied to *asking the server which photos a note has*, a few hundred bytes, so from that one slow thumbnail onwards the app quietly stopped asking, for the rest of the session. This has been in there since 1.8.9, in August. The list is always asked for now. While we were in there: two photos added close together both arrive (the second used to get an answer written before it existed), a check that fails on a bad signal is tried again, the card in the grid updates too, and coming back to the app catches the open note up on anything it missed. (A phone that's been in your pocket can be holding a connection that swears it's open and will never deliver another message. The app checks for that now, and opens a new one.)
- **Closing the app and opening it again dropped you back into the last note.** Bringing a note back was meant for when a phone quietly kills the app to save memory, not for when you close it on purpose. It asks the browser which one happened now: open the app and you get your notes; refresh, or come back to a page the browser had dropped, and your note is still there.
- **With a PDF open, coming back gave you a blurred note with nothing on top of it.** The attachments sheet was marked open, which blurs the note behind it, but nobody had told it to actually slide up, and it was on the wrong tab anyway. It comes up on Documents and opens the file.
- **Wires could land on top of each other.** Move a symbol and its wire could end up lying along somebody else's, which on a schematic is not a cosmetic problem, it's a different circuit. A wire that would lie on a wire of another net (or on a rail it isn't part of), or run back through the symbol it's attached to, now steps round. It goes back to its plain route as soon as that's clear, and only the wires you touched move. Wires of the same net can still share a line, and ones that just cross are left alone.
- **Labels and wire numbers hid behind wires.** They're drawn over everything now, and each takes the first spot near its symbol or wire that nothing runs through. If a page is so busy that there isn't one, it gets a patch of paper behind it. Same in the card thumbnail and the exported PDF.
- **Wire numbers on the power side.** On a motor starter, the line side got numbered along with the control side. Only wires you can trace to the rails are numbered now, and a transformer stops the trace, because its two windings are two circuits. The control transformer symbol is marked H1, H2, X1 and X2, so it's obvious which side is which.
- **Space only turned symbols, boxes and text.** Lines, arrows, pen strokes, polygons, clouds and measurements just sat there. Space (and the Rotate button) gives anything you've drawn a quarter turn now, and several things selected turn together as one piece.
- **A junction slid along its wire** when the wire it was on got longer. It stays where you put it.
- **A pinch that ended with a finger on the tool bar froze the page.** Pinch zoom still worked, but one finger couldn't pan and nothing could be picked until you tapped a tool. The drawing code counts fingers so a second one reads as a pinch, and it only listened for fingers lifting over the page. Lift one over the tool bar and as far as it knew that finger never came up, so every touch after that was "the second finger of a pinch" and got ignored. It listens everywhere now.
- **A small shape inside a big one couldn't be picked while the big one was.** A finger inside the picked shape's box always grabbed the big shape, so the small one inside it was out of reach until you tapped somewhere outside to let go. Zoom in on a big picked shape and its box is the whole screen, so nothing else on it could be picked. Now whatever smaller thing is under your finger gets picked, and a drag in the big one's empty middle still moves it. On desktop, clicking inside nested open shapes picks the innermost one, whichever was drawn first. PDF markup gets this too.
- **On a phone, dragging a selected shape resized it instead of moving it.** Each of a selected shape's eight handles caught a finger from 20 px away, which on a small box is most of the box, so a drag meant to move it grabbed a corner instead. A finger that lands inside the shape now moves it (even an unfilled box, from anywhere in its middle), and resizing starts from a handle's reach outside the shape or right on top of it. PDF markup on a phone gets this too.
- **A drawing opened on the blank middle of its page.** It opens on what's drawn now: a phone zooms to it, never closer than a third of the page, and a desktop scrolls to it at full width. An empty drawing still opens on the middle of the page.
- **The page pill sat bottom right in drawings on a phone** and bottom centre on a PDF. It's bottom centre in both now.
- **A new drawing had no visible way to save it.** There was a Cancel button and... a back arrow, which quietly saved, and which nobody in the history of arrows has ever read as "Save". It's Cancel and Done now, like everything else (see below).
- **Phones lose the palette button in the drawing header.** It set the note's card colour, which isn't what anyone looking at a drawing reaches for, and the header needs the room for Cancel and Save. Desktop keeps it, and the card still sets its colour from the grid.
- **The line-width dots vanished on dark themes.** They were painted in the ink's colour, and a drawing's pen starts near-black, so on a dark tool bar you were choosing between three invisible dots. They're drawn in the tool bar's own text colour now (the colour swatches right beside them already say what colour you're using), and so are the text-size A's. PDF markup gets this too.
- **A turned symbol came out squashed in exported PDFs.** A non-square symbol turned 90° swapped its width and height in the PDF, a leftover from when turning a symbol used to swap its box too. The viewer stopped doing that ages ago; the export never got the memo.
- **Phone Back closed the whole drawing when a sheet was up.** With Layers, the page list or bookmarks open, Back skipped straight past the sheet and closed the drawing underneath, which is the opposite of what anyone pressing Back wants. Back closes the sheet now, and the next Back closes the drawing. Tapping Done with a sheet still up closes both, and the drawing stays closed instead of popping back open.

### Heads up

- **Old Excalidraw drawings open empty.** Nobody had drawings worth keeping, so there's no conversion: the old scene is cleared the first time a drawing is opened, and the old Excalidraw thumbnails are cleared from each device.
- **Symbols turned to an angle that isn't a quarter turn don't show on older versions of the app** until they update. Everything else new (fill, order, turned boxes and text) just draws plain (unfilled, upright) on an older app rather than disappearing. So do the new shapes: an older app draws a triangle or diamond as its rectangle, rounded corners square, and a polygon as a slightly wobbly open pen stroke.

For Docker and Unraid: a migration (`20261212120000_drop_drawing_library`) drops the saved Excalidraw library data. It runs by itself on startup like every other migration; there's nothing to set.

## 1.38.0 - 2026-12-12

### Changed

- **Count circuits works properly on a phone.** It was built at a desk, with a mouse and a Shift key, and it showed. Phones have no Shift key, so the card now has an **Add more areas** toggle that adds the next box or shape to what's already picked. Fingers aren't mouse pointers either, so tapping a label in or out, and the tap that closes a shape, both reach further. The card folds down to its title so you can actually see the sheet you're counting, and it's shorter on a phone to begin with. And a second finger landing mid-drag (you were pinching to zoom, not drawing) drops the half-drawn box instead of leaving a stray area behind.

Nothing for Docker or Unraid to do: no new settings, no migration.

## 1.37.0 - 2026-12-11

### Changed

- **PDFs on slow computers stop making you wait on every zoom.** A 45 MB, 59-page construction print on an old jobsite laptop drew each zoom as a full 8 MP page, most of it off screen, and the laptop took its sweet time about it. The viewer now times how fast this device actually draws this document (drawing only, not waiting in line) and sizes each whole page to come in within about a second, never below 2 MP. The part you're looking at still gets drawn sharp on top of it, same as before. A fast desktop measures well above the old cap and doesn't change at all. If a machine is still slow, the drawing times land in the Preferences debug log, so the next fix can come from numbers instead of guesses.
- **Ctrl+mouse wheel zooms in steps you can actually use.** One notch went from 100% to 272%, the next to 739%. Each wheel event was multiplying by e, which is a fine number for compound interest and a terrible one for zoom. A notch is now a 15% step (100, 115, 132, 152…), and trackpad pinches feel the same as they did.
- **The custom colour in the PDF tools uses the app's own colour picker** (the highlighter's), not the browser's native dialog, which looked different on every system, ignored the app's language and was clumsy on a phone.

### Fixed

- **The phone sidebar slid open over the FAB menu.** With the + menu's actions showing, a swipe from the left edge still opened the sidebar underneath everything. An open FAB menu now blocks it.
- **The Layers and Bookmarks sheets flashed on Android.** They slid up, vanished for a frame, and came back. The slide runs on its own graphics layer, and Chrome dropped that layer the instant the slide ended; on some phones the hand-back painted a blank frame. The sheets now keep their layer. (That's the best explanation for a one-frame flash, and it fits; the phone gets the final word.)

Nothing for Docker or Unraid to do: no new settings, no migration.

## 1.36.1 - 2026-12-10

### Changed

- **Pasted markup lands in the middle of the screen.** It used to land where it was copied from, nudged a little. Fine when you paste right away, useless when you zoom in on a shape, copy it, pan across the sheet and paste: the copy appeared back where you'd been, off screen, and you had to go find it. Now it lands in front of you, centred on the screen, arrangement intact, still kept on the sheet near an edge.

Nothing for Docker or Unraid to do: no new settings, no migration.

## 1.36.0 - 2026-12-10

### Added

- **Sheets overlaid on the page count too.** Lighting and power live on different pages, so the honest way to count a room is with the lighting plan laid over the power plan, and now the count does exactly that. Labels on any overlay that's showing get read off their own page, put through the overlay's placement so they land right where you see them, and counted, outlined and tappable like the sheet's own. Different panel, different table. The card tells you it's happening ("Count the overlaid sheets too", whenever overlays are showing); untick it to count the sheet alone, and this device remembers. Hidden overlays never count.

Nothing for Docker or Unraid to do: no new settings, no migration.

## 1.35.0 - 2026-12-10

Count circuits met a real lab fit-out and came back with notes. Fair notes.

### Added

- **Pick exactly what you mean, on a print where everything touches everything.** Drag for a box like before, or tap point by point for a shape of any outline (tap the first point again, double-click or press Enter to close it). Hold Shift with either to add to what you've already got. While you're counting, every circuit label on the sheet gets a faint outline, and tapping one puts it in or takes it out by hand: picked ones are solid, ones you took out are dashed red so you can tap them back in. On a phone the card shows Done and Cancel while you draw.
- **A table per power source, right on the sheet.** The Copy button is gone. The count now drops a table beside the area for each panel it found (2M in one, PP-111 in the other), with the panel name on top and its neutral groups underneath, numbers in their phase colours. The tables follow the card while it's open, stay wherever you drag them, print in the exported PDF, and "Remove the tables" takes them back off if you picked the wrong room. Under the hood they're text markups drawn as tables, so older versions of the app just show the text.

### Fixed

- **A two-pole circuit couldn't have a neutral.** PP-111:32,34 came out with no neutral and its chip ignored taps. The label honestly can't say which it is: a straight 208/240 V load needs no neutral, but a 120/208 V load or a split receptacle on the same two breakers does. Multi-pole circuits now start without one, and a tap adds it.

Nothing for Docker or Unraid to do: no new settings, no migration.

## 1.34.0 - 2026-12-10

The electrician's release, round three: written while an actual lab fit-out was open on the other monitor, which is the best kind of spec.

### Added

- **Count circuits.** A new tool in the Measure group (U on a keyboard). Drag a box over a room on an electrical plan and it lists every circuit label inside it (PP-101:2, PP-101:4…), sorted, counted, and outlined on the sheet so you can see it didn't skip one. It also groups the circuits that can share a neutral, because that's what you're actually working out when you plan conduit to a room: neighbouring breakers on one side of a panel sit on different phases, so three share a neutral on a three-phase panel and two on single phase. Tap any circuit that needs a neutral of its own and the groups rework themselves. Copy puts the list on the clipboard, ready for a text, a callout or a schedule. It reads the PDF's own text (or the OCR of a scan). A print whose text was exported as lines, which AutoCAD's SHX fonts love doing, has nothing to read, and the card says so instead of pretending the room is empty.
- **Phase colours.** The circuit numbers come in the colour of their phase: Canada (red, black, blue), USA 120/208 V (black, red, blue), USA 277/480 V (brown, orange, yellow) or IEC (brown, black, grey). Breaker 1 and 2 are A, 3 and 4 are B, 5 and 6 are C, round and round. Paste a list into a text or a callout and the numbers keep their colours. The text remembers the scheme it was written with, so everyone on the document sees the same thing, and so does the exported PDF. Copy also carries the colours into Word or an email.
- **Ctrl+click jumps to a markup's layer** (Cmd+click on a Mac), whatever tool you're holding. Layers can be any colour now, so eight red lines can sit on three different red layers, and finding out which one you wanted used to be a guessing game. Photoshop has done this since forever; we're just catching up.
- **The welcome note explains the PDF markup properly**: layers, symbols, boxes and strut, overlays, blank pages and graph paper, the Count tool, and every keyboard shortcut. It had been describing about a third of what the viewer can do. New accounts get the new version; your existing welcome note stays as it was.

### Infrastructure

- `tests/markup-circuit-count.test.js` pins the label reading and both of his neutral examples (2, 4, 6 / 16, 18, 20 / 39, 41, and the version with dedicated neutrals), plus the phase colours. `e2e/pdf-circuit-count.spec.ts` drags a real box over a real PDF; `letterPdf()` in `e2e/support/pdf.ts` can now place text labels on the page.

Nothing for Docker or Unraid to do: no new settings, no migration.

## 1.33.1 - 2026-12-08

### Changed

- **Banner cards get the soft fade too.** Half an hour after 1.33.0 gave plain cards their soft header, the cards *with* banners were the ones looking flat next to them. Can't win. Now every banner card has the same fade at the top of the card: on the title row when the title sits above the banner, over the top of the banner when it sits below, with the title row left flat. It's drawn from the title row's own text colour, so it suits every banner, theme and note colour without a lookup table. Nothing changes size, so nothing moves on the grid.

Nothing for Docker or Unraid to do: no new settings, no migration.

## 1.33.0 - 2026-12-08

The banners got redrawn last release and looked so good that every card without one suddenly looked like it had turned up to the party in sweatpants. This one's about the sweatpants.

### Added

- **Every note gets a banner, even if you never picked one.** A note nobody gave a banner shows one anyway, guessed from its title: "Vegas trip" gets travel, "Costco run" gets grocery, "Planting schedule" gets garden. If the title gives nothing away, the first line of a text note gets a go, and failing that the note's type decides: plain notes get a new **notes** banner (a notepad and a couple of sticky notes, indigo), drawings a new **drawing** one (a sketched diagram in blueprint cyan), checklists the checklist one.

  Nothing is saved. The banner is worked out each time the card is drawn, so there's no write per note and nothing to sync, and it works offline like everything else. Picking a banner yourself, or picking **No banner**, is a real choice and always wins. Don't want any of it? Appearance has **Banners for every note** (on by default, this device only), and turning it off changes every note at once, old ones included.
- **The guesser got a lot less literal.** It knows its word forms (baked, planting, shopping), shrugs off accents and punctuation (Café, Mom's, Wi-Fi), handles words run together (roadtrip), abbreviations (bday, xmas, appt), emoji and the usual holiday spots. Vague words like "schedule" or "appointment" only win when nothing better matches, so "Dentist appointment" stays health instead of becoming a calendar.

### Changed

- **A card with no banner gets a soft header.** The flat grey bar now fades down into the card instead of stopping in a hard slab. With a note colour it runs from that colour's header shade into its card shade. This one was picked from two rounds of mockups and ten candidates, which is more design review than most of this app ever got. Nothing changes size, so nothing moves on the grid.
- The banner pickers no longer claim **No banner** is selected while a default banner is sitting right there on the card.

### Fixed

- **Caught before it shipped:** every note is created with an empty banner value already stored, and that first read as "this person chose no banner." Cards showed their default, then dropped it as each note loaded, and jumped 143px each on a fresh install. `e2e/fresh-install-grid.spec.ts` earned its keep. Only a real banner counts as a choice now.

### Infrastructure

- `tests/note-banner-category-guess.test.js`: 57 cases for the guesser, odd words and edge cases included.
- Two new banners in `scripts/cardbanners/categories/` (`notes`, `drawing`), built like the rest.

Nothing for Docker or Unraid to do: no new settings, no migration.

## 1.32.0 - 2026-12-08

The electrician's release, the morning after: what it felt like to actually use it on a real set of drawings, and what got fixed once it had been.

### Added

- **Lining up an overlay walks you through it now.** On a phone, the Layers panel sat over the sheet on a dimmed backdrop, so the first tap on the page closed the panel, took the step-by-step instructions with it, and didn't even count as a pick. You were halfway through something with no idea what. Now the panel gets out of the way on its own, and a card at the bottom of the screen walks you through it: A and B on the overlay, then where each one goes on the sheet. Undo and Cancel are within thumb reach, and every pick gets a labelled mark on the sheet, with a dashed line showing where it'll move to. Put B right on top of A and it's refused on the spot, instead of after the fourth tap when it quietly started over. Pinching to zoom in never drops a point by accident. On desktop the sheet shows a crosshair instead of the grab hand that looked like it wanted dragging; a click picks, a drag still pans.
- **Overlays are set up in private, then added to the layers.** Picking a page to overlay starts it straight away (the second "Overlay" button is gone), as a draft only you can see while you line it up and nudge it. So nobody else watches a half-aligned mechanical sheet slide around their screen, Cancel leaves no trace, and **Add to layers** puts it in as one step of undo instead of forty. Overlays then sit in the Layers list under Base, which is where they're drawn, with an eye, a fade slider and a menu for tint, **Line up and adjust** and remove. Adjusting one works on a copy until you **Save**.

  The setup gets the whole Layers tab to itself, because it used to be a few rows squashed under the overlay's name with arrows that didn't line up with their own labels. Now it has a full-width Line up button, a proper arrow pad, Turn and Stretch rows, and a **Fine / Coarse** switch. The ten-times step used to be Shift-click only, and a phone has no Shift key. Moving an overlay an inch on a phone took 72 taps. We're not proud of that one.
- **Custom colours.** "Some people are picky: they need bright yellow for lighting." Every colour row in the markup tool bar (pen, text, comments, symbols, highlighter) and the layer colour swatches now ends in a custom slot. It's a rainbow until you pick something, then it holds the last custom colour that row used on this device. Tap it to use it, tap it again to change it. A layer in a custom colour switches the pen to it like any other, so a yellow Lighting layer draws yellow. Fair warning: pale yellow on white paper is faint. That's physics, not us.
- **Symbols ride under the mouse, and Space turns them.** With the symbol tool out, the shape you've picked follows the pointer as a faint preview, and a click puts it down exactly as shown. A quick tap of Space turns it 90°. Holding Space and dragging is still the hand tool, because a press with a drag in it was a pan and only one without is a turn. With the select tool, the same tap turns the symbol you're dragging (pick it up, turn it, put it down) or the selected one. On a phone, which has no mouse to carry a preview, the tool bar has a **Turn** button and its symbols turn with it: set which way round, then every tap places it that way.

### Infrastructure

- Two new PDF journeys: `e2e/pdf-custom-colors.spec.ts` and `e2e/pdf-symbol-placing.spec.ts`. The symbol one includes the Space-hold pan, Space with the Turn button still focused (one turn, not two), and turning mid-drag. `e2e/pdf-sheet-overlays.spec.ts` now covers the walk-through, the marks, the too-close refusal, drag-to-pan while picking, Esc, Fine/Coarse, Cancel and Save.
- The new overlay and symbol logic went into new files under `markup/` (`useOverlayAlign`, `useOverlaySetup`, `useSymbolPlacement` and friends) instead of `PdfViewer.tsx`, which only grew by the 79 lines it takes to wire them in.

Nothing for Docker or Unraid to do: no new settings, no migration.

## 1.31.0 - 2026-12-08

The electrician's release. Engineered drawings route the plumbing and the ductwork and then leave the electrical blank, which is your problem now. The way to plan around it used to be pasting the other trades' sheets into Visio at half opacity and drawing boxes by hand. This is that, inside the PDF viewer, without Visio.

### Added

- **Lay another sheet over the one you're on.** Markup panel, Layers tab, Sheet overlays: pick any other page of the same PDF and it goes on top like tracing paper, tinted blue to start so its linework reads apart from the sheet's. White paper does nothing and lines darken whatever they cross, so the mechanical plan sits on the electrical plan instead of whiting it out. Up to three per page.

  Lining it up: tap two things on the overlay (a column-line crossing, a corner), then the two places they belong on the sheet, and it snaps into place with the right scale, turn and shift. Then nudge it, turn it or stretch it across or down by hand, Shift for ten times the step, because no two consultants export at quite the same origin. The placement and the tint are shared with everyone on the document and on the undo stack. Fading and hiding are just yours, on this device, the same split as layers.

  The marked-up PDF export includes them as a sharp vector copy of the other page, at the fade you had it on. It does *not* include the tint: you can't recolour a vector copy of someone else's drawing without redrawing it, so overlays print in their own colours.
- **Junction boxes and strut, at their real size.** A new "Boxes & strut" section in the symbol library: 4x4x1-1/2, 4x4x2-1/8, 6x6x4, 6x6x6, 8x8x4, 8x8x6, 10x10x4, 12x12x4 and 16x16x4 boxes, each from the front and from the top, as plain outlines. No detail, just the shape. On a sheet with a scale set they go down at exactly their real size: a 6x6 at 1" = 1'-0" is six inches on the drawing, measured. On a sheet without one, a 4" box comes out at normal symbol size and the rest in proportion.

  Strut (1" and 1-5/8" deep) isn't stamped, it's **dragged out to length**, and snaps level or plumb when you're within 4° of it. A tap puts down two feet. The markup panel shows each run's length on a scaled sheet, which is most of the reason to draw it in the first place. Front is the 1-5/8" open face for both depths, top is the depth.
- **Blank pages and graph paper.** The page panel has a + under every page: add a blank page or a sheet of graph paper after it, the same size as the page it follows. They live in the markup, not the file, so nothing gets re-uploaded and they sync and work offline like everything else you draw. Graph paper is quarter-inch squares with every fourth line heavier, and it prints. An added page can be removed again (press twice); whatever was drawn on it goes too, and Undo brings both back. Page numbers renumber in reading order after an insert, like Acrobat does, while bookmarks stay on the page they were made on.

  Under the hood, an added page can't just be "one more than the last page": two people adding one offline would both make page 13 and their sketches would land on the same sheet. Each one gets a random number far above any real page instead, with its place in the reading order kept separately.
- **Page thumbnails and the overlay picker show the PDF's own sheet titles.** Plan sets exported from Revit or Bluebeam carry a bookmark per sheet, "E-101 Lighting Plan" and so on. The bookmarks panel already listed them; now the thumbnails and the overlay picker use them too instead of a bare "Page 2". A name you give a page still wins, and renaming starts from the title on show, so fixing one word doesn't mean retyping the lot.
- **Card banners, redrawn.** Every category's art is new, generated from code in `scripts/cardbanners/` instead of hand-made one at a time: each scene is drawn in greys and tinted into its category colour by one filter, so the light and dark versions can't drift apart. Nine new categories too (art, contacts, fitness, garden, gifts, goals, music, pets and security), which fills the picker's grid evenly. "Workout" now guesses fitness instead of health, "playlist" guesses music instead of media, and "vet appointment" is pets, not your own health. The old set is archived, not deleted.

### Fixed

- **A fresh install opened onto a grid that flew apart.** Sign in on a new browser and the splash sat there for 11 to 18 seconds, lifted onto grey skeletons, and then the cards spent the next 40 seconds changing columns 500 to 900 times and jumping about 140 times while the real data arrived one note at a time. Shared notes vanished one by one as their data came in, because 25 of the 27 on the account were in the trash and nothing knew that yet. Now the server's note summary carries enough (attachment and collaborator counts, pins, the notes shared with you) to draw every card at roughly the right size before its data arrives, and the splash waits for the cards on screen to be ready, not for every note's connection. Measured on a real account: it lifts at 3 to 9 seconds, nothing on the first screen changes column, and the biggest settle is 45px.
- **On a fresh install, every PDF card's paperclip row disappeared and came back.** About 15 seconds in, each card checked this device's own attachment cache, found it empty (it's a new device, of course it's empty), decided that meant zero attachments and dropped the row. A second later the server said otherwise and it came back, shoving every card beneath it down 42px. A list this device has never been given now counts as *unknown*, not *empty*, and the count already on the card stands until real data replaces it.
- **The nine new banner categories showed raw keys** if the language file failed to load, because the built-in fallback names hadn't been told about them.

### Infrastructure

- `e2e/fresh-install-grid.spec.ts` signs in on a fresh browser and watches every card for a column change or a jump (10/10 on the test account). The PDF viewer gets three more journeys (boxes and strut, blank pages, sheet overlays) plus one for page titles, and the PDF helpers they share live in `e2e/support/pdf.ts`, which can now build a PDF with its own bookmarks.

Nothing for Docker or Unraid to do: no new settings, no migration.

## 1.30.2 - 2026-12-07

### Fixed

- **The PDF jumped every time the viewer's furniture moved.** Picking up the markup pencil shoved the whole document down by the toolbar's height, and again every time a tool with an options row came or went. Opening Comments, Layers or the page panel slid it sideways, because it re-centred itself on whatever space the panel left (and, on a narrower window, shrank to fit). You'd line up a markup and the drawing would move out from under the pen. Now whatever appears above the pages is paid back in scroll position before the screen redraws, and the pages centre on the whole viewer whether a panel is open or not. What you were looking at stays exactly where it was. If a panel now covers the edge of a page, that bit is a sideways scroll away instead of the page shrinking to make room.

### Infrastructure

- `e2e/pdf-viewer-stability.spec.ts` measures where the page sits on screen around every toggle. On the old code: 102px down for the toolbar, 89px left for Comments, 111px right for Pages. On the new code: ten clean runs. It's also the first browser test here that actually renders a PDF, which took serving pdf.js's worker from the local dev server instead of letting it go looking for the public one.

Nothing for Docker or Unraid to do: no new settings, no migration.

## 1.30.1 - 2026-12-06

Fixes for renaming, a day after renaming shipped, found within about ten minutes of real use. Ten minutes is about right.

### Fixed

- **A rename showed for a moment and then reverted, until the app was restarted.** Renaming shows the new name straight away and asks for the list again. If that request was still on its way back when the server confirmed the rename, the confirmation reused it, and it had been answered *before* the rename: it landed afterwards and put the old name back, and nothing asked again until a restart. On a dev machine the overlap almost never happens; over a real connection it was the usual case, which is why every test passed and the first real try didn't. The server's own answer to the rename is now written over whatever an earlier request brings back, so it always has the last word. Other people's devices fetch the list again when the server announces a rename, so their open notes and the sidebar's Documents view change too.
- **Clicking in the rename box closed the attachments panel behind it** (desktop). That panel closes on any click outside itself, except on things it knows are its own, like the download menu. The rename box is now one of them.
- **Drag-selecting the name and letting go past the edge of the box closed it.** A browser hands a click to whatever contains both where you pressed and where you let go, so a drag from the field out to the dimmed background arrived as a click on the background. It only closes now when the press started on the background too.
- **A document open in the viewer kept its old name after someone renamed it.** The viewer was handed a copy of the document when it opened and never looked again. It now follows the current name for its title and for downloads, whether it was opened from a note, the sidebar or search, and *only* the name: the file, the version and its markup stay exactly as they were, so a rename can't reload a PDF under somebody halfway through marking it up. (There was never a conflict to worry about: a rename touches only the document's name, and markup belongs to the version.)
- **Creating a label from the sidebar's Manage Labels threw halfway through.** The label was made, the name field wasn't cleared, and pressing Create again called the new label a duplicate of itself. TypeScript had been pointing at the line for months, as one of the errors we'd agreed to live with; we have one fewer of those now.

### Infrastructure

- The sidebar's Collections, Labels, Reminders and Collaborators menus are out of `App.tsx` and into `src/components/Sidebar/SidebarGroupMenu.tsx`: 131 lines, moved byte-for-byte apart from indentation (checked against the original, not eyeballed), 22 values crossing over, each under its own name. A new journey presses every item and checks the menu's highlight against the chip over the grid: 40 runs clean before the move and 40 after. It also found the label bug above, by creating the test account's first two labels. `App.tsx` is at 13,021 lines.

Nothing for Docker or Unraid to do: no new settings, no migration.

## 1.30.0 - 2026-12-06

The last of the birthday batch.

### Added

- **Rename attached images and documents, and find them by the new name.** A pencil beside the bin on every image, and a Rename button on every document. Until now a photo you didn't name in the upload dialog was "Image 3" forever, and a scan was "Scan 2026-12-06.pdf" forever, which is a name nobody has ever searched for. Renaming only touches the part before the extension, so a PDF stays a PDF however you type it, and downloads come out with the new name. A document's name is its own now, separate from its versions: upload a new version and the name you gave it stays, while each version in the history keeps the file name it was really uploaded with (so attaching the same file twice is still caught as a duplicate). Clear a document's name to go back to the file's own. Image names stay unique within a note, same as in the upload dialog. Search, online and offline, finds a document by its new name and by its original one.

  Works offline like everything else: the new name shows straight away and goes to the server when there is one. Only the latest name per attachment is kept, so renaming something three times on a plane is one request on landing.

Nothing for Docker or Unraid to do beyond the usual: one new column (`note_document.display_name`), added by the migration that runs on start-up.

## 1.29.0 - 2026-12-05

The birthday batch: eight things on a list, written on a birthday by somebody who wanted to watch them land. Six of them are here; the last two follow.

### Added

- **A real colour picker, for highlights and for Bubble view's workspace colours.** A "+" after the highlight swatches opens a proper picker: a saturation and brightness square, a hue strip, a hex field on desktop, and a preview of text on the colour in the ink it'll actually get. Colours you mix are kept as one-press swatches on this device. Bubble view's workspace popover has the same picker under its swatches, and a custom bubble colour is exactly the colour you picked, on every theme. Dragging around the square changes nothing until you press Apply, so it's one edit to the note, not four hundred.
- **More markdown, typed and pasted.** `- [ ] ` and `- [x] ` (and `* [ ] `) now make tasks, where before they made a task list nested inside a bullet, which is a sentence nobody wants to read and a list nobody wants to look at. `[text](https://...)` makes a link as you type the closing bracket (web and email addresses only, never `javascript:`). Pasted markdown now recognises single `*italic*` and `_italic_`, task lines without a dash in front, and `1)` numbering. Everything else (headings, lists, quotes, code, bold, strikethrough, `==highlight==`, dividers) already worked, which we know because there's now a test that types every one of them into the real editor.

### Changed

- **Adding to Documents is one button with three plainly different choices:** Attach a document (PDF, Word, Excel and more, as they are), Take a photo, or Choose a photo (both become a PDF you can mark up). There used to be two near-identical photo buttons leading to two near-identical screens with different step counts, and you had to guess which one was the scanner. Now both photo choices go straight to the camera or gallery and then through the same steps. The page edges are found for you: if there's a page in the photo it gets straightened, if there isn't you keep the whole photo, and "Use the whole photo" / "Straighten the page" switches between the two either way.

### Fixed

- **Highlighted text could be unreadable, depending on your theme and the note's colour.** The highlight colours were see-through tints that borrowed the note's text colour, so what you read was that text over the tint over whatever the note colour happened to be. Measured across all 235 themes and 30 note colours: under the 4.5:1 contrast that counts as readable in 39% of combinations, under 3:1 in 2,753 of them, and as low as 2.28 (yellow, on a red note, in Everforest dark). Every highlight now carries its own text colour, measured against the highlight itself, so the note underneath can't matter any more. The preset colours look exactly as they did on a plain note; they're just solid now. A test checks every preset on every theme, and custom colours across the whole colour space.
- **Accepting a checklist autocomplete put the cursor at the start of the item.** Type "Eg", accept "Eggs", press Enter, and you got an empty item *above* Eggs. With the cursor at the end of "Eg" it was worse: two items, "Eg" and "gs". The cursor now lands at the end of the accepted text.
- **The drawing editor's name field was slightly see-through on desktop,** so the app logo showed through it. It's solid now.
- **The Drawings header in the attachments sheet was spaced differently from Images, Links and Documents.** It isn't any more.
- **Bubble view thinned out into a trail of lonely bubbles at the bottom.** Bubbles have a floor they can't be placed above (so the important notes sit higher), and for the least important ones that floor was measured against the bottom of the cloud *as it grew*, which put it past the bottom every time, so each one went in entirely below everything else. The floors are now measured against how deep the finished cloud will be. Measured on the same clouds before and after: the bottom bubbles went from 45-155px apart to 9-14px, and the cloud from 30% bubble to 53%, with the important ones still mostly on top.

### Infrastructure

- The sidebar's Sort menu is out of `App.tsx` and into `src/components/Sidebar/SidebarSortingMenu.tsx`: the three sort orders and their direction flip, Clear sort, and the quick-filter and group-by groups under them. Markup only; every bit of sort and filter state stays in App, which needs it to sort the grid and draw the chips over it. Twenty-one values cross into the component, most of them setters and "which one's active" flags of overlapping types, so each keeps App's exact name on both sides. Three new journeys press every button and check the menu's highlight against the chip that appears over the grid, since a menu wired to the wrong piece of state still highlights *something*. They ran ten times clean against the old code and ten times against the moved one. The first ten-times run against the old code actually lost two of thirty, both at sign-in, both straight after the dev server's file watcher restarted itself, which is the known Windows quirk rather than anything in the menu, so the run was redone instead of the test being trusted. Two long-standing type errors moved with the code, untouched, because a move that also fixes things is a diff nobody can check; they get their own commit. `App.tsx` is at 13,119 lines.

Nothing for Docker or Unraid to do: no new settings, no migration. The one server change lets the preferences endpoint store a custom `#rrggbb` bubble colour alongside the named ones.

## 1.28.0 - 2026-12-05

The release where opening a note stops being a jump cut.

### Added

- **Notes grow out of their card, and shrink back into it.** Tap a card and a sheet in the note's own colour grows from exactly where the card sits to where the editor goes, and the editor fades in on top. Close it, by the X, by Save, by tapping outside, by Android's Back button, by switching workspace, and it shrinks back into the card it came from. If the card has scrolled out of view behind the editor in the meantime, it shrinks away where it is instead of flying off to somewhere you can't see. Notes opened from somewhere with no card to grow from (search, the inbox, Bubble view, a brand-new note) grow out of the middle instead. Following a link from one note to another doesn't animate at all, because nothing is opening or closing. "Reduce motion" in your device's settings turns it all off.

  The editor itself never moves. A plain sheet of colour does the moving and the real editor appears on top of it once it lands, so nothing about how a note loads, saves or syncs changed to make this happen.

### Fixed

- **A white "Loading editor..." flash on the way into a new note.** It had always been there for a frame or so on every open, it's just that a new note takes a few frames longer and the first cut of the animation above made it impossible to miss: white, then the grid, then the grow. Caught by slowing a screen recording down frame by frame, which is a better debugger than most debuggers. The animation now starts the moment you tap, so it covers that gap instead of revealing it, and the loading words only appear if loading is actually slow.

Nothing for Docker or Unraid to do: no new settings, no migration, no server change.

## 1.27.0 - 2026-12-05

The release where you can finally switch workspaces with one thumb, and the 15,000-line file starts getting smaller. It's two very different weeks in one box: a run of scaffolding first (a staging channel, a browser test suite, the first pieces carved off `App.tsx`), which immediately paid for itself by turning up two bugs we'd been shipping for months; then the one-handed workspace work, which went through four rounds of "nice, one last change" on an actual phone before it was allowed out.

### Fixed

- **Switching to a workspace you'd never opened on this device sat on the loading screen.** Even though its notes were already on the device: a few seconds after start-up the app quietly pulls every workspace down for offline use, and has for ages. What decides whether a switch shows the splash isn't whether the notes are there, though, it's whether this device has ever *drawn* that workspace and kept a picture of it, and only actually opening a workspace ever made that picture. So the data was sitting right there and the splash came up anyway, every time, for every workspace you hadn't visited yet. That would have been the first thing anybody saw after tapping a workspace in the new + row. The background pull now leaves the picture behind too, and switching is instant. Switching early used to cancel the background pull for the rest of the session as well, which with one-tap switching would be most sessions; it now picks up where it left off.

- **A button on every note card was reading out "note.addReminder" to screen readers.** Not a label, not placeholder text: the literal dotted key, spoken aloud. The translation lookup falls back English -> the key name itself when a key is missing, which means asking for one that does not exist never throws, never logs, and never looks wrong to anyone who can see the screen. The key is `noteMenu.addReminder`; six places asked for `note.addReminder`. Since it is an icon button, the only places the broken text ever surfaced were a tooltip and the accessible name -- which is to say, out loud, to exactly the people least able to shrug it off.

  Found by accident while poking at the DOM for something else, which raised the obvious question of how many others there were. Three resolved nowhere at all (`note.addReminder`, `note.collection`, `note.labels`) and another thirty-two existed only in the hardcoded English fallback table, invisible to us and untranslatable for anyone else. There is now a test that reads all 1,876 of these lookups in the codebase and fails if any of them points at nothing.

- **Escape did nothing in Preferences.** The dialog has announced itself to assistive technology as a modal dialog this whole time, which is a promise that Escape closes it, and there was no key handler in the file at all. You could click the backdrop or hunt for the small x; anyone who reached for the universal gesture just pressed a dead key. It now closes one layer at a time -- an open section first, then the dialog -- which is what the in-section back button already did, so the two finally agree.

### Added

- **Switch workspaces from the + button.** Getting a thought into the right workspace on a phone used to go: swipe the sidebar open, expand Workspaces, pick one, then find the + and pick a note type. Five taps spread over the whole screen, which in practice meant every quick note landed in whatever workspace happened to be open and got moved later, or didn't. Now the + menu has a row of your workspaces right beside the button: the one you're in nearest your thumb, the one you were in before that next to it, and the rest further along if you swipe the row sideways. Tap one and you're there, menu still open, and the next tap picks the note type. Three taps, all in the bottom corner. The row only offers workspaces you can actually write in, so Shared With Me and anywhere you're a viewer stay out of it, and it follows the + wherever you've dragged it.

  The row doesn't reshuffle while it's open. The workspace you tap becomes current where it stands, instead of leaping to the front from under your finger, and the new order shows the next time you open the menu. "Most recent" is per device: your phone's habits are not your desktop's.

- **The phone sidebar is now upside down, on purpose.** Everything you reach for most sits at the bottom, where a thumb actually is: the workspace you're in at the very bottom, the workspace list right above it, then Collections, Labels, Reminders, Sort and Collaborators, with Images, Documents and Trash as a row of icon shortcuts at the top since nobody needs Trash one-handed. Groups open upward, so the row you just tapped stays under your thumb instead of the list running away from it. Desktop is unchanged, and so is Bubble view, whose sidebar is three rows with nothing to rearrange. (The first cut also had your three most recent workspaces as rows in there. They went: the + button's row already does that job, from the same thumb.)

- **The workspace chip above the notes is gone.** It spent a whole row of a phone screen telling you something the sidebar already says. The row it lived in now only shows up when the view isn't the plain one: a filter or sort, Trash and friends with their X, changes from other people waiting to be shown, or Bubble view's zoom slider. The rest of the time the cards start right under the header.

- **Thirty-two strings are now actually in Spanish.** Most of the camera interface -- flash, zoom, lenses, the permission error, "Capture photo" -- plus every one of the move-note warnings, which are the messages that tell you your collections and labels are about to be dropped. All of them lived only in the English fallback table, so they rendered fine for us and there was no entry in the Spanish file that anybody could have translated even if they had noticed.

- **A `:dev` container channel.** `main` publishes `:latest` as before; `dev` now publishes `:dev`, and never touches `:latest`. Work can be tested on real hardware without pushing it to people. Worth knowing if you run two instances: give the second one its own Redis or none at all, because the Yjs cache keys carry nothing that says which environment wrote them. The details are in CONTRIBUTING.md and getting this wrong can corrupt real notes.

- **Browser tests.** Forty-one end-to-end journeys covering boot, login, every field on the sign-in and sign-up screen, invite and share links (signed out, and every button on the screens you get signed in), every view mode, the Bubble view colour picker, global search and its filter chips, the sidebar destinations and its workspace list (including switching workspaces and back), the password-reset link, the sign-up photo cropper, and a note surviving a reload. Deliberately desktop-only -- we spent a day in July proving that mobile keyboard behaviour does not simulate, and a convincing-looking fake reproduction is worse than none. The useful part is not the assertions but a fixture that fails any test the moment the page throws, which is how the blank-white-screen class of bug actually presents.

### Security

- **Five advisories patched, none of which needed a breaking upgrade.** `ws` 8.19.0 -> 8.23.1 is the one that counted: it is the live socket every browser connects to, with uninitialised memory disclosure and a memory-exhaustion path from tiny fragments. `y-websocket` bundles its own ancient copy that a normal install will not touch, so that one needed an explicit override. Also `markdown-it` (quadratic-time parsing hangs), `@extractus/article-extractor`, and `@tiptap/suggestion`.

  Deliberately skipped: `nodemailer`, which is flagged HIGH for three things our mail code does not do; and Excalidraw, where the suggested "fix" is an older version than the one we run.

- **`xlsx` 0.18.5 -> 0.20.3, from SheetJS's own CDN.** `npm audit` has been reporting this one as "no fix available" for ages, which was true in the narrowest possible sense: SheetJS stopped publishing to npm years ago, so the registry's newest version is the vulnerable one forever, and the fix lives at a URL npm has never heard of. It matters more than the average advisory because the server runs it on spreadsheets people upload -- prototype pollution from a crafted file, or a ReDoS that stalls Node's one thread and with it every other user. `.xls`, `.xlsx` and `.ods` all still extract, which there is now a test for, because before today nothing anywhere checked that a spreadsheet came out as text at all. The same test fails if anyone ever runs a plain `npm install xlsx` and quietly gets the bad copy back.

- **`sharp` 0.34 -> 0.35.** This is the one with teeth, because an uploaded photo goes straight into native image decoders and the CVEs are in there -- four in libvips, two in libheif, one in librsvg. Fine while it is family; a different proposition the moment strangers can upload. It has been built into the container image but this release is the first time it actually runs on a server, so if photo uploads misbehave after updating, this is the first suspect.

### Infrastructure

- `dev` and feature branches, with `main` protected against force-pushes and deletion. Contributors should open pull requests against `dev`.
- The forgot-password dialog moved out of `App.tsx` into its own component. Sixty lines, which is nothing, and that was the point: the method got proven on something harmless first -- write the test against the existing code, watch it pass, move the code, watch the same test pass unchanged. A test written *after* a refactor just agrees with whatever the refactor did.
- The reset-password dialog followed it out, by the same method. Four new journeys first, each run ten times against the old inline code, then the move, then the same four another ten times each, untouched. `App.tsx` is down to 15,165 lines. The one that took thought was the success path, which would change the test account's real password on every run if done honestly, so that single journey fakes the server's "yes" and the other three talk to the real thing.
- The sign-up profile photo and its cropper are out too, and this one could not be a tidy self-contained component, because the sign-up button needs the cropped photo afterwards. A component that owned the photo would have meant App keeping a second copy, and the way that pair falls out of sync is grim: the component throws its photo away, App still points at the discarded one, and someone who never picked a photo gets told their photo upload failed. So the state lives in a hook App calls, exactly as long as it always did, and the component is just markup. The journeys for this one also check that every photo you pick and then replace gets released from memory, since forgetting to is invisible right up until it isn't. `App.tsx` is at 15,092 lines.
- And then the sign-in screen itself, which finishes the set: everything that renders while nobody is signed in now lives in `src/components/Auth/`. The values on that screen all stayed in `App.tsx`, because the sign-in submit is two hundred lines wound into workspace start-up and reads every one of them, and moving that would be a rewrite, not a move. So the new component takes about two dozen props, which looks bad and is simply honest: before, the form and the code that submits it shared all of that implicitly, nine hundred lines apart. New journeys type into every field and read it back first, since the realistic way to break a move like this is wiring the confirm box to the password, and that throws nothing. `App.tsx` is under 15,000 lines for the first time in a long while, at 14,959.
- We tried to carve the "Install Freeman Notes" prompt too and stopped, because it turns out it can never appear under the dev server in a browser tab -- the PWA setup returns before it starts listening for the browser's install offer -- so there was no way to write its journey against the existing code. Carving without one would have broken the only rule that makes carving safe. It stays put for now.
- The screens you land on after opening an invite or share link while signed in moved to `src/components/ExternalRoute/`. Markup only again: the code that actually accepts a link switches the whole app into another workspace, which is not a screen's job. The journeys press every button and read back what it sent, because the nasty failure here is a quiet one. Swap the two "where should this note go" buttons and both still work perfectly, the note just lands in the wrong workspace, and nobody finds out until they go looking for it.
- Running those ten times over turned up something about the test suite rather than the app: the server allows 30 sign-ins per 15 minutes, five signed-in journeys times ten runs is fifty, and so the first 25 passed and every one after that "failed" on a sign-in screen reading *Too many requests*. Which, for about a minute, looked a lot like we had broken signing in. Journeys that only sign in to get somewhere now do it once per test worker and reuse the session. `App.tsx` is at 14,896 lines.
- The colour picker you get in Bubble view by clicking a workspace's dot in the sidebar is out too, into `src/components/BubbleView/`. Unlike the last few, this one takes something with it: the "click anywhere else to close" listener and the ref it checks against now live in the popover and come and go with it, instead of sitting in `App.tsx` waiting for it to open. That listener is exactly what breaks silently in a move like this, since a listener that never gets attached throws nothing and the popover just sits there, so the journey presses inside the popover (must stay open) and then outside it (must close). `App.tsx` is at 14,844 lines, and two hooks lighter.
- Then the first big one: global search, about six hundred lines, out into a `useGlobalSearch` hook and a `GlobalSearchResults` panel in `src/components/Search/`. A hook, because half the app reads the search box (the galleries and Bubble view filter by it, the sidebar's filters end it), and the panel is plain markup over what the hook hands it. The part that needed care is the part that matters most offline: search asks this device and the server separately, shows whichever answers first, and if the server never answers says "these are this device's results" rather than throwing away the ones it has. That moved line for line, comments included. Nine journeys pin it down first, against a faked server answer covering two workspaces, both kinds of note and every kind of hit, so the filter chips, the "click anywhere else" close and all four "open this" buttons get pressed. One of them pulls the network plug to check the device's own results still turn up, labelled as such. `App.tsx` is at 14,245 lines, and 22 hooks lighter for this one alone.
- Then the easiest nine hundred lines in the file: everything that sat above `App` itself without being part of it. The back-button history snapshots, the sign-in cache, the localStorage seeds that stop shared notes flashing on reload, "is this an installed app on Android", the sidebar's little sort-and-collaborator helpers, the scrolling chip text, and the drawing editor's crash guard went out into twelve files of their own, unchanged apart from the word `export` and three comments that said "below" about code that stayed behind. A type checker is a better guard than a browser for code like this, since a misspelled name or a missing import fails every time rather than sometimes, so these got the type check, the unit tests, the build and the full browser suite, without a new journey run ten times over. The one thing a type checker can't see is *when* code runs, and exactly one piece cared: the read that puts you back on the screen you were on after Android throws the app away to open the camera. That one stayed in `App.tsx`, with a comment saying why, so it still runs at the same moment of start-up it always has. We also found a doc comment explaining sign-in timeouts that had drifted onto an unrelated constant, and put it back on the function it describes. `App.tsx` is at 13,303 lines.
- The sidebar's workspace list is out too, into `src/components/Sidebar/SidebarWorkspacesMenu.tsx`: the rows, Manage, the share button, Shared With Me's folders, Bubble view's colour legend, and the little card that tells you who owns a workspace someone shared with you. That card's state came along, since nothing else ever read it. The one behaviour that moved rather than copied is closing the card when the sidebar hides: on desktop a collapsed sidebar no longer draws the list at all, so the card goes with it, and on a phone, where the drawer only slides away, the old check lives on in the component. Thirty values cross into the component and four of them are plain yes/no flags, which is the recipe for two of them quietly swapping places, so every prop has the same name on both sides and App passes each as `name={name}`, leaving nothing to swap. Six new journeys press every button first, rewriting the server's workspace list on its way to the page where the test account is too plain to have an owner badge or a share button. Writing them turned up two things about the test setup worth knowing: the app separately asks the server about the workspace you're in and quietly overwrites a faked list with the answer, and a few seconds after start-up it visits your other workspaces on the server to preload them, so a test that closes the page mid-visit can leave the next one signed in to Shared With Me. `App.tsx` is at 13,046 lines.

## 1.26.0 - 2026-12-03

The release where the PDF viewer stops forgetting the page you looked at thirty seconds ago, and gets bookmarks, so comments can go back to being comments.

### Added

- **Bookmarks for PDFs.** Getting around a big plan set quickly used to mean dropping a comment on every place you kept going back to and opening it from the comments list. That works, in the way a screwdriver works as a chisel. Now there's a bookmark button: in the top bar on desktop, where it drops a list down over the pages, and on the page pill at the bottom of the screen on a phone, where it opens as a sheet that Back closes.

  **A bookmark is a view, not a page.** It remembers where on the page you were looking and how far you were zoomed in: "the panel schedule in the bottom corner of E-601", not "E-601". On a 36" sheet the difference is the whole point. It's stored as a slice of the page rather than a zoom level, because 400% on a 27" monitor and 400% on a phone are wildly different things -- so a bookmark made on your desktop opens on your phone showing the same area, at whatever zoom this screen needs to fit it.

  Bookmarks are named after the page if the page has a name, otherwise "Page 12", and the name box opens straight away so you can type something better or just press Enter. They're **shared**, and they live in the print's markup like page names do: everyone on the document sees them, they sync live, they work offline, and each revision keeps its own, since page 12 of revision B is rarely page 12 of revision A. Anyone who can mark up can add, rename and delete them; anyone who can open the print can use them.

  They're deliberately **not on the markup undo stack** -- Ctrl+Z after a pen stroke should not quietly take away a bookmark you made five minutes ago. Since that also means a deleted bookmark can't be undone, and deleting it deletes it for everyone, the bin asks first.

- **The PDF's own bookmarks show up too.** Plan sets exported from CAD usually carry a sheet index in the file itself, "E-101 Lighting Plan - Level 1" and so on, which somebody already typed up for free. If the PDF has one it's listed underneath yours, read-only, and goes to the top of that sheet.

### Fixed

- **Scroll away from a page and back, and it was blank again.** Open a heavy plan set, wait for page 3 to draw, jump to page 23, come back: page 3 was gone and drew again from nothing. Every page threw its picture away the moment it left the handful of pages around the screen. Pages you scroll past are now kept, up to a memory budget that depends on the device, so coming back is instant. Go far enough and the oldest ones are let go, and they draw again like before.

- **The page you were actually looking at drew last.** Every page near the screen started drawing at the same moment and they all shared the CPU, so on a heavy plan the one on screen came in behind four or five neighbours nobody was looking at. Pages now draw one at a time, whatever is most on screen first. A page off screen that's halfway through drawing steps aside for the one you just scrolled to: it's paused rather than binned, so it carries on from where it was afterwards instead of starting over.

- **iPhones: pages going white while pinching and panning, and generally being slow about it.** Our best explanation, and it is an explanation rather than a measurement because nobody here owns an iPhone: after a zoom, every page near the screen held its old picture and its new one at the same time, plus pdf.js's own scratch canvases for each. iPhones cap how much canvas memory a page may hold, and a canvas they won't give memory to comes out white. Drawing one page at a time takes that spike away, nothing draws at all while your fingers are still moving, and on iPhones each page's picture is now capped at the size pdf.js's own viewer uses on phones. If you have an iPhone, we would genuinely love to hear whether this fixed it.

- **Opening the comments or layers panel on desktop blanked the whole PDF.** Also the page panel on the left. Opening a side panel narrows the pages, and for exactly one render the viewer worked out which pages were on screen from the old scroll position read against the new, narrower layout -- which pointed several pages further on. The pages you were reading counted as off screen, threw their pictures away, and drew again from scratch. Ironically we'd already fixed the identical bug for pinch zoom; it just never occurred to anyone that a panel is also a way to change the width.

- **The Layers tab ran under the panel's close button.** Turns out three tabs don't fit in a header built for two, and the last release was mostly tested on a phone, where the panel is full width. The panel is a bit wider now, the tabs a bit tighter, and a label that still doesn't fit (Spanish, mostly) shrinks to "..." with the full name on hover instead of sliding under the X.

- **Panning around a zoomed-in plan kept redrawing it.** Zoomed past what one canvas can hold sharply, the part of the page on screen gets redrawn sharp on top whenever you stop moving. It did that every single time you stopped, even when you'd only nudged it a little and the sharp version, which is drawn with a margin around the screen for exactly that reason, still covered everything. On a heavy plan that's a full page's worth of drawing for nothing. Now it only redraws once you've actually moved off it.

- **Scrolling re-rendered the entire viewer on every frame** to conclude, sixty times a second, that the same pages were still on screen. It now only bothers when the pages on screen or the page counter actually change.

### Under the hood

- **`pdfPageRenderer.ts`** holds the render queue and the keeper, one of each per viewer. Pausing a render rides on pdf.js's own `onContinue` hook, the same one its built-in viewer uses: pdf.js asks permission between slices of drawing, and the queue answers later instead of now. Only a more urgent *kind* of render interrupts (on screen beats off screen; a whole page beats the sharp redraw of one), so two pages that are both on screen don't swap back and forth as you scroll. The keeper's budget is in pixels -- 12 MP on an iPhone, 24 on other phones, 48 on desktop -- and lets go of the page left longest ago first.
- **Bookmarks** live in a new `bookmarks` map in the version's markup doc, which the undo manager doesn't track. Landing on one doesn't get its own zoom code; it's queued up as a zoom with no pinch in front of it and goes through the exact same commit as a real pinch does.
- 26 new unit tests: `tests/pdf-page-renderer.test.js` for the queue and the keeper, `tests/markup-bookmarks.test.js` for what counts as a bookmark and the zoom maths, including that a bookmark made on a monitor shows at least the same area on a phone.

Nothing for Docker or Unraid to do: no new settings, no migration, no server change.

## 1.25.0 - 2026-12-03

The release where a PDF gets layers, because an electrical print with lighting, power, controls, data and emergency lighting all drawn on top of each other stops being a plan and starts being modern art.

### Added

- **Layers for PDF markup.** One layer per system, each with an eye to hide it, a slider to fade it anywhere from 10% to fully there, and a solo button that shows only that one. Pick a layer and everything you draw lands on it; fade the rest back to a ghost and plan the next run over the top without losing track of where the last one went. Get to it from the new stacked-layers button in the viewer's top bar, or from the chip in the markup tool bar that names the layer you're drawing on.

  The split that matters: which layers exist, what they're called, their colours and what's on which one are **shared**. They live in the version's markup document, sync live, and work offline like the rest of it. What you've hidden, how faded each one is and which one you're drawing on are **yours**: kept on this device, per print, and wiped at sign-out along with the markup itself. Fading lighting so you can plan power is your business, and it would be deeply weird if it faded on everyone else's screen too.

  - **Only the layer you're drawing on answers the pointer.** Select, move, erase, marquee and Ctrl+A all leave the other layers alone. A faded layer is there to look at; grabbing a faint lighting run while you're drawing power would make the whole fade pointless.
  - **Trade starter sets** for every trade the symbol library already knows: Electrical, Plumbing, HVAC, IT & AV, and Fire & life safety. One tap gives the print a layer per system, each in its own colour, every one of them renameable. Their ids are fixed rather than random, so two people adding the same set on two offline phones end up with one set after syncing instead of two of everything -- identity, not timing, same as everywhere else in this codebase. Adding two sets that overlap skips a name that's already there, so Electrical then IT & AV gives you one "Data", not two.
  - **A colour per layer.** Switching to a layer switches your pen to its colour, so Power stays red without you having to remember that Power is red.
  - **Move to layer**, for the markup you drew on the wrong one. You will.
  - **Exports follow what you're showing.** Download or share from the viewer and hidden layers stay out, with an "Include hidden layers" box for when you want them anyway. Faded layers export at full strength, because a 20% fade is a planning aid and nobody wants it printed. Exporting from the Documents list includes every layer: nobody is looking at the print there, and quietly dropping a layer somebody hid three weeks ago is exactly the kind of surprise we don't do. The PDF now draws layers in their stacking order too, so the top layer stays on top on paper.
  - **Deleting a layer takes its markup with it**, says how many first, and one Undo brings both back.

  Nothing changes on a print until you make a layer. Everything already drawn sits on a starting layer called **Base**, and an older version of the app opening a layered print just sees everything at full strength and draws onto Base. No server change, no database change, no migration, nothing for Docker or Unraid to do.

  The first build of this put the entire feature behind the Comments speech bubble as a third tab, where it was found by precisely nobody, including the person it was built for. Hence the button.

### Under the hood

- **A layer fades as a `<g opacity>` inside the markup SVG, never as CSS `opacity` on a wrapper.** A wrapper with opacity becomes an isolated group, and the highlighter's `mix-blend-mode: multiply` would then multiply with nothing in particular instead of with the drawing underneath -- a faded highlighter would quietly turn into a flat coloured smear. As a group the layer also fades as one piece, so where two of its strokes cross they don't show up darker than the rest.
- **A markup's layer is decided in exactly one place**, the markup store's save path: new markup lands on the layer you're drawing on, an edit stays on the layer it was already on (even when whatever built the edited copy forgot to carry the field over), paste lands on the active layer, and comments never get one. A layer id the app doesn't recognise reads as Base instead of making the markup vanish, which also covers someone deleting a layer while someone else is still drawing on it offline.
- 51 new unit tests in `tests/markup-layers.test.js`, including one that builds the trade-set convergence out of two real offline `Y.Doc`s and one that pins deleting a layer and its markup to a single undo step.

## 1.24.2 - 2026-11-27

The release where a shared shopping list stops multiplying. One bug report from a warehouse with no signal, two completely unrelated causes under it, and a two-line fix for the ugly one -- which we only believed after measuring it, because two lines is not what the worst bug in the project is supposed to cost.

### Fixed

- **A shared checklist duplicated every item once per person.** Three of us walking around a big shop separately, ticking things off the same list, most of the store with no usable signal. When it came back the list read `Milk / Milk / Milk` under one checkbox, `Bread / Bread` under the next, and items completed weeks earlier were somehow back in the active list. It then happened a second time with a *good* connection on both ends, in a different building, on a different list -- which was the detail that cracked it open, because it meant being offline was never really the point.

  Two separate things, and they had nothing to do with each other beyond landing in the same report:

  - **We cleared a row before rewriting it, which is only a "replace" if you are the only person in the document.** Every checklist row keeps its text in a shared rich-text fragment, and the helper that writes to one deleted the whole fragment first and then inserted the new content. On a single client that is exactly a replace and it had worked fine for months. Across two clients it is not a replace at all: each person's delete only cancels the nodes *that person can see*, both inserts survive the merge, and the row ends up holding both copies. Three people, three copies -- the counts in the report were not approximate, they were arithmetic.

    The fix was deleting the delete, which is a deeply unsatisfying sentence to write about the worst bug in the project, so we went and measured it through the real library in both directions before touching anything: clear-then-insert gives you two Milks in one row, and the insert on its own gives you one. It turns out the conversion we were calling already did the right thing and had done all along -- it diffs the existing content against what you are asking for and applies only the difference, which means two people writing the *same* thing produce **no operations at all** and therefore have nothing to merge. Clearing first destroyed the very content it needed to diff against, which is how a careful diffing update became a blind double insert. We had even documented this exact mechanism a few lines further up the same file, for a different trigger, and never connected the two.

    It never needed a bad connection either. Any two edits between syncs are concurrent, and on a slow link "between syncs" is a couple of seconds -- hence the second sighting with full bars.

  - **Typing an item hauled last week's ticked-off copy back into the list.** This one was not a race, it was a feature working precisely as designed, which is a worse feeling. If you typed something matching an already-completed row, we reactivated that row and quietly deleted the row you were typing in, rather than leave what looked like a duplicate -- reusing the old row on purpose so it kept its sub-items, its count and its formatting. Entirely reasonable, right up until you meet a weekly shopping list, where typing "milk" drags last week's ticked-off "milk" back along with everything attached to it. On a list shared with family, the row that jumps is somebody else's, on their phone, while they are standing in a different aisle.

    So typing just makes a new row now. We did consider only merging into *recently* completed items, and rejected it: that hides the surprise behind a number nobody can see, and this project has a standing grudge against invented time windows. Two rows with the same text is visible and you can fix it in a second; a row moving on its own is neither. Three people adding "milk" offline now get three rows, which looks like a bug and isn't -- three people did add an item -- so there is a test saying so, specifically to stop a future us from "fixing" it back.

### Added

- **A way to reproduce a sync bug without going to the shop.** The above was found with three `Y.Doc`s and an `online` flag, in milliseconds, deterministically, on the first run -- for a fault that had taken weeks to witness twice. Merge convergence is pure logic, so it never needed a phone, a store or a bad radio. It lives in `tests/checklist-convergence.test.js` and it keeps the broken version of the code in one test that reproduces the original bug on demand, because a comment only hopes the next person reads it whereas a failing test tells them what they just re-broke.

- **`npm run verify`** -- the type-check, the tests and a throwaway build behind one command. The type-check is the interesting part: this tree carries a stack of pre-existing errors, so "did it pass" is not a useful question and *counting* them is actively misleading, since two can cancel out while something real breaks. It now diffs the error **set** against a committed baseline and prints only what changed. That comparison was always the step that got skipped, which is precisely why it is now a script and not a paragraph.

### Changed

- **A room's "these edits haven't been sent yet" marker now clears on evidence rather than optimism.** It was cleared when the sync library reported a completed sync, under a comment claiming the edits had demonstrably gone out. They had not: that event fires when the server answers *our* request for *its* state, which is the opposite direction of travel, and the protocol has no acknowledgement in it anywhere. A socket dying between those two messages lost the edits *and* the only record that we still owed them. We now ask outright, over the socket the room already has, and only when we are actually holding a marker -- so it costs nothing the rest of the time. The server replies with what it really holds, and the marker clears only if that covers every one of our changes, including ones from previous sessions (a document gets a fresh identity each time the app starts, so yesterday's offline edits are filed under a name today has never used -- checking only today's would miss exactly the edits this exists for).

  The reply also repairs the gap, which is what makes it a fix rather than a diagnosis: what the server sends back is precisely the input needed to work out what it's missing, so the message telling us there's a problem also carries the means to solve it. One round trip both repairs and confirms. No timers anywhere.

## 1.24.1 - 2026-11-01

The release where sync loses the ability to give up permanently. One bug report, four separate things wrong underneath it, and the honest summary is that any one of them on its own was enough to leave your notes sitting on your phone until you force-closed the app.

### Fixed

- **Notes edited on a bad connection could sit on your phone for hours and reach nobody.** Ticking things off a grocery list in a shop with no usable signal: every tick saved perfectly, none of them left the device, the connection indicator animated away reassuringly the whole time, and hours later at home on good wifi it was still "connecting" and the list still looked mostly untouched to everyone else. Force-closing the app and reopening it fixed it instantly, which is a wonderful quality in a bug because it tells you the data was never the problem.

  Four things, and they compounded:

  - **A request that can never answer and never fail.** Six requests sit between the moment we switch sync off to re-point the server session and the moment we switch it back on, and every one was a bare `fetch`. Bare fetch has no opinion about a dead connection: on a link bad enough that nothing completes but nothing errors either, the request neither resolves nor rejects. That is not a slow sync, it is a permanent one — sync stays off, the function never returns, and the two "already running" latches above it are held for the life of the page, so every later reconnect attempt hits them and does nothing at all. What makes this a small fix is that the surrounding code was already correct for a *failure*: every catch sets offline mode, which is exactly what arms the recovery probe. All that was missing was the ability to fail at all. The ceiling is not a number we liked the look of either — the workspace switcher already wrapped this same endpoint at the same value, for this same reason.

  - **The one thing that could heal it was killing itself.** There is a probe that re-checks the session every five seconds while the app is in offline mode, and it is the only self-healing path out of this state. Its "is the browser online?" check sat one line above the bookkeeping, so it returned *before* the block that schedules the next tick. A phone whose radio is down for a single tick therefore did not skip one probe — it ended the loop, for the life of the page, with nothing anywhere to start it again. Moving one line fixed it. It also refused to start at all if the browser said offline when it first armed, and because nothing in its dependencies tracks connectivity it then never re-armed, so it depended entirely on an "online" event that the comment four lines below already explains does not always come.

  - **A refused workspace activation turned sync off and walked away.** When the server says no to activating the workspace you want — a 403, a 404, a gateway error, a captive portal answering with HTML — sync has to stay off, because opening that workspace's rooms against a session pointed somewhere else is what produces the reconnect storm we spent 1.21.4 taming. Staying off is correct. Leaving nothing watching is not: that path returned normally without throwing, so the recovery probe never armed and nothing short of a restart got out of it. A refused activation is no more permanent than a dropped one, and it is now treated the same way.

  - **And the indicator was reassuring about all of it.** "Connecting" currently means at least six different things, including "sync is deliberately switched off", which is mapped to connecting on purpose to cover the first second of boot — and the value is only ever recomputed when a socket event fires, so with nothing attempting anything it was stale as well as wrong. We have deliberately *not* made it more articulate. Someone using a note-taking app should not have to learn a taxonomy of connection states; the right fix is for the thing to work, and a truthful six-state indicator that still sat there for three hours would only be a better description of a broken app. The detail now lives where an engineer looks and a user never does.

- **Honesty, because this changelog does that:** the flag that records "we still owe the server these edits" is *still* cleared by the wrong signal, and that is not fixed here. It clears when the server answers *our* request for *its* state — which is proof of the opposite direction of transfer — and there is no acknowledgement anywhere in the protocol to clear it correctly. So an edit can still end up in a note that is off-screen with no connection. The difference after this release is that it goes out the next time you look at that note, instead of waiting for you to force-close the app. Severity down, class not closed, fix designed and next.

### Added

- **Sync leaves a trail now, whether or not anyone asked it to.** The old instruments were all the wrong bet for this: the sync diagnostics keep sixty events, the sampler covers ten minutes, and both are switched off unless somebody armed them *before* the fault. For something that happens once a month in a shop, that is useless. So this is always on, with no flag, and it records only state transitions — sync going on or off and what did it, a note's unsent-edit flag appearing or clearing and what cleared it. Every call sits past an existing early return, so none of it runs per keystroke and "always on" costs essentially nothing.

  The part that earns its keep is that the verdict survives the trail rolling over: after twelve hours the event that stranded everything is long gone, so the last disable and the last enable get their own slots and the totals never roll. The two questions that actually matter stay answerable — what switched sync off, and did anything ever switch it back on — and it says so in plain words rather than making you compare timestamps by eye. It orders by a counter rather than the clock, which a test insisted on after two events in the same millisecond got the answer exactly backwards, and which matters more in the field anyway: this runs on a phone that has been asleep for hours, and the clock jumps when it finally reaches a time server.

  Preferences → Developer Tools → Copy sync breadcrumbs.

## 1.24.0 - 2026-10-24

The release where cards stop moving around under your hands. This one was a slog, and a fair bit of what follows is us fixing things we broke on the way to fixing the original thing, so settle in.

### Added
- **Other people's changes wait for you now.** A note somebody else adds doesn't shove your grid around any more — it waits behind a chip until you ask for it. A note somebody else *edits* gets marked instead of held, because the card has already resized by then and pretending otherwise was a dead end (we tried holding card heights twice, reverted it twice, and have now written "do not try this a third time" in three separate places).

- **Changed cards tell you who.** Up to three stacked chips with a face, a name and how long ago, then "+2 more". The veil behind them is mixed from the card's *own* text colour, which sounds fussy until you realise the first version was a black wash that looked great on light themes and was completely invisible on dark ones. Deriving it from the text colour means it contrasts by construction on every theme and every note colour, and nobody has to maintain a per-theme table.

- **Deleted cards don't just evaporate.** They dim in place and say who did it — "Gordon deleted this note", "Gordon revoked your access" — and they stay exactly where they were until you apply the change. Trashed, permanently deleted and access-revoked arrive by three completely different routes, which we learned the hard way: trashing never touches the note list at all, so for ages a collaborator binning a note showed up on your card as an *edit* while the card silently vanished anyway. Two different lies about one event.

- **Attachments count as changes.** Add an image or a document to a shared note and your collaborators' cards mark up, same as an edit. Drawings and link previews already did this, purely by accident — they live inside the note's document so they tripped the existing machinery for free, while images and documents are database rows that never touch it. So the whole treatment had quietly been tracking "did the note's document change" instead of "did somebody change this note". Those are not the same question and it took a bug report to notice.

  OCR finishing, thumbnails generating and office files converting deliberately stay anonymous, because *nobody did those*. A card announcing "Gordon changed this note" because a queue drained twenty minutes later would be worse than silence.

- **Trashing a note you've shared now asks first, and then actually ends the collaboration.** What it did before was neither one thing nor the other: it hid the note from everyone you'd shared it with while quietly keeping their access, so restoring it resurrected a collaboration everybody had mentally closed, with no announcement. Now you get a dialog that leads with the bit nobody predicts — "move to trash" *means* reversible, so the surprise isn't the trashing, it's that it's reversible for you and final for them. It names up to three people and counts the rest, revokes them, *then* trashes. Revoke first is deliberate: the other order leaves a binned note with live collaborators attached, which is invisible and exactly backwards.

### Fixed
- **A database hiccup could blank your notes, and this is the one that actually matters.** When the server loaded a note it read the saved copy from Postgres, and if that read threw it just... carried on. Shrugged. Started the note empty and let clients sync into it. There's even a comment explaining the reasoning, which was wrong.

  That is the exact state behind 23 notes getting wiped in a 27-second window a few days ago: an empty document in memory while the real content sat in the row, waiting to be overwritten by it. One dropped connection was enough.

  There was already a guard refusing to save a *completely* empty note over a real one. Good, but not nearly good enough — the genuinely frightening version is clients connecting to the empty room, deciding they've got the server's copy, and syncing their own *partial* state in. What lands then is a perfectly plausible-looking document that no size check on earth would reject. So now a failed read poisons the room: it throws, the connection closes, the client reconnects with backoff, and the half-loaded doc gets dropped *without* being saved. A note that won't open for a few seconds is a visible, fixable problem. Silent divergence is neither, and we've already paid for it once.

- **Seven notes clawed their way back out of the trash after a cache clear.** Not actually back — just their tombstones, sitting there demanding to be dismissed for deletions applied days earlier.

  This one is a proper trap and it looked completely reasonable in the source. Asking Yjs "is this note trashed?" by reading `keysChanged` and the current value gives you *identical* answers for "somebody just binned this" and "a note that was already in the bin finished loading". Identical. So every already-trashed note announced itself as a brand-new deletion the moment its document arrived, and clearing your cache made it worse, because that guarantees every note takes the cold-load path. Five of us would have read that code and seen nothing wrong with it. The fix is to read what *changed* (`action`, `oldValue`) rather than what things are *now*, and there's a test file whose entire job is to stop anyone simplifying it back.

- **Your own notes were hidden from you for ten seconds.** Make a note on your laptop, pick up your phone, and there's a chip telling you about a change instead of your note. Because the note arrived with no sender's name on it — a note records *when* it was made and, until now, nothing whatsoever about *who* made it. A separate message turned up ten seconds later saying "one of those was yours" without mentioning *which* one, and the app was left matching the two up by timing like some kind of sad detective.

  Three separate bugs came out of that single dumb gap, and every attempt to fix it by tuning the window broke something else somewhere else: a tombstone for a revoked share that deleted itself ten seconds after appearing, and a collaborator's deletion that deleted itself after **757 milliseconds**. The actual fix was to stop guessing and write the name on the note. It travels with the note, it names exactly one note, it survives a reload, and it behaves the same on fibre and on two bars in a car park.

- **Note and workspace IDs were being broadcast to everyone connected to the server.** Every image upload, document upload, link preview and OCR progress tick published an event with no recipient list — and an empty recipient list doesn't mean "tell nobody", it means "tell everybody". Not note *content*, but still: identifiers for other people's notes, going to clients with no access to the workspace they're in, which is quite enough to tell you who's working on what and when.

  The galling part is that the equivalent note-change path was hardened against this ages ago and carries a comment explaining why. The media path just never got the same treatment. Two copies of one security rule, one of them cared for and the other not existing at all — so they now share a single copy and `null` means "we couldn't find out" and nothing gets published at all.

- **Restored notes came back wearing other people's faces.** Trash a note that two collaborators had edited, restore it, and there were their chips and the gradient, naming two people who no longer had access to it. Trashing now clears whatever was marked on a note — it's attention paid, the same reason opening one clears it — and restoring clears it too, read off the note's own data rather than off the restore button, because there are *five* restore buttons and one other place that bins a note directly. Six places to remember is how this project loses afternoons.

- **Your own note's collaborator list lied to you after you'd removed everyone.** Revoking on the server doesn't tell your own browser anything, and the card chip and collaborator modal both read a cached copy, so the note went on cheerfully listing people who'd been removed minutes ago. Not the server's fault for once — its listing filters revoked collaborators perfectly well. We just never told the client to go and look again.

- **"Loading 0 of 27 notes" on a fast connection.** The splash counted rooms that had *connected* rather than rooms that had actually *arrived*, which is a bit like counting letters by how many envelopes you've opened.

### Changed
- **The empty-note guard now tells you which bug it caught.** When it refuses a write it reports whether the document was emptied *after* loading or never loaded at all — completely different bugs with no overlap in where you'd look — plus the connection count, how long ago the load was, and how many times it's fired for that room. The original incident destroyed its own evidence and we are not doing that twice.

- **Offline-first and magic numbers got written down properly** in `PROJECT_PHILOSOPHY.md`. The short version: this app runs on a gigabit desktop and on a phone with two bars, so a delay tuned on the first is a silent defect on the second — nothing throws, nothing logs, it just quietly stops working for whoever has the worse connection. A timer that describes something human ("they've stopped typing") is fine. A timer standing in for a missing piece of information is a bug that hasn't gone off yet, and the fix is to go and find the missing information.

### Dev notes
- `npm test` is at **623 passing**, up from 372 when this work started. A good chunk of those exist specifically to stop a previous fix being "simplified" back into the bug it fixed.
- The `?syncDiag=1` report has a new **PENDING CHANGES** section showing every decision the change-tracking made, in order. Four confident source-reading diagnoses were wrong during this work and every single one was settled by a measurement, so now the measurement is one copy-paste away instead of a console-diving expedition on a phone.

## 1.23.0 - 2026-10-13

### Fixed
- **Deleting a note now actually deletes it.** This is the big one, and it had been quietly true for months: permanently deleting a note removed it from your note list and wiped the local copy, but never told the server. The note stayed in the database forever.

  You could not see it in the grid. You could not see it in the trash. It was in no workspace. But search still found it, and you could open it and edit it. All three of those are the same fact wearing different hats: the grid and the trash are built from your note list, while search looks straight at the database.

  On this author's own dev database, **135 of 311 stored notes belonged to no note list at all** — 72 of them with real content, including one note of a megabyte, plus 63 blank drafts that were opened and cancelled. Every one of them had been sitting there since July.

  Two separate things were wrong. The obvious one is that nothing asked the server to delete anything, which is now a real request that retries if it cannot get through, rather than a hope. The subtler one is a race: the server saves a note back to the database when the last person viewing it disconnects, so deleting one was a coin flip between "deleted" and "deleted, then immediately saved again". That is why two of the three delete paths looked fine and one did not. A delete now leaves a short-lived note-to-self that stops the save putting it back.

  Worth saying plainly: the *scheduled* trash cleanup was always correct. Only the things you did by hand leaked — emptying the trash, deleting a note, cancelling a new one.

- **A couple of notes that had never synced since 1.21.3 now sync.** Same root cause, found by accident. Attaching a drawing to one of your own notes registered it as living "somewhere else", with "somewhere else" being its own room — a pointless entry that was nonetheless enough for routine housekeeping to treat an ordinary note as rubbish and delete it. Three previous attempts to fix those notes were aimed at the sync code, which was never the problem.

### Added
- **A cleanup tool for notes the app cannot see**, in Settings → About → Developer Tools. Since the leak above is fixed, this is for clearing the backlog rather than keeping up with an ongoing mess.

  It shows how many notes are in your list against how many are in the database, then lists every unaccounted-for one with its title, type, date, size and a preview, plus tags for *was in trash* and *empty* — enough to recognise something you want before it goes. Deleting takes two presses, and the list it applies to stays on screen behind the confirmation.

  It deliberately leaves four things alone: attached drawings, which correctly do not appear in your note list; anything less than half an hour old, because a note you are drafting right now looks identical to an abandoned one; and the two kinds of internal bookkeeping records that are not notes. The first of those is not a nicety — an earlier version of the scan read the wrong field, confidently reported "0 attached drawings" for an account full of them, and would have offered to delete every drawing in it.

  After running it here: 311 stored notes down to 212, and the numbers now add up exactly — 46 in the note list, 6 attached drawings, 2 too recent to judge, 54 stored.

- **Groundwork for cards that know their own size before their data arrives.** A new read-only endpoint can describe a note — its type, title, how many checklist items, whether it has a banner — without the app needing to have downloaded that note first. This is what should eventually stop blank cards appearing on a device that has never seen your notes, and then resizing once the data lands. Nothing in the app uses it yet.

## 1.22.0 - 2026-10-12

### Removed
- **The "this card changed while you were away" treatment is gone again.** It arrived in 1.21.9 and it is being taken out whole, because making it work properly broke rather a lot of other things on the way: duplicated images, attached drawings that could not be saved, link removals behaving differently from text edits, and enough besides that the person testing it stopped writing them down. Cards go back to resizing when new data arrives, which is what they did for the previous year.

  The idea is still a good one and it is still wanted - don't resize a note card under somebody who is reading it; mark it, hold it, and only re-measure once they've opened it. Three versions of it were built. One of them genuinely worked. The trouble is that a card's height is decided by what is inside it, so "keep the height but show the new content" is a contradiction, and each attempt ran into that from a different direction - clipping the completed-items dropdown off the bottom, squeezing the item list, or showing an older copy of the note and then having to disable editing on it so a stray tap couldn't tick the wrong thing.

  Written up properly in CONTRIBUTING for whoever picks it up next, including which attempt to start from and which one to avoid despite it looking like the best answer.

### Fixed
- **Attached drawings save again.** The function that decides whether a new note is empty enough to throw away was asking for the note's document *synchronously* - and if that document had been torn down for any reason, it got handed a brand new blank one while the real contents were still being read from local storage. So it looked at an empty note and discarded it. Your drawing was on disk the entire time. It now waits for the document to actually load, and if anything goes wrong it keeps the note rather than binning it, because only one of those two mistakes is permanent.

- **One image per upload.** Same root cause as the drawings: a note's room being destroyed and rebuilt underneath an upload in progress.

- **Stopped destroying perfectly good notes during routine housekeeping.** Three separate faults, all in the bookkeeping that tracks notes belonging to other people's workspaces:

  A drawing attached to one of your own notes was being registered as living "elsewhere", with "elsewhere" being its own room. That pointless entry was enough to make the cleanup routine treat an ordinary local note as something to collect.

  The cleanup had a guard against deleting your own workspace's rooms in one place and not the other.

  And two different parts of the app built the list of other-workspace notes from two different copies of the same data, one of them stale - so the list flickered between fourteen and fifteen entries within a couple of seconds, and the cleanup dutifully destroyed a live room on every flicker.

  That last one is why one drawing never synced at all, and the first one explains the handful of notes that have shown up as "never synced" in every diagnostic report since 1.21.3. **That count is now zero**, which also quietly closes a bug we had attributed to something else entirely and attempted to fix three times.

- **Nothing gets torn down while it still has edits the server hasn't seen.** Destroying one of those is not housekeeping, it is discarding somebody's work - and nothing further down can tell the difference between "this note is empty" and "this note was destroyed before it finished saving".

### Changed
- The sync diagnostic now names the rooms it destroys rather than just counting them. That one line is what turned four releases of guesswork into a diagnosis.

## 1.21.9 - 2026-10-12

### Added
- **Note cards hold their size until you've actually looked at them.** This is the third of the three delivery complaints that started all of this, and it's the fix that was asked for: when somebody else changes a note, the card keeps the height it already had, picks up a ring and a dot so you can see something arrived, and only re-measures once you've opened it — which happens behind the editor, so the grid is already settled by the time you close it.

  The honest history: this got *worse* before it got better. Back when the app opened a connection for every note, everything updated during the first twenty seconds of a cold start, so cards did their shuffling early and mostly before you were paying attention. Now a note updates when you scroll to it, so it resized right in front of you. Less total movement, considerably more annoying, and it took real scrolling on a real phone to notice.

  Two details worth recording, because both are places this could have gone wrong:

  The card is genuinely *clamped*, not measured dishonestly. There's a note in our own contributing guide about an attempt in 1.11.1 to stop cards moving by withholding their real height, which broke both the virtualized grid and drag-and-drop — the layout needs true numbers. Forcing the height means the card really is that tall and the content is simply clipped, so everything measuring it still gets the truth.

  And your own edits don't count as news. Ticking a checkbox on a card bumps the same timestamp a collaborator's edit does, so without care the card would freeze mid-tap and flag you about something you'd just done yourself. The timestamp is also stamped on every keystroke, so the first version of this re-rendered the entire grid once per character typed. Both handled.

  What this device has shown you is tracked locally, per device — your phone and your desktop each get their own chance to tell you what changed. It records note identifiers and timestamps, nothing else, and it's wiped on sign-out.

### Known gap
- The card tells you *something* changed, not *who* changed it. The chip showing which collaborator made the edit needs attribution plumbed through from the server, which already knows — that's next.

## 1.21.8 - 2026-10-12

### Fixed
- **Note cards shouldn't twitch while you scroll any more.** We load notes a little beyond the edges of the screen so each one is ready by the time you reach it, and last version that was cut in half on phones to get connections going sooner. Wrong trade, and it took about ten minutes of real scrolling to see why: the point of looking ahead isn't speed, it's that a card settles to its final size *before* you can see it. Halved, the card arrives first and then resizes under your eyes. Put back.

  It costs much less than it did a version ago, because the note you actually open now jumps straight to the front of the queue rather than waiting behind everything else — so looking further ahead no longer comes out of your own pocket.

  This doesn't fix everything of that shape. The first screenful on a cold start still settles in front of you, and so does a note somebody changes while you're looking at it. The real answer there is to hold the card's height steady and only re-measure once you've opened the note, which is a bigger piece of work and is next.

### Changed
- **Startup now says who turned syncing off and on.** Two of three measured cold starts showed syncing being switched off and back on again about two thirds of a second later, several seconds *after* startup had already turned it on — which throws away every connection established up to that point and starts over. Measured cost: close to four seconds, and connections that had got to four open dropped to zero and didn't recover for another five.

  There are twenty-eight places in the app that can flip that switch and reading all of them did not identify the culprit, which is unsurprising: this codebase has a perfect record of five wrong diagnoses out of five whenever anyone has tried to work out a timing bug by reading the source instead of measuring it. So the diagnostic now records which caller flipped the switch and which workspace was active at the time. One more startup report will name it, and then it gets fixed properly rather than smothered with a delay that might be hiding something worth knowing about.

## 1.21.7 - 2026-10-12

### Changed
- **Connections now go out in the order you care about, instead of whatever order they happened to be in.** Last version cut the number of connections opened on startup from about ninety-six down to sixteen, and the twenty-second wait to become current dropped to six. The number that actually matters — how long until you see the edit somebody else made to the note you just opened — went from "six to seventeen seconds, pick a card" to a consistent six to eight. Better, and not nearly good enough.

  Measuring it explained why, and it is slightly embarrassing: the path serves about four and a half connections a second, so sixteen of them take nearly four seconds to all get going, and nothing decided which went first. Your shopping list was somewhere in that queue, and where exactly was pure luck. The same problem as before, at a sixth of the size.

  So the queue has an order now: the note you have open goes first, then what is on your screen reading top to bottom, then everything being kept warm for other reasons. The first one out pays a single handshake and waits for nothing. Opening a note also pushes it to the front rather than leaving it to wait its turn.

- **Phones look slightly less far ahead.** We connect notes a bit beyond the edges of the screen so they are ready by the time you scroll to them, and "a bit beyond" was a whole extra screenful — which on a phone roughly doubles the batch. Halved it there, left desktop alone, and trimmed the "most recently opened" list from eight notes to five. Those five sort behind everything on screen anyway, so they cost your visible notes nothing.

  Expect somewhere around three seconds rather than six to eight. Not one to two: there is about a second before syncing is switched on at all, plus the better part of two seconds for a single handshake over mobile, and no amount of queue ordering touches either of those. They are the next thing to look at.

## 1.21.6 - 2026-10-11

### Changed
- **The app no longer opens a connection to the server for every single note you own.** It opens them for the notes you are actually looking at, the note you have open, and the ones that need one whether you are looking at them or not. This is the change the last five releases were measuring for, and it is the one that was always going to matter.

  The reason a cold start used to spend around twenty seconds quietly connecting: the note grid asked for every note in the workspace, and asking for a note was the same action as opening a WebSocket for it. One socket per note, about ninety-six of them, through a path that serves roughly seven handshakes a second. Nothing was broken — that is just what twenty seconds of queueing looks like when the thing you wanted was ninetieth in line. Hence a shared shopping list taking anywhere from six to seventeen seconds to show someone else's additions: your note's position in that queue was essentially a lottery.

  Now the grid asks for the *contents* of each note, which come from this device's own storage in about 390 ms, and sockets go where attention is. A note you open gets one immediately. A note on screen gets one as soon as it has held still for a moment. Your most recently opened notes get one at startup regardless of where they sit in the grid, because people put their most-used notes at the top *and* the bottom and it would be daft to punish the bottom ones for it. And a note scrolled out of view keeps its connection for another thirty seconds, so scrolling down and back up costs nothing at all.

  Things that connect no matter what, each because the alternative is a bug rather than a slow app: the three registries, since nothing renders without them; any note with edits of yours the server has not seen; and any note this device holds no copy of, because there is nothing to be lazy about when there is nothing to draw. That last one means a first login on a new device is exactly as slow as it always was, which is correct — that device genuinely needs all of it.

- **Opening the image gallery, the documents gallery, or searching offline no longer re-opens every connection either.** All three walk every note in the workspace, and all three were doing it the same way the grid was. One offline text search could undo an entire startup's worth of restraint. They are all reading from local storage; none of them needed a live session with the server to do it.

### Fixed
- **An edit you made offline could no longer have gone unnoticed, which is the part of this that actually kept us up.** The code that remembers "you changed this note and nothing has pushed it yet" lived *inside* the socket setup. Which was fine for as long as every note had a socket, and would have been a genuinely nasty way to lose work the moment they did not: no socket meant no record, and no record meant the edit would have sat in local storage indefinitely while the person you share the note with saw nothing. No error, no badge, nothing wrong on screen. It is a note-level listener and it now lives with the note, where it cannot be taken away by a connection closing. There is also a per-note record of what is owed, so a note with unsent changes always gets a connection regardless of where it is on screen.

- **A note that survived a workspace switch stopped stamping its own "last modified" time.** Found while moving the above, and unrelated to any of it — just a long-standing miss. The switch deliberately keeps your notes in memory and detaches their listeners, and only the *first* request for a note ever re-attached them, which for a surviving note never happens again. So after switching workspaces and coming back, editing a note would not update its modified time for the rest of the session, which quietly skews sorting by recency and the bubble view's scoring. Both listeners are now re-attached on every request, which they always should have been.

- **The sync timing report stopped crying wolf.** It would have reported something like 85 of 96 rooms as "never synced", which is true, useless, and would have buried the two or three rooms that genuinely should have connected and did not. It now separates "meant to connect and didn't" from "deliberately reading from local storage", and the progress counter counts only the former instead of sitting at 11/96 looking like a stall. It also reports how many connections are open *right now*, which is the one number this whole change is about and the one thing a report full of timings could not tell you.

- **Scrolling fast no longer hammers the server, which it briefly did.** Worth owning properly, because the first version of this was wrong and testing caught it. A note was supposed to earn a connection by sitting still on screen for a moment, so that flicking past it cost nothing. That isn't what happened: we look slightly beyond the edges of the screen so a note is ready by the time you can read it, and "slightly beyond" is a whole screen in each direction — so a note you flicked past was still technically in view for longer than the delay, and asked for a connection anyway. Scrolling the grid quickly filled the server log. The delay now waits for the *scrolling* to stop rather than for each note to settle, which is what it should have been measuring in the first place.

- **A report that said 35 connections were open when there were 21.** The counter went up when a connection opened and came back down when one closed, but a connection that gets *discarded* rather than closed never said goodbye, so the number crept up all session. Only ever wrong in the diagnostics, never in the app. Second time we've shipped this exact mistake in the same file, so both counters now track which rooms are actually holding a slot instead of keeping a running tally.

- **The report now records what the app does to every connection at once**, not just what happens to each one. This was added to answer "why did all twenty connections drop and come back at the seven-second mark", which nothing in the previous report could explain — and it answered two questions on the first try, including the real cause of the handful of notes that have appeared to never sync since 1.21.3. Turns out they're phantoms: a note shared from another workspace briefly gets asked for under the wrong name, and the cleanup that removes the wrongly-named copy is what the report had been flagging as a failure for three releases. The note itself was fine the whole time. Three attempted fixes, one of which broke every image in the app, were chasing something that wasn't there. Measurement 1, confident reasoning 0 — again.

## 1.21.5 - 2026-10-11

### Fixed
- **Images load again.** We broke them in 1.21.4 and this undoes it. Worth describing honestly because the cause was a change that looked completely safe.

  1.21.4 taught the note grid to ask for a note again if its connection had been torn down - aimed at a handful of notes that were silently never syncing. What it missed is that the routine housekeeping which tidies up shared-note bookkeeping tears rooms down *every time it runs*, which is often. So the grid asked for the note back, it was recreated, the next tidy-up tore it down again, and round it went - unbounded, opening a new connection every lap. With around ninety connections already queued on a cold start, that was enough to starve image requests of a slot entirely. Hence a lot of pictures that would not appear.

  The grid no longer does that. The two genuinely good fixes from 1.21.4 stay: connections are no longer stranded half-closed when the network blips, and the watchdog that was cycling healthy connections on every resume is still gone.

- **Those few notes that silently never sync are, for now, still doing it.** Three attempts at this have produced one fix that could not have worked, one that made resuming the app considerably worse, and one that broke images. It is an annoyance - a couple of notes out of ninety-odd do not receive other people's edits until you scroll the grid - and it is not worth a fourth swing while the swings keep landing on something else. The honest plan is to delete the thing that creates the problem rather than keep patching around it: the grid currently opens a connection for *every* note you own the moment the app starts, which is both why those notes get caught in startup crossfire and why a cold start spends twenty seconds opening connections nobody asked for. Fix that and this stops existing.

## 1.21.4 - 2026-10-11

### Fixed
- **Notes that silently had no connection to the server now get one.** Confirmed with measurements from two devices rather than guessed at this time: when a note's document is torn down during startup, the thing that asked for it was never told, so it sat there with no connection, no error and nothing on screen to suggest a problem. Teardown now announces itself and the note grid asks for the note again. This is the actual fix for the handful of notes that would never receive anyone else's edits - the previous attempt was aimed a layer too low and could not have worked, which the forensics said plainly: the document was gone, not just its connection.

- **Coming back to the app after it has been in the background no longer leaves it disconnected from everything.** This one was our own doing, introduced two versions ago, and it is worth describing properly because the failure was total rather than partial.

  Reconnecting involved closing every connection up front and reopening them on staggered timers. Closing one tells the underlying library "stop trying to be connected". The timer that reopened it then checked whether the browser thought it was online and gave up if not - and a phone that has just woken up reports itself offline for a moment as a matter of routine. So the connection was closed, told not to reconnect, and the thing that would have reconnected it declined to. Nothing retries out of that state, ever. A measured resume ended with **none of ninety-six notes connected and not one of them even trying**.

  Each connection is now closed and reopened in a single step, so an interrupted attempt leaves things exactly as they were rather than stranded. And we no longer second-guess the browser's online reading there, because the part of the app that handles going offline already does that properly.

- **Removed a watchdog that was making things worse.** Added last version to cycle connections that looked stuck, on a theory about what was wrong with them. The theory was already contradicted by the evidence at the time - a connection reporting zero successes, zero closures and zero errors has not failed, it has never been attempted - and shipping it anyway cost about forty notes four or five forced reconnection cycles each on every resume, roughly a thousand dropped connections, and made the problem it was guarding against considerably worse. What remains is the one case that cannot do harm: attaching a connection to a note that has none. Tearing down a working connection in the hope of a better one needs evidence first, and there wasn't any.

## 1.21.3 - 2026-10-10

### Fixed
- **A few notes would quietly never sync at all, and the app looked completely fine about it.** On this author's setup it was consistently three notes out of ninety-five, the same three every time. They had no connection to the server, so edits from anyone else never arrived and the card just sat there showing whatever it last knew. There was nothing to see - no error, no spinner, no pending badge - because from the app's point of view nothing had gone wrong. Nothing had *happened*.

  The cause is dull and the diagnosis was not. A note's document can be created early enough in startup to be caught by the teardown that runs when the workspace is set, which removes it and its connection. Nothing then re-requests it, because the grid only re-checks its notes when something it is watching changes, and a note being destroyed underneath it is not something it watches. So that note has no connection until something happens to make the grid re-check - which is why scrolling the note grid "fixed" it, and why phones recovered on their own (they fire a visibility change every time the screen blinks) while a desktop window left alone never did.

  There is now a watchdog that notices a note with no connection and attaches one. It checks for notes with no connection at all first, which is the actual bug, and separately for connections that exist but have stopped trying.

  Confessional note, since it is the useful part: those notes reported zero connects, zero closes and zero errors, and that was read for three rounds as "a connection that failed and gave up" when it plainly says "a connection that was never opened". Three fixes were aimed at the wrong thing. A user noticing that scrolling the grid changed the count is what actually solved it, and the first version of this watchdog would have shipped and done nothing, because it only inspected connections that existed - and the broken notes had none.

- **The sync timing report stopped exaggerating.** Its "simultaneous connecting" figure leaked - it reported 494 across 98 rooms - because it counted a connection starting but missed some of the ways one can end. Only ever a problem with the diagnostic, never with the app, but it made the resume numbers useless. It also now prints, for any room that never synced, that room's real live state rather than leaving us to infer it from counters that cannot describe an absence.

## 1.21.2 - 2026-10-10

### Fixed
- **The app stops spending the first twenty seconds after you open it doing something you didn't ask for.** This is the "I open a note and my wife's changes from an hour ago aren't there yet" complaint, and 1.21.1's timing probe found it, so we can finally stop guessing about it.

  Every single time you opened the app, it walked **every workspace you have any local data for** and, one at a time, told the server to switch to that workspace, opened a database handle *and a WebSocket for every note in it*, waited up to five seconds, and threw it all away - all before the workspace you were actually looking at was allowed to connect at all. Measured on a phone over Cloudflare with four workspaces: **23 seconds before the first note was even permitted to start syncing.** On a desktop, 10.5 seconds. And the grid had already drawn itself from its local cache at 347 ms and looked completely settled the whole time, so there was nothing on screen to suggest anything was still outstanding. You were reading a stale note and the app looked perfectly happy about it.

  That walk exists for a real reason - it is what stops a note you edited offline in another workspace from sitting on one device forever - but it had no idea whether there was anything to send, and nearly always there isn't. It now remembers which workspaces actually have an edit the server hasn't seen, and skips the rest. On the first launch after this update it does the old thorough thing once, so nothing written before today gets missed; after that it's skipped.

- **Reconnecting after the app has been in the background no longer takes minutes.** When your phone suspends the app every socket dies silently, and we reopened all 98 of them in the same instant with every retry counter reset together - so they all failed together, and then retried together, forever. The probe caught around 500 failed attempts with **nothing connected for over two minutes**. They now come back spread out and slightly randomised, which sounds like a trivial change and is the difference between a queue and a stampede.

- **The note list connects before the notes do.** It is where the grid gets its contents and ordering from, and it used to take its chances in the queue alongside everything else.

### Changed
- **We measured the thing instead of theorising about it, and we were wrong about where the time went.** Worth writing down: the server was the prime suspect and it is completely innocent - 80 ms per note to check permissions, read from Postgres and hand over the data, on both a phone and a desktop. If we had built the big architectural fix we had convinced ourselves was needed, we would have shipped a large, risky change and still had a twenty-second wait, because the twenty seconds was our own startup sequence standing in its own way. There is still real work to do on how many connections this thing opens - 98 sockets for 95 notes is not a sensible number and it does not scale - but it is second in the queue now, behind arithmetic.

## 1.21.1 - 2026-10-10

### Added
- **A sync timing probe, `?syncDiag=1`.** Purely a diagnostic — it changes nothing and does nothing at all unless you turn it on. It exists because of a complaint we have had for a while and have only ever answered with guesses: you open the app and a note your partner edited an hour ago isn't there yet, or five notes you made on the desktop come up as blank cards and then resize themselves.

  Reading the code says why. The grid opens a document — and therefore a database handle *and its own WebSocket* — for **every note in the workspace**, not just the ones on screen, and each of those sockets costs the server a permission check and a database read. With 86 notes through a reverse proxy that is 86 handshakes on every open, and the grid only waits five seconds before giving up and painting whatever it has, which for a note this device has never seen is an empty rectangle. The note you actually opened is one of 86 waiting its turn.

  That's a tidy story and we are not going to rebuild anything around a tidy story. The probe measures it instead, and specifically splits the time three ways — our own queuing, the handshake, and the server — because those three answers point at completely different work and we would rather not fix the wrong one. It reports where the time went, how many sockets were in flight at once, and the single most useful line: whether the grid finished loading or gave up and showed you empty cards.

  No record button, deliberately: it starts itself on page load, because the thing we want to watch is the boot and you cannot press Record before it. Tap the button bottom-left for a report with a copy button, same as the card and scroll recorders. Documented as Debug Tool 14 in CONTRIBUTING, including why it is pointedly *not* built on `DEBUG_LOGGING` — that writes every event to a file which gets about 115 times slower as it fills up, so using it here would have manufactured the very latency we are trying to measure.

## 1.21.0 - 2026-10-10

### Added
- **Insert today's date into a note, from the toolbar.** A calendar button that drops "Friday, October 10, 2026" at the cursor in one press, with a caret beside it that opens your browser's own date picker for any other day. It's in the `+` section of the condensed toolbar and next to the emoji button in the full one. Journaling was the ask; typing out the date every morning was the thing being asked about.

  We are mentioning the path here because it was embarrassing and the lesson is worth more than the feature. The original design was a long-press for the picker, which the user rightly pointed out does not exist on a desktop mouse — so it became a split button. Then picking a date inserted nothing. Three separate theories about the event plumbing followed, all wrong: React's `onChange`, then native `change`, then native `change` *and* `input`, then a whole popover built instead. None of it mattered, because the actual cause was that **on a phone the entire formatting toolbar is unmounted while a native picker is open** — every render site is gated on the soft keyboard being open, and opening a date picker closes the keyboard. We were repeatedly fixing the handler on a component that had already been destroyed. The picker now lives outside React entirely (`src/core/editorDatePicker.ts`), parented to the document body, where nothing can tear it down mid-pick. Written up properly in CONTRIBUTING so the next person loses an afternoon to something else.

### Fixed
- **A drawing you attach while offline now actually reaches the people you share the note with.** They'd get a generic placeholder image on the note card instead of the drawing, forever, until somebody opened the drawing by hand — at which point it would silently start working, which is a wonderful quality in a bug. The drawing's content was never the problem; it syncs like everything else. An attached drawing lives in its own room with its *own* permission rows, and those rows were written by a single fire-and-forget request at save time. Attach a drawing with no signal and that request evaporated and was never retried, so every collaborator's connection to the drawing got slammed shut and their card had nothing to draw. Opening the drawing worked because that very same request runs again and quietly grants the opener access as a side effect. The grant is now queued and replayed on reconnect like every other write that has no CRDT to fall back on, and a collaborator who gets refused once asks the server to sort it out and then retries — once, because an unbounded retry on a permission check is how you build a very polite denial-of-service against yourself.
- **A placeholder is no longer filed away as if it were a real thumbnail.** When we couldn't render a drawing we cached the placeholder under that drawing's name *and* promoted it to "last known good", so a drawing we hadn't synced yet got a placeholder cached against it and then cheerfully served that placeholder as the warm-start image on every later boot. Placeholders stay in memory now and go no further.
- **Trashed notes stop letting you edit them on a phone.** The more-menu, the completed-items dropdown, the URL previews and the checklist checkboxes were all still live on a note sitting in the bin — and the checkboxes were writing to the note's document, so you could genuinely tick things off a list you'd thrown away. This only ever looked broken on mobile because the desktop action dock was already hidden for trashed cards in CSS years ago; the touch-only controls were never given the same treatment, and the content-level ones were gated on a *preference* rather than on the note being in the trash. The only live control on a trashed card is Restore, in card view and in list view both. One casualty worth knowing about: "Export note" was the one other thing that menu still offered for a trashed note, and it's gone with the menu — restore it first, then export.

## 1.20.0 - 2026-10-09

### Changed
- **Attachments are listed newest first.** Images, documents and drawings all came back oldest-first, which is the order they were uploaded in and almost never the order you want — the thing you added ten seconds ago sat at the bottom of the list, underneath everything you added months ago. Only the display order moved. The upload queue is still oldest-first, because it's a queue and that's what queues are, and the server still takes the first image as the note's card thumbnail — so flipping the stores themselves would have quietly changed which photo represents a note, which is not a thing anyone asked for. Links are deliberately left as they were: they're ordered by where they appear in the note's text, not by when they showed up, and "newest first" is meaningless for them.

### Fixed
- **Images tell you when they're being read.** Scanned documents got a "Reading text…" spinner when the page-by-page OCR work landed; images went through exactly the same recognition on upload and said nothing at all about it, so a photo with text in it looked identical to one we'd never looked at. Same badge, same spinner, and it clears itself when the text arrives.
- **"OCR ready" has never appeared on an image. Not once, in any version.** The viewer compared the OCR status against `READY` — which is not a value that status has ever held. It has three: pending, complete, failed. `READY` belongs to *link previews*, and at some point it wandered across into the image code and settled in, where TypeScript couldn't help because the field is typed as a bare `string` and so every spelling of it typechecks fine. The label was simply unreachable, and a photo full of perfectly good recognised text sat there with nothing to say about it. It now checks for complete *and* for there being some actual text, because a photo of a brick wall is legitimately complete with nothing to show.

## 1.19.9 - 2026-10-09

### Fixed
- **Search results stop thrashing while you type.** Typing "elevators" ran nine searches, and you watched the answer to eight of them: the list grew and shrank on every letter, the filter row appeared and disappeared underneath it, and on desktop the whole grid heaved up and down because the results panel was part of the layout rather than floating over it. The debounce was 50 ms, which is a formality rather than a debounce; it is 250 ms now, and the instant in-memory results are still undebounced so typing stays live.
- **Results are ordered by relevance, not just by when you last touched them.** There was no relevance scoring anywhere — the only sort was `updatedAt` — so searching "elevator" put anything edited today above a note actually *called* "Elevator inspection". A title match now outranks a body match outranks an attachment match, with recency breaking ties inside each bucket. Deliberately blunt: a clever score nobody can predict is worse than a simple one everybody can.
- **The filter chips hold still.** They are rebuilt from a settled snapshot of the results rather than the live ones, so they stop coming and going mid-keystroke; their counts still update live. Chips are a control surface — you reach for them after you have stopped typing, so it is far better that they lag than that they move while you are aiming at one. The Filters button itself no longer vanishes when a search narrows past the point where any axis has enough chips to filter by; it stays put and goes quiet instead.
- **Highlights survive zooming in.** Past a certain zoom the viewer draws a second, sharper canvas over the visible part of the page, and it had the same `z-index` as the search highlights — a tie, broken by DOM order, which that canvas always wins because it is appended last. So every match vanished the moment you zoomed in far enough and came back when you zoomed out.
- **Scanned PDFs highlight their matches.** They searched correctly and highlighted nothing, while telling you they had no searchable text at all. The OCR boxes arrive over the network and the page text is read locally — and on a scan every page's text layer is empty, so the read finished in milliseconds and always won that race. Every page was filed as empty before the thing that fills them arrived, and the loop never revisits a page. The pages are re-read when the boxes land, which costs almost nothing because only scans have boxes and a scan's text layer is empty.
- **The image viewer's buttons work while zoomed in.** Back, Close and the next/previous arrows did nothing unless the image was at its original size. Panning captures the pointer on the whole stage, and it did so for *any* press once zoomed — including one that landed on a button — which retargets the release away from the button so no click is ever produced. A press that starts on a control is now a button press, not a pan.
- **Four strings missing from the Spanish translation**, quietly falling back to English. A test now fails if the three copies of the UI text drift apart again, or if a translation loses a `{placeholder}` and silently drops the number out of a sentence.

### Changed
- **Search keeps working on a bad connection.** The server request and the search of what your device already holds ran as one combined promise, so a single timed-out fetch threw away local results that had already arrived, blanked the list, and printed the browser's own "signal is aborted without reason" where the results should be. They run independently now: whichever answers first is shown, the other merges in, and the network failing is a non-event — you keep the local results and a small note saying so. The server deadline went from 4 s to 12 s, which costs nothing visible because your own results are already on screen, and typing another character now actually cancels the previous search instead of leaving it to compete for the same bandwidth.
- **The search overlay floats over the grid on desktop** instead of pushing it down, runs most of the height of the window rather than stopping at half, and closes when you click anything outside it.
- **A result stops saying the same thing twice.** When a note matched through an attachment, the matched sentence appeared on the note *and* again on the indented row, in two different crops. The note shows its own text now; the attachment row shows the match.
- **Attachment rows in results show the real thing** — a document's first page, the photo, a link's preview image — instead of four identical glyphs with the filename as the only difference.
- **Icons.** Workspaces is a monitor rather than a grid of dots; list view is `bars`; card view and detailed list use custom artwork, since the free icon set has no masonry grid and no heavier `bars`; and the sidebar toggle is no longer the same icon as list view. The two custom ones are plain SVG files in `public/icons/` and can be replaced without touching code — see the README beside them.
- **Collapsed sidebar: Trash, Images and Documents open directly.** They used to swallow the click to expand the rail, which cost two clicks to reach a one-click view and left a rail open you had not asked for. Only groups expand now, since only groups have anything to expand into. The top entry — the current workspace's name — is gone from the collapsed rail entirely; it is a heading, not a destination, and collapsed it was reduced to a lone glyph standing in for a line of text.
- **No hover dock on trashed cards.** Its actions are for a note you are working on, not one awaiting deletion, and a trash card already has its own Restore button. All it did there was slide up under the pointer on the way past.

## 1.19.8 - 2026-10-09

### Fixed
- **Search stops falling over on a bad connection.** On a weak signal you'd sometimes get results and sometimes get the words "signal is aborted without reason" where the results should be. That string is the browser's own, and it was being printed verbatim — but the real fault was underneath it. The server request and the search of what's already on your device ran as a single combined promise, so the moment the network one gave up it took the local one down with it: results that had already arrived, correct and sitting right there, were thrown away, the list was blanked, and you got a DOMException instead. The two now run independently. Whichever answers first is shown, the other merges in when it lands, and the network failing is a non-event — you keep the local results and a small "offline results" note explaining that anything only the server knows about is missing. The underlying timeout also reports itself as "timed out after 4000 ms" now, everywhere in the app, rather than that sentence.
- **Search no longer says "0 notes" and then changes its mind.** Your device's own index can legitimately come back empty for something only the server knows about, and announcing that while the server was still being asked flashed an answer that was about to be contradicted a few seconds later. An empty result is now held until there is genuinely nothing else coming.
- **The filter chip counts look like counts.** A quiet grey number next to a chip label read as part of the label — "note 1" — rather than as "1 note matches". They're now the same accent circle as the count on the Filters button, sharing one rule so the two can't drift apart.
- **Four pieces of UI text were missing from the Spanish translation** (`invite.joinWorkspaceLabel`, `share.joinNoteLabel`, `share.fromLabel`, `share.sharedAt`) and quietly fell back to English. Translated, and there's now a test that fails if the English, Spanish and built-in fallback copies ever drift apart again — including if a translation loses a `{placeholder}`, which silently drops the number out of a string like "about {n} min left".

### Changed
- **Search waits longer for the server, and gives up on searches you've moved on from.** The old four seconds was never chosen for search; it was the default shared by every other call. It's twelve now — which costs nothing you can see, because your own results are already on screen before that request settles. All it buys is more chance for the server to add what only it has. Two things made that safe rather than merely slower: typing another character now actually cancels the previous search instead of leaving it to run to completion and compete for the same bad connection, and the header stops claiming "Loading…" over results that are already visible. The twelve is reasoned rather than measured, and the latencies needed to measure it properly are already being recorded.
- **Attachment rows in search results show the real thing instead of a generic icon** — a document's first page, the photo itself, a link's preview image. Four attachments on one note used to give you four identical glyphs with the filename as the only distinguishing feature. The pictures were already in the response and simply weren't being used. Anything that won't load falls back to the icon it would have shown anyway, in the same space, so a missing preview can't knock the row out of line.

## 1.19.7 - 2026-10-09

### Added
- **Find-in-document highlights hits inside a scan now, the same as any other PDF.** Searching a scanned document already worked — that was last release — but clicking the result opened the file and then just sat there, with the viewer reporting "no searchable text" about a document whose text we had demonstrably read. The reason is that highlighting and searching are not the same trick: the viewer finds a word by asking pdf.js which text run it came from and turning that run back into a rectangle. A scanned page has no text runs, so there was a word, and nowhere to draw. PaddleOCR has been handing us a box for every line it reads this whole time and we were throwing it away one line after using the text out of it. We keep them now, as fractions of the page rather than pixels, so a highlight lands correctly at any zoom and stays correct if you ever change the resolution pages are recognised at.
  
  The nice part is how little the viewer had to change: its search already works off a plain data structure describing a page's text and where it sits, so a scanned page now builds one of those out of OCR lines and goes through exactly the same matching and drawing code as a digital one. A mixed PDF uses whichever source each page actually has, and a page with a real text layer is never second-guessed by OCR — the text layer is exact, OCR is a guess.
  
  Boxes only exist if they were captured while OCR was running, so this applies to anything scanned from here on. Nothing goes back and re-reads what came before — there is no released version of this to have a backlog from.

### Fixed
- **A search result stops telling you the same thing twice.** When a note turned up because of a document attached to it, the matched sentence appeared once on the note and then again on the indented row for the document — in two slightly different crops, which read as the two rows having matched different text. They had always matched the same text; the indented row was clamped to one line and the window around a match starts about 48 characters early, so it reliably cut off just before the word you searched for and never got as far as highlighting it. Now the note shows its own opening text and the attachment row shows the match, at two lines like the row above it. Each piece of information in exactly one place.
- **The search overlay actually looks like it is on top of something.** It sits over the note grid, which is dense and full of text, and at 92% opaque with a shadow of `rgba(0,0,0,0.08)` — which is to say no shadow at all on a dark theme — note titles read straight through the snippets. There's a proper dimmed backdrop behind it now and the panel is 97%, so it still reads as translucent without competing with what's underneath.
- **Extracted text from a long scan stops riding along in every document list.** Every other path that pulls text out of a file caps it at 100,000 characters, for the good reason that this field is returned in full with a note's document list every time that list refreshes. The new OCR queue wrote its text straight in, uncapped, which nobody would notice on a ten-page scan and which is a couple of million characters on a seven-hundred-page one. Same ceiling as everything else now.

## 1.19.6 - 2026-10-08

### Fixed
- **An image on a note you shared no longer looks terrible to the person you shared it with.** The file on the server was always fine — 2560px, a few hundred KB, exactly what you uploaded. What they were being shown, some of the time, was a **360px** upscale of the server's little thumbnail. The offline copy each device keeps is built by downscaling something, and for any image you didn't upload yourself we were handing it the thumbnail to downscale. That function only ever shrinks, so a 360px input produces a 360px output no matter how generous the ceiling above it is. Whoever uploaded the image never saw this, because *their* copy is made at upload time from the full-resolution file sitting right there on their device — which is exactly why "looks great on mine, awful on theirs" was the shape of the complaint. It also explains why raising that ceiling from 1024 to 1600 last release did nothing for the person on the receiving end: the ceiling was never what was stopping them. Now it downscales from the original, and the thumbnail is only a fallback for when the original can't be fetched at all.
  
  Two things worth saying out loud. The bad copies already cached on your devices are **repaired**, not left behind — cached previews are never revisited just because the code that makes them changed, so that needed a deliberate nudge, and your own older images were caught by this too. And it does mean downloading the real image instead of a 10KB thumbnail once per image, which is a genuine cost; it's skipped entirely on a poor connection or with data-saver on, and on a good connection it's the same bargain we already made on disk space, because an offline copy you can't read isn't worth keeping.

- **Scanned PDFs actually get read now.** Anything you photographed with the built-in scanner has been going in completely unsearchable, and the reason is genuinely embarrassing: we never ran OCR on documents at all. Not once. The column is called `ocr_status`, the API field is called `ocrText`, and the only thing ever written into them was whatever text the PDF already had in its own text layer — which, for a stack of photos of a page, is nothing. Then, because pulling nothing out of a file with nothing in it isn't an error, the row got stamped **COMPLETE** and we moved on. PaddleOCR has been sitting right there in the container the whole time, wired exclusively to uploaded images, and nothing in the document path had ever so much as said hello to it. So the scan uploaded fine, opened fine, previewed fine, reported itself finished, and held zero text. The one thing you'd want a scan for.
  
  It now reads **page by page**, and only the pages that need it: a page with a real text layer keeps that text exactly as it is, because the text layer is exact and OCR is a guess. That falls out nicely for the awkward files too — a digital document with one photographed signature page only pays for that one page, and a scan carrying a junk `Scan001` header still gets read properly, since a header isn't enough to call a page readable. There is deliberately **no page limit**. Half a document's text is worse than none, because you'd search, find nothing, and reasonably conclude the text isn't in there.
  
  Scans you've already uploaded aren't left behind. On the first start after upgrading, every document that's sitting there marked COMPLETE with no text gets queued and read — nothing else would ever revisit a finished version, so they'd have stayed broken forever otherwise.

### Added
- **A scan being read tells you how it's getting on.** A long document is minutes of CPU work, and "nothing is happening" and "it's broken" look identical from the outside. The documents panel now shows which page it's on, roughly how much longer, and a spinner — the spinner more because the page counter only ticks every few seconds (we batch the progress events on purpose; one fan-out per page would be one refetch per page on every open tab, which is a lot of noise for a number going up). The estimate is measured from the pages this document has already done rather than guessed from a constant, since the honest answer depends on your hardware, how many pages you've let run at once, and how much is on them. The text preview says the same thing in the same words, because that's exactly where you'd go looking for text that hasn't arrived yet.
- **Settings for giving OCR more of the machine**, since most people running this have a server rather than a laptop: `OCR_MAX_CONCURRENT_JOBS` (images), `OCR_DOCUMENT_MAX_CONCURRENT` (whole scanned documents — a separate queue, so a 200-page scan doesn't hold up the text of a photo you just took), `OCR_DOCUMENT_PAGE_BATCH` (pages per OCR process; loading the model takes seconds and happens once per batch, so a bigger batch finishes a long document faster), `OCR_DOCUMENT_RENDER_WIDTH_PX`, and `OCR_DOCUMENTS_DISABLED` for keeping image OCR while skipping the expensive half. All five are in the Compose file and the Unraid template with the trade-offs written next to them, including the one that bites: **every concurrent OCR process loads its own copy of the model**, so these multiply memory, not just CPU. Budget about 1.5 GB each. If you've pinned the container to a core set, keep the two concurrency numbers at or under that many cores or they'll just fight over the same time slice.
- Scanned documents turn up in **global search** like anything else. Online that needed nothing new — the search endpoint was already looking at `ocrText`, it was just always empty. Offline needed a nudge: the manifest that syncs documents to your device deliberately strips the extracted text (it can run to 100k characters a file) and keeps whatever was cached, which for a scan was the empty string it uploaded with. So a finished scan now pulls that one note's documents down properly, instead of only becoming findable offline if you happened to open its documents panel.

- **Unraid's Docker page can tell whether there's an update again.** It had been stuck on "not available" rather than ever saying up-to-date or update ready. Unraid works that out by comparing the digest of your installed image against the one in the registry, and it only speaks Docker's manifest format — while buildx has been publishing ours as OCI, which it can't parse, so it got no digest and gave up. Nothing to do with the package being private or multi-arch; both were checked first, and an anonymous request to the registry returns the manifest perfectly happily. The image now publishes with Docker media types. You'll need to pull once after this build for Unraid to have something comparable on both ends, and it should behave from then on. If you've noticed a few other apps doing the same thing, this is almost certainly why — Docker Hub images are the old format and check fine, images built this way on GHCR are not.

## 1.19.5 - 2026-10-08

### Fixed
- **Screenshots and other non-photographic images stop arriving mangled.** Every image you attached was being redrawn onto a canvas and re-encoded as JPEG before it even left the device, and the server then re-encoded that to WebP. Two lossy passes, both tuned for photographs. Photos sail through that, which is exactly why they always looked fine and why this went unnoticed for so long — but JPEG is close to the worst codec there is for sharp text and flat colour, so a screenshot picked up ringing around every letter on the way out and had those artifacts re-encoded on the way in. A lossless PNG, pushed through two photo codecs, arriving barely readable. The client pass now does **nothing at all** unless there is something to fix: if the image is already within the size cap it is uploaded exactly as you gave it to us, and the server's single pass is the only lossy step. When a re-encode genuinely is needed — a 12MP camera file — it uses WebP, which is better on text, better on flat colour, smaller at the same quality, and keeps transparency instead of flattening it onto white.
- **Offline images are legible again.** The cached copy you see with no connection was capped at 1024px and could have its quality driven down to 0.36 to fit a 200KB budget, which turned a phone screenshot into 460x1024 of smeared glyphs. It is now 1600px with a 0.52 floor and a 350KB budget. This is the second time this ceiling has been raised for the same complaint, so the reasoning is written down next to the numbers this time: this blob is the only thing you see offline, the thing people photograph most is text, and the honest cost is a low-thousands library going from roughly 400MB to roughly 700MB. Still under a gigabyte, and the next lever is evicting old previews rather than shrinking them until they are useless again.

### Changed
- `IMAGE_CAPTURE_JPEG_QUALITY` now sets **WebP** quality (JPEG survives only as a fallback for browsers that cannot encode WebP), and both it and `IMAGE_CAPTURE_MAX_DIMENSION_PX` now apply *only* when an image actually needs resizing. The variable keeps its old name on purpose — renaming it would break every existing deployment to fix a word. The Compose example and the Unraid template both say so now.

> Existing images are stored as they were and are not reprocessed; re-upload anything that already looks bad.

## 1.19.4 - 2026-10-08

### Added
- **Global search got a proper redesign.** It was a wall of near-identical rows with ellipses in five places at once, chips that landed wherever the title happened to end, a 66px square showing the first letter of a title that was already written twelve pixels to its right, and a timestamp to the second on every result — which, since they had all synced together, said the same thing on every row. Now: a fixed three-zone layout so your eye lands in the same places every time, one line of ellipsis instead of five, and the thing you actually searched for is **highlighted** in the snippet. That last one is the part we are slightly embarrassed about. The whole job of a snippet is to show you where your word is, and the server was finding the match, centring a window on it, and then throwing the position away.
- **Search result tiles borrow the note's own identity.** If a note has banner art or a colour, that is what you see — the same thing you recognise from the grid. Failing that, the tile guesses a category from the title, so "Groceries" gets the grocery artwork and "bug report" gets the coding one, drawn from the twenty banner sets already in the app. We considered looking images up on the web and decided against it in about ten seconds: it would mean posting your note titles to a third party from an app whose entire premise is that nothing leaves your server, and it would need the network in a product where offline-first is the one thing we do not compromise on.
- **Search filter chips**, grouped into Workspace, Type and Matched. Only the ones your results actually contain, each with a live count, and the counts update as you filter — pick Personal and the Documents chip tells you how many documents are in Personal. The arithmetic there is fussier than it looks: each chip counts against every filter *except the ones on its own row*, because the obvious version drops the workspace you are not currently in to zero and makes it impossible to switch to.

### Fixed
- **The media sheet's buttons work on the first tap.** This one has been biting us for a long time, and every time something new was added to the sheet it came back, which should have been the clue. On a phone the browser was simply not producing a click for the first tap on a control inside the open sheet — not blocked by our code, not an animation still running, not the wrong element under the finger: no click at all, ever, for that first press. The tap lands in a region that scrolls sideways, and the browser holds the click back in case the finger is about to scroll instead. A second tap gets one. So does waiting. Two controls had quietly been patched for this years apart, which is exactly why those two always worked while everything new did not, and why each recurrence looked like a fresh bug instead of one old one. Fixed once for the whole sheet rather than a tenth time for one more button. Five confident readings of the source got this wrong before one round of logging got it right in a minute; the logging stayed in, and so did a written warning.
- **Picking a filter in the sidebar no longer leaves a search quietly rearranging things behind it.** Global search spans every workspace; the sidebar's filters apply to one. They were never actually combined — selecting a collaborator mid-search changed nothing you could see and silently re-filtered the grid hidden behind the results, so you would close the search and find yourself in a filtered workspace you had no memory of choosing. Sidebar selections now end the search, which is what choosing one always meant.
- **Workspaces you have left or deleted stop being re-activated on every reconnect.** Their notes stay cached on the device after access goes away, and the sync loop kept dutifully asking the server for them and being told no, forever. It now checks the list against workspaces you are actually in — unless it has no list to check against, in which case it tries everything, because skipping a flush risks stranding real offline edits and that is far worse than a wasted request.
- A malformed workspace id in a URL now returns a plain 400 instead of a Prisma stack trace about UUID parsing, which reads like the database is broken when the request simply was not valid.
- **Numbered lists on note cards start where they are supposed to**, and **checkboxes stop having their lids sliced off** at small card text sizes. Both were cosmetic, both were in the search work's blast radius, both are fixed.

### Changed
- `.env.docker.example` documents `IMAGE_CAPTURE_MAX_DIMENSION_PX` and `IMAGE_CAPTURE_JPEG_QUALITY`, which the Unraid template has described for a while and the Compose example never mentioned. Everything else was already in sync; we checked the whole list rather than guessing.

## 1.19.3 - 2026-10-07

> **This release needs a database migration.** One new column on `user_device_preference`.

### Added
- **You can look at a note's raw Markdown.** Off by default; switch on **Show Markdown toggle** in Preferences → Editor and a button appears in the text toolbar that swaps the formatted note for its Markdown source. It is read-only, and that is a decision rather than a half-finished job. Letting you *edit* in there sounds like one more small step and isn't: Markdown is a flat projection of the document, so there is no way to map a cursor sitting in a textarea back onto the real structure, and the only honest way to save would be to throw the entire document away and rebuild it from the text. In a note two people have open, that means collapsing the other person's cursor, fighting with whatever they just typed instead of merging with it, and regenerating the internal IDs that collapsible headings and @mention deep-links hang off — so every collapsed heading pops open and every "jump to the mention" link sitting in somebody's inbox quietly stops working. There is a proper way to do it, which is to compare the two structures and only touch what actually changed, and it is written down for when we do. For now you can read it, select it and copy it, which is what we wanted it for in the first place.
- **Pasting from Word, Google Docs and LibreOffice keeps its lists.** Word does not emit `<ul>`. At all. A bulleted list leaves Word as a stack of ordinary paragraphs with the bullet glyph sitting in the text and the actual list structure buried in an `mso-list` style, so parsing it literally — which is precisely what we were doing — handed you a pile of paragraphs beginning with a stray "·" that looked nearly right and behaved nothing like a list. Real lists now get rebuilt, nesting included. Anything that does the normal thing and sends proper HTML is left well alone.

### Changed
- **Copy puts both formats on the clipboard at once, so the Markdown/Rich-text toggle is gone.** It was a mode you had to remember to set *before* pressing Ctrl+C, which is a strange thing to ask of somebody who just wants to copy something. Every copy now carries rich text and Markdown together and the destination decides: Word and email take the formatting, a code editor or a chat box takes the Markdown, and Ctrl+Shift+V (Cmd+Shift+V) forces the Markdown even somewhere that would rather have the formatting. Cut does it too now, which it didn't before — it simply did whatever the browser fancied. One subtlety worth knowing: the plain-text half is only Markdown when the selection actually has formatting in it, because the converter escapes Markdown-significant characters, and turning "50% * 2" into "50% \* 2" on its way into a search box helps nobody.
- The welcome note now describes all of that, instead of a copy toggle that no longer exists.

### Fixed
- **The mobile + button no longer hovers over the banner picker.** The picker's open state lives inside the note grid while the thing that decides whether to show the FAB lives up in App, and App keeps an explicit list of "a modal is up, sit this one out" states that this picker was never added to. The FAB stack sits at z-index 981 and the modal at 260, so it wasn't subtle about it.
- **Numbered lists on note cards start where they are supposed to.** Split a numbered list with a blank line and you don't get one list with a gap in it — you get several lists, each carrying a note of which number to resume from. The editor has always honoured that. The card threw it away, so every fragment began again at 1 and your card sat there confidently disagreeing with the note you had just finished writing.
- **Checkboxes stop having their lids sliced off at small card text sizes.** The checkbox is a fixed 18px while card text scales between 0.6 and 1.5, and the sum that centres one on the other goes negative somewhere below 0.83 — at which point the top checkbox on a card gets lifted clean out of its container and cropped by that container's own overflow rule. Clamped at zero, so at small sizes the checkbox sits level with the top of the line instead. Slightly less pretty than true centring; considerably less upsetting than a checkbox with the top cut off.

## 1.19.2 - 2026-10-07

### Changed
- **Note banner artwork lost its hatching.** Every card banner — all 80 SVGs, light and dark, card and list/strip sizes — had a diagonal texture built from 40-60 individual overlapping lines, and at opacity high enough to read as intentional it mostly just read as noisy, especially on the lighter themes where the lines sit close to the paper color. A user said so plainly: it looks bad. Replaced with one smooth diagonal gradient per banner, same accent color each icon already had, easing in toward the icon rather than striping across the whole card. Everything else about the artwork — the grain, the vignette, the clean zone directly behind the icon — is untouched.

## 1.19.1 - 2026-10-06

### Fixed
- **Deleting a checklist item no longer flings the cursor into the completed pile.** We claimed this fixed in 1.18.1. It wasn't, and the reason is genuinely infuriating: checklists are implemented *twice* in this codebase. `ChecklistEditor.tsx` is only the composer for a note you haven't saved yet. Every existing note you open from the grid runs a completely separate inline implementation buried in `NoteEditor.tsx`, with its own rows, its own × buttons and its own near-identical copy of the delete logic. So three consecutive fixes went into one file while every single test happened in the other, and not one of them could have done a damn thing. Worse, each "still broken" report sent us hunting for a subtler bug instead of the stupider and more likely explanation, which is that we were editing code that wasn't running. Two rounds of debug logging went into the wrong file too before the penny dropped. With the right file finally instrumented the cause took exactly one capture: a row added with **add item** gets appended to the *end of storage* while it *displays* as the last active row, and ticking an item doesn't move it in storage either — so the row stored immediately before your shiny new one is the last completed item, and that's where the cursor was being flung. The cursor now has to stay in the section it came from, and if there's nowhere in that section to land it goes nowhere at all. While we were in there: it could also hand the cursor to a row that was itself being deleted, because a parent takes its children with it. Lovely.
- **...and then the list snapped to the top instead, because of course it did.** The first attempt at the above left no row selected — which, it turns out, is not the same thing as clearing the selection. An effect sits there watching for "nothing is selected" and helpfully selects the first row in storage, i.e. the very top of the list. There is a function whose entire job is to clear the selection properly. We now call it, like we should have in the first place.
- **The keyboard stays up when you delete the row you were typing in.** There's a hidden proxy textarea whose only purpose in life is holding the mobile keyboard open while a row editor unmounts, and the fix above was skipping it on the reasonable-sounding grounds that there was nothing to hand focus *to* — cheerfully forgetting that holding the keyboard is its other job. Three bugs deep in the same twelve lines. We're fine.
- **A QR code made offline now shows up when you reconnect, instead of requiring you to restart the bloody app.** Three separate things were wrong, which is impressive for one feature. The queued request was invisible — the link section would sit there insisting you had no links while the device was holding one in a queue, which is precisely the confident lie the offline link list goes out of its way not to tell; it now appears as a pending row that says it's waiting for a connection. The queue was drained exactly once per reconnect with no retry, and the `online` event fires when the network *interface* comes up rather than when the network actually works, so that one attempt usually died on DNS and then sat there until the next app start. And the entire reconnect sequence — twelve awaited steps — lived in one `try` with a `finally` and no `catch`, so one hiccup anywhere silently binned everything after it: the share-link flush, the sidebar refresh, the session probe, the preference and reminder flushes, the background preload. Two of those steps open with an unguarded IndexedDB read, so no, this wasn't hypothetical. Every step is now isolated and tells you which one fell over.

### Changed
- **Hot reloading is off by default when the dev server is behind a reverse proxy.** Not our bug, but ours to suffer: Vite's dev client calls `location.reload()` every single time its HMR WebSocket closes, and there is no setting, flag or incantation to stop it — the disconnect is synthesised in the browser by the socket's own close handler, so the server can't even intervene. Behind a proxy, on a phone that kills the socket every time you background the app, that's a hard refresh roughly whenever you were halfway through looking at something. This has been quietly making on-device debugging a misery for months. `server.hmr: false` alone doesn't fix it either, because Vite still injects its client script and the script opens the socket all by itself, so that tag gets stripped as well. Plain `localhost` development is untouched and keeps hot reload; `VITE_DEV_HMR=1` forces it back on if you really want it. The cost is honest: no hot reload and no error overlay in that mode, and you refresh manually to pick up changes.
- Checklist deletes and focus moves can now be recorded to the service-worker debug log, next to the boot forensics from 1.18.0. Inert unless you turn the toggle on. It exists because reading this code and reasoning about it produced three confident wrong answers in a row, and one actual measurement produced the right one in about a minute. Lesson filed.

## 1.19.0 - 2026-10-03

> **This release needs a database migration.** It also clears every existing share link — see below.

### Added
- **Share links are visible from every device, and you can revoke them.** Make a QR code on your phone and it's there on your laptop, because the server now has an endpoint that lists them. Previously the only record of a link was a cache on the device that made it, so a link created anywhere was invisible everywhere else — and since nothing could list them, nothing could revoke them either. Each link now shows its role, its expiry and a Revoke button that kills it for everyone immediately. You only ever see your own links: somebody else's link to the same note isn't yours to manage, even if you can both open the note.
- **Accepting a shared note asks where it should go**, the same way an invitation always has — your own notes, or Shared with me. Scanning a QR code used to grant access the instant the link opened, before any of the interface existed, which is precisely why it never asked and always chose Shared with me for you. The two ways of accepting a note now run through the same placement code rather than two lookalike copies.

### Changed
- **Asking for a share link you already have gives you the one you already have.** Creating was unconditional, so requesting a link for the same note from a second device — or after clearing site data — quietly minted another valid token. Notes were accumulating links that nobody could see, count or cancel. One live link per note, role and creator now.
- **Every existing share link has been cleared.** The accumulated duplicates are unknowable by definition — there was never a way to enumerate them — so starting from nothing is the only honest option. Anyone holding an old link will be told it doesn't exist and needs a fresh one. No schema change; the data simply goes.

### Fixed
- Offline, the share-link list falls back to what this device has cached rather than claiming you have no links, because "I can't reach the server" and "there's nothing there" are very different answers and only one of them is true. Cached entries say so and don't offer a Revoke button, since there's nothing for it to revoke against.

## 1.18.1 - 2026-10-03

### Fixed
- **Your PDF came back blank after the app had been in the background.** The markup was still there — measurements, clouds, the lot — floating over a white page, which is a strange and slightly upsetting sight. Markup is SVG and survives anything; the page underneath is a canvas, and Android quietly reclaims canvas memory from a backgrounded app. The element stays in the DOM at the right size and the pixels are simply gone, and nothing ever redrew them. Confirmed from the field rather than guessed at: the debug log showed the app alive and well across forty-minute backgrounds while the page came back empty. Visible pages now redraw when you return, and both canvases are covered — the page and the high-resolution detail layer, which would otherwise have given you a beautifully sharp blank. Drawings have the same underlying cause and are still to come.
- **Every note opened with its attachment sheet up and the editor dimmed behind it.** Our fault, and new in 1.17.0. Restoring a session asks the documents panel to reopen the file you had open, and the panel only cleared that request when it actually found the document — so a note with no documents, or a list that hadn't loaded, left the request set forever, and every editor opened afterwards saw it and obediently opened its media dock. The request is now tied to the note it belongs to and expires if it can't be honoured.
- **Deleting a checklist item no longer throws you to the bottom of the list.** Tap a completed item, scroll up, add a new one, change your mind and hit the x — and you'd be sent back down to whatever completed item you'd touched earlier. Deleting a row hands the cursor to its neighbour so you can carry on typing, and completed items live at the bottom, so "the neighbour" was sometimes a long scroll away. It won't hand the cursor to a completed row now, which is not somewhere anyone wanted it anyway.
- **Pressing back after scanning a share QR code asked if you wanted to exit the app.** The share screen was never part of the in-app history, so the first back press fell straight through to the exit guard — a rough welcome for someone who had just scanned a code to accept a note. Back now closes the share screen and puts you in the app.

## 1.18.0 - 2026-10-01

### Added
- **Every app start now explains itself.** There are three reasons Freeman Notes can restart — the service worker reloaded it, you accepted an update, or the operating system killed it in the background — and until now they looked identical in the logs. Which is embarrassing, because a session-restore fix got built on the assumption it was the third one without that ever being properly established. Turn on the service-worker debug toggle in Preferences and every boot now records whether the browser discarded the page, whether the process actually died (`sessionStorage` survives a tab discard and dies with a real kill, which is how you tell), how long the app was away beforehand, and which build is running. **Copy log** hands the whole thing over. A heartbeat writes a timestamp every fifteen seconds while the app is on screen so that "how long was it gone" is a measurement rather than a shrug — unconditionally, not behind the flag, because the entire point is to already have the evidence when something gets reported instead of trying to make it happen again on demand.

## 1.17.0 - 2026-09-30

### Added
- **Photograph something and mark it up.** There's a picture button beside the scanner now: take a photo or pick one you already have, and it becomes a real document with the whole PDF toolset on top of it — pen, clouds, callouts, measurements, the lot. Built for a site visit, where the useful thing is a photo of the actual wall with an arrow pointing at the problem. It reuses the scanner's pipeline but skips the parts that are wrong for a photo: no edge detection, no page-flattening, and it starts in colour rather than black and white, because the colour of the thing you're pointing at is usually the whole reason you took the picture. Several photos go into one PDF if you want them to.
- **Drag a box round PDF markup to select several things at once**, then move them as a group, or cut, copy and paste them — `Ctrl+X` / `C` / `V`, plus buttons on the toolbar, and `Ctrl+A` for everything on the page you're looking at (not all two hundred sheets; nobody has ever meant that). The clipboard survives opening a different document in the same tab, so you can lift a legend off revision A and paste it into revision B. On a mouse or pen, dragging blank page starts the box straight away. On touch there's a **Drag to select** toggle, because scrolling a plan set with one finger is not negotiable — and it switches itself off when you leave the select tool, rather than leaving you with a viewer that mysteriously won't scroll. Moving twelve markups is one undo, not twelve.
- Measurements won't paste onto a page with a different scale, and the viewer says how many it left behind. A measurement is stored as raw geometry and read against its own page's scale, so the identical line means four metres on a 1:100 site plan and twelve feet on a quarter-inch floor plan. Silently changing what a dimension claims, on a set somebody builds from, is worse than refusing.

### Fixed
- **Clicking an inbox card opens the note straight away.** It used to ask the server whether the note still existed *before* opening anything, which is a strange thing for an offline-first app to do about a note already sitting on the device. Tested on a real site over crawling 5G it was up to ten seconds of a card that looked broken — and since that request had no timeout at all, a stalled one could hold the open hostage for considerably longer than that. Now the note opens from the local copy immediately and the server is asked behind it; if the answer comes back "that note is gone" the editor closes itself and says so, and the card stops offering to open it. Self-mentions, assignments and "X accepted your note share" all took the slow path, so all three are fixed. Two of the awaits we removed were doing nothing at all: `getDocWithSync` already returns as soon as IndexedDB is ready rather than waiting for the socket.
- **Photos no longer break the scanner's layout.** A wide landscape shot gave the dialog a horizontal scrollbar; a tall one grew until it shoved the adjustment sliders out of the way. Two separate CSS traps, both worth knowing: a flex item's `min-width` defaults to its own intrinsic width, so `max-width: 100%` was powerless against a 3000px-wide photo; and a percentage `max-height` resolves to nothing when no ancestor has a definite height, which is the case here because the dialog is sized by `max-height`. Previews now fit their frame in both directions, the same way the live camera preview two steps earlier always did.
- **Markup can no longer be dragged off the page and lost.** Anything dropped past an edge was gone in every sense that counts: the page layer clips it, the page panel can't show it, and it never prints, because it sits outside the PDF's media box. Off to the left or right was the cruel one — no scrollbar, no hint, no way to know it had ever existed. Moving now stops at the page edge, a group is trimmed as a unit so it keeps its arrangement, and the same limit applies to arrow-key nudges and to pasting near a margin. Anything already stranded is recoverable: pick it out of the markup list and tap an arrow key, and it lands back on the sheet. Placing a stamp or a text box had clamped to the page since the day it was written; moving one simply never followed the same rule.
- **The app stopped throwing away your open PDF when you came back to it.** Two separate faults wearing one coat. The service worker could claim the page and reload it the moment you returned, because a PDF opened from the Documents view or a search result had no note selected, and the "don't interrupt someone" guard was checking only for an open note editor. And session restore — the thing meant to put you back where you were after Android kills the app — had never worked once since it was written in June: two effects run in declaration order, and the one that saves your place ran first on a cold start, with nothing open, wiping the note the other one was about to read. It now restores the note *and* reopens the document that was on top of it, on the page you were reading, which `pdfViewerPositions` had been faithfully remembering for a viewer that never got reopened.

### Changed
- **Freeman Notes is now licensed under the AGPL-3.0, and it is actually open source this time.** The old "Freeman Notes License 1.0" was a home-made source-available licence, and it was wrong in three ways at once. It wasn't open source by any definition — it restricted what you could use the code *for*, which the Open Source Definition specifically forbids — while the README cheerfully implied otherwise. Its contributor IP clause almost certainly didn't do anything, because copyright doesn't transfer through a paragraph nobody signs. And, best of all, it converted the whole project to the MIT licence "upon a change of ownership", which is a genuinely remarkable way to make something unsellable: the asset would have evaporated at the moment of sale. The AGPL fixes all three. Self-host it for anything, commercial or not, and your notes remain entirely your own business. If you modify it and let other people use your version over a network, share those changes back — that's the only string attached. See [LICENSING.md](LICENSING.md), which explains it without the lawyer voice.
- **Every released version stays AGPL, permanently.** That's the part the old licence was reaching for with its conversion clause and got backwards. If this project is ever sold, abandoned, or steered somewhere you hate, the last AGPL release is yours to fork and carry on. You don't have to trust anybody's good intentions, including ours, and that's rather the point.
- **Contributions now need a one-time [CLA](CLA.md)** signature, which a bot will ask for on your first pull request. You keep the copyright in your work — it's a licence grant, not a hand-over. It exists so a commercial licence can still be offered to companies whose legal departments break out in hives around copyleft, which is only possible if the rights to all of the code are in one place.
- **The Half-Life references have gone.** The fourteen themes named after Valve's locations and characters are all still here with the same colours, renamed for what they actually look like — Terminal Green, Nebula, Cobalt, Ion, Plasma, Cleanroom, Hazard, Gunmetal, Ember, Open Sky and friends — and they now live under Built In instead of their own section. The crowbar watermark is off the login screen, the lambda easter egg nobody ever finished has been removed from the gaming banner, and a handful of code comments have stopped citing a game they were merely admiring. Loving Half-Life is not a licence to borrow its trademarks, and a name you can actually defend is worth more than an in-joke.

## 1.16.0 - 2026-09-21

Some new things you can actually use, and a pile of "how long has THAT been broken".

### Added
- **PDF pages can be named.** Click the label under a page's thumbnail and give it one — "Level 2 — Electrical" beats hunting for page 47 of a plan set. Everyone working on the document sees the same names, live, and they work offline like the rest of the markup. They belong to the *version* you named them on, same as your measurement scales: page 12 of revision B is rarely page 12 of revision A, and carrying names across a re-upload would mislabel pages rather than save you work.
- **Admins can fix a user's name and email** from User Management. People mistype their address when they register and then can't receive anything, and the only fix used to be deleting the account and starting again. Changing an address does not sign anyone out (sessions were never keyed on email), no confirmation email is sent, and duplicates are refused. The server admin's own address can only be changed by the server admin — that one's the way back into your own instance, and an admin fat-fingering it locks you out.
- **Preferences → User now tells you who you're signed in as** — name and email. Read from the local identity cache, so it's still right with no connection.

### Changed
- **The server HUD in About is admin-only now.** Total users, disk and database usage, process memory, uptime — that's operator information, not something a notes app needs to show everyone who opens the About screen. The endpoint enforces it too; hiding the panel alone would have left the numbers one fetch away for anyone with an account. The version and build tag stay visible for everybody, because that's how you tell us what you're running.
- **"Clear notifications" only clears what you can actually see.** It used to sweep up every answered invitation the API returned, which was fine back when they were listed with an Accepted/Declined badge and wrong the moment the bell went pending-only — the button sat there enabled with nothing visibly clearable, quietly dismissing rows you couldn't see. The whole share-invitation dismissal mechanism went with it: a pending invitation is answered, not dismissed.

### Fixed
- **Indented list items never wrapped.** Paste any markdown doc with a sub-list and the text ran straight off the right edge, clipped, with no scrollbar to go get it. Nested lists carried `width: max-content` from back when the editor scrolled sideways; the editor stopped scrolling sideways in a later release and nobody removed it. Long unbroken strings (a URL, a file path) could vanish the same way and now wrap too. Code blocks keep their own horizontal scroll, as intended.
- **Accepting a shared note on a bad connection failed with "signal is aborted without reason".** `navigator.onLine` only knows whether an interface is up, so a throttled connection took the online path, blew the 8-second deadline and threw a raw abort error at someone who had simply tapped Accept. Answering an invitation is never blocked by the network now: it queues exactly like a deliberate offline accept and tells you the note will appear when you're back. Reads keep the short deadline; a button you're waiting on gets 45 seconds, because a slow link that would have worked shouldn't be called a failure.
- **One dead invitation could freeze every queued accept behind it.** The replay loop aborted on any error, so an invitation that had been revoked or already answered elsewhere threw forever and silently blocked everything queued after it. Network errors still stop the loop (order matters); anything the server refuses outright is dropped.
- **The notifications panel showed a raw "Request failed (502)" when the server was down.** A self-hosted instance behind a reverse proxy answers with a gateway error while the browser is perfectly online, and a 502 is not a transport error, so it sailed past both offline checks into a red banner. It also stopped blanking the invitation list on every offline path — telling you confidently that you have no invitations is worse than saying you can't check.
- **Custom Excalidraw libraries did nothing in Docker** — which is to say, in the recommended install. `third-party/` was never copied into the runtime image, so the scan found no directory and silently returned nothing. No error, no log, just a feature that wasn't there. The directory ships now, and CONTRIBUTING documents the bind mount you need to actually drop your own files in.
- **The README's install instructions didn't work.** `npm install` aborts on the Excalidraw peer conflict (it needs `--legacy-peer-deps`), and the Compose postgres service publishes no host port, so the documented local-dev database was unreachable from a dev server running outside Docker. Both fixed, along with `ghcr.io/daxtond/freemannotes:1.3.3` still being the pinned example about thirty releases later.

### Security
- The example env files and a script's preview HTML had a real dev hostname baked in across five places. Replaced with placeholders. Not a credential, but it advertised a personal server in a public repo.

## 1.15.2 - 2026-09-20

The inbox got taken apart and put back together. The short version: the notification bell and the Inbox were quietly two lists of the same events, so being @mentioned once could produce a bell entry, an inbox card, AND a third row inside the bell telling you about the inbox. Three notifications, one thing happening. Now each surface has exactly one job — **the bell is things you owe someone an answer to, the Inbox is the log of what already happened** — and nothing disappears from the log on its own any more.

### Changed
- **The bell only shows pending invitations now.** Accepting or declining is what removes them. An "Accepted" row sitting there afterwards was just duplicating the inbox card the acceptance had already created.
- **Accepting a share no longer deletes the inbox card.** It does the opposite: the card was being *withheld* while the invitation sat unanswered in the bell, and accepting is the moment it becomes yours. A mention card jumps straight to its own chip in the note; a share card opens the note.
- **Nothing is ever auto-removed from the Inbox.** Not on accept, not on revoke, not when someone edits the @mention out of their note, and not when the note is deleted for good — that last one now says "This note is no longer available" and stays put. Your own Clear/archive is the only thing that removes a card. An access change with no record is exactly the thing people come back asking about six months later.
- **Declining, revoking access, and leaving a shared note now leave a record on both sides.** They previously left none at all, which put a hole in the log precisely where "wait, when did I lose access to this?" gets asked. Both people get a card, worded from their own side ("You left" vs "Bob left"), and whoever did it doesn't get an unread badge announcing their own click.
- **Two badges instead of one**, because they mean genuinely different things: the bell (red) is "you owe an answer", the Inbox (accent) is "something happened". They were one number, which is how an @mention managed to count itself twice.
- The bell's "N unread — Open Inbox" row is now a quiet **View all activity** link in the footer, where a pointer to another screen belongs, instead of a fake notification about your notifications.
- **Mentioning yourself no longer sends a push.** You know. You just typed it. You still get the inbox card, because that's the entire point of tagging yourself.

### Fixed
- **Accept & View from an inbox card blanked the entire app** (React error #185). `readLastAccessedAt()` fell back to `new Date().toISOString()` when a note had no stored value — a *different value every call* — and it feeds a `useSyncExternalStore` snapshot, so React re-rendered, re-read, got a newer clock, and looped until the tree unmounted. It only ever bit accounts with enough notes that a render took longer than a millisecond, which is why brand-new test accounts could never reproduce it and real ones failed every time. Falls back to `createdAt`, then `updatedAt`, then nothing. Never the clock.
- **Being @mentioned gave you no bell badge at all.** The pending count deliberately skipped mention-sourced invitations to avoid double-counting back when a mention also dropped an inbox card — once the two surfaces were separated, that exclusion meant the only thing reaching the bell wasn't being counted. Also wired up `onMentionInvitationCreated`, which has existed on the persistence adapter this whole time with nothing listening to it, so the badge now appears when the mention happens rather than whenever something else happened to refresh.
- **@mentions in checklist items produced no inbox card until you closed the note.** The optimistic "you mentioned yourself" hook was only ever threaded into the note body editor, never into checklist rows — despite both using the same editor, and the server having scanned checklist items all along. It read as "checklists don't notify".
- **Clicking a self-mention card deleted it.** Tap the thing to jump to your own mention and the record of it vanished behind you.
- **The @ dropdown asked for permissions when you picked someone with Enter, but not with the mouse** — two selection code paths written separately and drifted apart, only one of which knew that mentioning *yourself* doesn't need you to grant yourself access to your own note. One code path now.
- **Inbox cards weren't in time order.** Optimistic entries were stacked on top of the server list wholesale, so a week-old pending card outranked something from a minute ago.
- **The notifications panel showed a raw "Request failed (502)" when the server was down.** `navigator.onLine` is perfectly happy while your reverse proxy serves gateway errors, and a 502 isn't a transport error, so it sailed past both offline checks into a red banner. It also stopped blanking the invitation list on every offline path — turning "can't check right now" into a confident "you have no invitations" is worse than saying nothing.
- **"Clear notifications" acted on things you couldn't see.** It swept up every answered invitation the API returned, which was fine when those were on screen and wrong once the bell went pending-only — the button sat enabled with nothing visibly clearable and silently dismissed rows invisibly. It now covers only what's actually in front of you.
- `npm run dev` was serving the **production** React build, because `.env` set `NODE_ENV=production` and the dev wrapper handed it to Vite. No component stacks, no hook warnings, and every dev-only diagnostic switched off in the exact mode you want them. This cost about a day on the blank-screen bug above. Removed from `.env`, and the dev wrapper now forces `development` on the Vite child regardless. Schema sync never depended on it.

### Added
- `ActivityTarget.visible` (migration `20260920120000_activity_target_visibility`) — lets an event exist before its recipient is allowed to see it. An @mention that has to create an invitation writes its activity immediately, because that's the only moment we know which chip to scroll to, but holds the card back until the invitation is answered. **Run `npm run db:migrate` after pulling.**

## 1.15.1 - 2026-09-19

A bug-fix pass, mostly things you'd only hit if you actually used the app the way people use apps: sharing notes with real other humans, clearing your browser cache, scrolling through a PDF that happens to have a stamp on it. Nothing here is glamorous. All of it was annoying.

### Fixed
- **Deleting a shared note from the editor put it in the OWNER's trash**, not yours. `trashNote()` writes straight into the note's own Yjs doc, and for a shared alias that doc belongs to whoever shared it with you — so an editor-role collaborator hitting delete quietly trashed the note for everyone, while still showing up as a collaborator on it. The grid's card menu already knew to leave a shared note instead of trashing it; the editor's delete button just never got the memo. Both now go through the same "leave" path, and the menu entry is honest about it: it reads **Leave note**, matches the wording in the Collaborators panel, and asks you to confirm first (you can't get back in without a new invite).
- **Accepting a share from the inbox could flash "You no longer have access to this note"** for a note you very much still had access to. The placements list a note's access is checked against starts empty on every load and catches up a beat later; a stale refresh-failure could also wipe it outright instead of just leaving it stale. Fixed both: a failed refresh no longer nukes what we already knew, and the "you lost access" screen now has to see that for real, continuously, for a second and a half before it says so — long enough to survive a slow connection, short enough that an actual revoke still shows up promptly.
- **Cross-workspace @mentions could switch you into a workspace you don't belong to** and then watch the app decide that workspace "doesn't exist" a moment later (because, correctly, you're not in it) — full-screen "workspace deleted" notice, inbox emptied, reload required. The access-check endpoint now says *why* you have access (real membership vs. a share), and the client only switches workspace for the former.
- **The checklist autocomplete could close your keyboard and scroll the list out from under you.** Accepting a suggestion that matched an already-completed item un-completed that row and deleted the one you were typing in — which unmounted your editor, which dropped focus, which closed the keyboard, which changed the layout, which is where the scroll jump came from. It now hands focus to the revived row in the same gesture instead.
- **Clearing your browser's site data lost your remembered workspace.** The device id that workspace preferences are keyed by lives in localStorage; wipe it and you get a brand-new id with no history, which used to fall back to "whichever workspace sorts first" instead of the one you were actually using. Login and the workspace list now also check which workspace you were last active in on ANY of your devices before giving up and guessing.
- **Attachment browser modals (images, links, documents, drawings) let the note grid scroll behind them.** `useBodyScrollLock` only ever stopped scrolling reaching all the way to `<body>`; a touch gesture that starts inside the modal's own list — especially in list view, or a view shorter than the modal — was never touching body in the first place, so it kept going. Every scrollable surface in these modals now stops the buck itself.
- **The same modals had an uncovered strip between the modal's header and the panel's own section header**, letting note cards peek through underneath, and the section label ("Links", "Documents", "Images") was printed twice — once by the modal, once by the panel. Both fixed; the panel now knows when it's rendering inside the browser modal and skips its own redundant label.
- **On touch, the PDF markup select tool grabbed an element the instant you touched it**, which meant trying to scroll past a stamp or symbol dragged it around instead. A touch on something not already selected now selects it and lets the page scroll like normal; dragging it needs a second touch, same as reaching for its resize handles already required. Comment pins are the exception — those still open on the first tap.
- Opening the PDF markup tools for the first time landed on the pen. It's the select tool now.

### Changed
- **Note banners are per-user again**, like note colors already were. Picking a banner used to write into the note's shared metadata, so changing it on a note you collaborate on changed it for everyone. A note's existing shared banner is still what everyone sees until you personally pick something else — nothing disappears, it just stops being everyone's problem when one person redecorates.
- **Symbols placed in PDF markup got a rotate handle.** Select one and a handle appears above it — drag it around like a clock hand and it snaps to the same quarter turns the toolbar's rotate button already does, just without having to go find the button.

## 1.15.0 - 2026-09-15

Documents grew up. 1.14.1 could open a PDF; this one lets a crew mark up a plan set together, measure off it, and send it back out. It also turns out "open a 60 MB plan set on a phone" is an entire genre of bug all by itself, so there's a healthy Fixed section too.

**If you self-host:** a database migration runs automatically on startup (markup storage). Two new optional settings: `GOTENBERG_URL` turns office files into PDFs (see the README), and `DOCUMENT_UPLOAD_MAX_MB` sets the largest document upload (default 100, was a hard-coded 40). If you raise the limit, raise your reverse proxy's too. Cloudflare's free plan stops at 100 MB no matter what we tell it.

### Added
- **PDF markup.** Tap Markup in the viewer and draw right on the page: pen, highlighter, eraser, lines, arrows, boxes, ellipses, text, revision clouds (rectangle or freehand), callouts with a leader, move markers, and stamps: Approved, Revise & Resubmit, Void and friends, plus RFI with a number you type (your RFI system hands out numbers, not us). Select moves, resizes, rotates and nudges, undo/redo work, and desktop gets a shortcut letter for every tool. One finger draws, two fingers still pinch, and once you've used a stylus your palm stops counting as a pen.
- **A symbol library:** 89 electrical, plumbing, HVAC, IT, fire and general symbols, with search and recently used. Symbol ids are stored in the markup, so none of them will ever be renamed or removed.
- **Comment pins and a Comments panel.** Numbered pins that stay the same size at any zoom, replies, open/resolved, and a panel listing every comment on the set with filters, search and jump-to-page. An All markup tab lists everything else by page. Comment numbers are never reused, so "comment 4" still means comment 4 after someone deletes comment 3.
- **Markup syncs between devices and collaborators** through the server. Offline changes merge when you reconnect and upload in the background, and a small indicator says whether you're synced, waiting or offline. Editors mark up; viewers can look and read but not touch. If two people offline both post "comment #5", the newer one quietly takes the next free number once they sync.
- **Measuring.** Give each sheet a scale (a standard architectural, engineering or metric one, or calibrate by drawing over a dimension you know and typing its real length), then measure lengths, paths and areas in feet and inches, millimetres or metres. The calibration line stays on the page with crosshair ends you can drag until it sits exactly on the scale bar. No scale yet? You still get the size on the paper, labelled "no scale".
- **Download with markup, and sharing from the viewer.** Download the PDF with every markup drawn in (plus a comment summary page), or send the original or the marked-up copy straight to email, WhatsApp and friends through the phone's own share sheet. It's all built on the device, so it works offline.
- **The rest of the PDF viewer:** pinch and double-tap zoom, a page panel with thumbnails, search inside the PDF (Ctrl+F on desktop), keyboard navigation, it reopens where you left off, and desktop can grab the page and drag it around.
- **Zoom much further into big sheets.** The zoom limit now follows the sheet (up to 64×), and past the point where a page's canvas would go soft, the part you're looking at gets redrawn sharp.
- **Every document is kept on every device**, so plans open with no signal on a job site. Preferences → Storage shows how much space they take, can keep only the ones you've opened, and clears them.
- **Office files open as PDFs** when the server has Gotenberg set up (optional, like Redis), markup included. Without it they open as a plain text view. Preferences → Storage shows whether the converter is reachable.
- **Real first-page thumbnails** for PDFs and converted office files, including everything uploaded before this release.

### Changed
- **The document upload limit is a setting** (`DOCUMENT_UPLOAD_MAX_MB`, default 100 MB) instead of a hard-coded 40 MB. The upload timeout also grows with the file now; a flat 90 seconds used to cut big prints off halfway on a slow connection, and the queue then started them over from zero. Forever.
- **Big uploads no longer stall the server.** Uploads stream straight to disk instead of sitting in memory (a 250 MB plan set used to be 250 MB of RAM, twice over for a moment), and reading a document's text happens in a worker thread. Before, one person uploading a big print froze sync for everybody while pdf.js chewed through it. After: a 32 MB, 2,000-page PDF went in with the server's slowest reply at 86 ms.
- **Signing out clears downloaded documents, photos, link previews and markup** from the device, and warns first if uploads or markup haven't reached the server yet. Photos and previews were never cleared before, which on a shared phone was not great.
- The welcome note has a Documents & PDF Markup section.

### Fixed
- **Notes and markup could take 30 seconds to sync after connecting.** The server finished its access checks before it started listening to the socket, so the client's first sync message fell on the floor and nothing arrived until the next resync. Messages are now held until the room has loaded, then replayed. (Replaying them the moment the connection attached wasn't enough: the client got an empty "synced" doc before the saved one had loaded. Ask us how we know.)
- **Pinch-zooming a PDF blanked the page when you let go**, then redrew it from nothing, slower the busier the sheet. For one render the new zoom got paired with the old scroll position, so the page under your fingers counted as off screen and lost its canvas. Every zoom also threw away the page's parsed drawing, so each redraw re-read every line of the plan first. Both fixed: the page stays up, briefly soft, and sharpens sooner.
- **Android Back sometimes closed the whole app from the PDF viewer.** We were adding history entries from inside the Back handler, and Chrome quietly skips entries added without a tap. Now each open layer gets one entry when it opens.
- **Comment pins showed through the comments panel** on phones.
- **The phone PDF header was squished.** The page count and zoom now live in a small floating pill.
- **Read-only viewers couldn't use the attachments flyout** on desktop.
- **The first tap on a PDF was ignored**, the attachments chip on a card missed the first document, and opening the page panel closed the editor.

## 1.14.1 - 2026-09-13

A "patch" release in the same way a moving truck is a "bag". The headline is the first real slice of Documents — the third attempt at that feature, and the first one where markup isn't secretly trapped on a single device — plus a security hole we'd have been embarrassed to still have at beta, plus a pile of fixes we tripped over on the way.

**If you self-host behind Cloudflare or another caching proxy, purge its cache after upgrading** (see Changed). A database migration also runs automatically on startup.

### Added
- **Documents.** Notes get a fourth attachments tab for PDFs, Word/Excel/PowerPoint, OpenDocument, RTF, TXT, CSV and Markdown (up to 40 MB each). Upload, download and delete all work offline and sync when you're back — including deleting the *last* document on a note, which the old store would never have told your other devices about, because it treated "the server says zero documents" as "the server must be having a moment." Documents also show up in the note card's attachment chip (with their own browser window) and there's an "Add Document" entry in the more-menu (not on drawings).
- **A PDF viewer.** Tap a PDF to scroll through it full-screen with a page counter and download button. Only the pages near the screen get drawn and far-away pages hand their memory back, so a 114-page inspection guide scrolls fine on a phone. It opens from the copy already on your device, so it works offline. Pinch-to-zoom is next; for now it's scroll-only.
- **Versions under the hood.** Every document is now a document plus a list of versions, so "replace with a newer copy" (coming later) will be one item with history instead of ten slightly different blueprints floating around. The migration turns any existing document into version 1 before dropping the old columns, so nothing is lost. Office files also get fields for a server-made PDF copy, for a converter that doesn't exist yet.
- **Search finds notes by the text inside their documents**, and that keeps working after moving a note to another workspace.
- **Card/list toggle for Images, Drawings and Documents**, same as Links already had, remembered per device. Each keeps the look it had until you tap it.
- **The attachments sheet's tabs now scroll sideways** instead of chopping their labels in half, and slide the active tab into view as you swipe between them.

### Changed
- **Uploaded files are no longer public.** Until now, anyone with a photo or document URL could download it — no login, and a `public` cache header so Cloudflare could helpfully keep copies too. Photos and documents now require access to the note they belong to, avatars require a login, everything is `private`, and every refusal is a plain 404 so nobody can even probe for which files exist. URLs didn't change, so nothing on your devices needs migrating. Contributor avatars show initials to logged-out visitors.
- **Logging out now clears cached photos and API responses** from the device, so the next person on a shared phone can't open the app offline and see the previous user's pictures.
- Removed the third-party document viewer package and its device-only markup storage (plus the database table nothing ever read or wrote). The code that was called "documents" but actually handled drawings is now called drawings. Nothing you can see changed there.

### Fixed
- **PDF text extraction had been silently broken for every PDF, forever.** `pdf-parse` 2.x replaced its function with a class, the old call threw on every single file, and the fallback (LibreOffice, which isn't installed) swallowed the error and returned "no text." No page counts, no searchable text, not one log line. Fixed, and a failed extraction now records its actual error instead of pretending the PDF was blank.
- **Chip dropdowns ignored banner colors.** A banner-only card paints itself with colors sampled from its banner, but its collection/label, collaborator and attachment dropdowns opened in plain theme colors. They now read the colors the card is actually showing.
- **List view's compact ↔ detailed animation died once a column held 30 notes**, and switching views lost your place. Past 30 notes the list only renders rows near the screen, and the animation code just… didn't run in that mode. Separately, the "keep your place" code waited two frames and then chased the top note while it was still mid-animation, so it landed somewhere else entirely. Now your top note is put back exactly where it was before the screen repaints, and every row animates from where it was on screen, at any note count.
- **List view's "don't scroll the page when a row changes size" setting did nothing** — the exact same wrong-place-for-the-option mistake the grid had in 1.13.2. We apparently needed to make it twice.
- **The more-menu ran off the bottom of short phones.** It now fits the screen and its list scrolls.
- **The "is the full photo already cached?" check never said yes**, because it looked for a cache name that stopped existing several versions ago. Fixed, and deliberately limited to the photo viewer — fixing it everywhere would have swapped every grid thumbnail for a 2560px original the moment it was cached.

## 1.14.0 - 2026-09-13

A grab bag today: a notification fix, a genuinely new feature (with a correction mid-flight, courtesy of good testing), and a PWA bug that's been quietly refreshing the app out from under people.

### Added
- **URLs typed or pasted into a note now become real hyperlinks and preview cards on their own**, without touching "Add URL preview." This runs once, when the note is closed (or a new note is saved), not while you're typing — rewriting a document's rich content live, possibly while someone else is editing the same note, is exactly the kind of thing that goes wrong in a CRDT editor. It also catches a link however it got there — typed as a bare URL, pasted, or turned into a link by hand via the toolbar — since only checking for unlinked text would've missed a manually-linked "Google" pointing at google.com entirely.
- **A "Clean up" button in the Links tab** removes preview cards whose link no longer exists anywhere in the note — deleted text, or a link manually un-linked but left in place. It does *not* touch a preview you added yourself through "+ URL Preview" with no backing text — those aren't "orphaned," that's the entire point of adding one by hand, and we came very close to shipping a version that would have quietly deleted them. Holding the button down explains what it does instead of running it.
- **A card/list view toggle** in the Links tab, remembered per device (not per note, not synced) for anyone with enough links that scanning a list beats scanning a grid of cards.
- **Reminder dates now say "Yesterday" / "Today" / "Tomorrow"** instead of a hard date, everywhere a reminder shows one — the note card badge, Inbox cards, and the push/email text itself. Anything further out still shows a real date. The server has no idea which timezone any given user is actually in (nothing in this app tracks that per person), so push/email text uses the same instance-wide timezone the REST API already assumes elsewhere.

### Fixed
- **The Android notification header showed what looked like two copies of the app icon.** The small icon Android draws next to the notification title is supposed to be a plain white silhouette that the OS tints itself — ours was a full-color copy of the exact same logo already showing as the large icon, so Android drew the logo twice. Regenerated as a proper silhouette (`scripts/generate-notification-badge.mjs`). The line of text next to it (app name, site address, timestamp) is Android's own notification chrome and isn't something any app, native or web, can remove.
- **The app occasionally reloaded itself out of nowhere shortly after opening it.** There's a real, careful mechanism in here already guarding against a disruptive reload — never while a note editor is open, never while the tab is hidden, only after 90 seconds with no tap or keystroke. The hole: opening the app resets that 90-second clock, but the update check that follows is a background network request, so if you then just sit and read for a bit, those 90 seconds run out mid-glance and it reloads right then. There's already a proper "update available" banner with its own Apply/Dismiss buttons built for this — it just wasn't the only path. Now it is: nothing reloads the page on its own anymore, ever. It only happens when you tap Apply.

## 1.13.4 - 2026-09-13

The mount trace from 1.13.3 did exactly what it was built for: one recording, and the wrong number named itself.

### Fixed
- **A collapsed checklist no longer paints 33px too tall every time it scrolls back into view.** On mount, the card doesn't know yet which of its rows wrap, so its first render assumes every row is one line and renders *all* of them — "Beta Test Bugs" put all 9 rows into a 516px body, clipped out of sight. The card measured that body right away. The very next render knew the real line counts and dropped to 3 rows, a 205px body — but nothing measured it again until the next animation frame, about 100ms later. So the first frame you actually saw sized the body as `min(estimate 220, stale measurement 498)` = 220 instead of the real 187, painted the card at 365px, then snapped to 332px and dragged all fifteen cards below it along for the ride. The card now re-measures, before the browser paints, whenever the set of visible rows changes, so the first frame is already the right height. It only ever hit collapsed cards because only the collapsed height formula takes that `min()` — which is precisely the clue that made this quick to find.
- Unlike the two earlier attempts at this exact card (both reverted), this stays entirely inside the card and doesn't touch how the grid measures anything. It also can't loop: which rows are visible depends on the header, chips and completed-row heights, never on the body measurement it refreshes.

## 1.13.3 - 2026-09-13

A diagnostics-only release, and we're not even a little bit sorry about it.

1.13.2 killed the loop — the page no longer jumps and the right column holds perfectly still. What's left is a single 33px nudge in the left column each time "Beta Test Bugs" scrolls back into view: it lays out at 333px, paints at 365px, then settles at 332px a couple of frames later, with its header, chips, body and completed section all *identical* at 365 and 332. It only happens with completed items collapsed, which points squarely at the collapsed-checklist height formula. Two earlier fixes for this exact card went in blind and both got reverted, so this time we're making it confess first.

### Added
- **A mount trace in the scroll recorder (`?scrollDiag=1`).** For every checklist card whose height changes, the report now prints its last two mounts, one row per React commit in the first 1.5 seconds: every term the collapsed height formula was fed (header, meta, preview, paddings, completed-row base, and the body term with both its line-count estimate and its measured value) side by side with what the DOM actually laid out, plus the line budget and how many rows had their wrapped line count measured yet. Whichever term changes between the 365 row and the 332 row is the bug. Documented in CONTRIBUTING.

## 1.13.2 - 2026-09-13

The scroll recorder from 1.13.1 earned its keep on its very first production run.

### Fixed
- **Both columns bouncing up and down while you sat still.** The virtualizer has a setting that stops it scrolling the page whenever a card *above* you changes size, and we'd turned it off ages ago. Except we passed it in the options object, and virtual-core only ever reads it off the virtualizer instance — so it was silently ignored the entire time, and the TypeScript error saying exactly that sat in our "known baseline errors" pile like a smoke alarm we'd pulled the battery out of. The recording showed the rest: one checklist ("Beta Test Bugs") at the top edge of the left column's loaded window settled 365→332px, the virtualizer scrolled the *whole page* 33px to compensate (the page is shared, so the right column went along for the ride), that pushed the card out of the window, it remounted at the wrong height again, and round we went about five times a second. The setting now actually applies.

### Changed
- The recorder's `estimate-mismatch` cause is now `spacer-mismatch`. In that recording nothing had been guessed — the card simply came back at a different height than when it left — and the old name sent us looking in the wrong place.

### Known issue
- Checklist cards still don't mount at their final height (they settle through a couple of sizes over the first few frames). With the page no longer being scrolled around, that should now be a one-off nudge instead of a loop, but it's the next thing on the list.

## 1.13.1 - 2026-09-13

Half fix, half flashlight. The drag-and-drop swap from 1.13.0 was wrong in a way that was obvious the moment someone actually used it, and the scroll oscillation we declared dead in that same release turned out to only be mostly dead — so this one ships a proper recorder to catch it in the act on production.

### Fixed
- **Dropping a card into another column no longer shuffles cards you never touched.** The drag preview was already doing the right thing: the destination column slides down to open a slot, the source column slides up to close the gap. Then the drop threw that away and committed a *swap* instead — whoever had been sitting in your drop slot got sent back to your card's old spot in the other column, and the source column slid back down to make room for it. So the preview showed the correct layout for a split second and the drop undid it. We now commit exactly what the preview showed. The only thing round-robin can't represent is one column holding an extra note, so a single note from the **bottom** of the fuller column moves to the bottom of the shorter one, and the usual height balancing (also bottom-only) takes it from there. Yes, this reverses the "drag now swaps" line in 1.13.0. That line was confidently wrong.
- Dropping a card at the very bottom of a column sticks — the rebalance takes the note above it instead of quietly sending your card straight back.
- Same-column drags now land exactly where the preview put them too, instead of trading places with whatever was at the destination.

### Added
- **A grid scroll recorder (`?scrollDiag=1`).** Start it, scroll through the twitchy part, stop, paste. Every frame it samples every mounted card's position and height inside its column plus the virtualizer's spacer padding, and it's told directly whenever a height is committed, a card is placed on a guessed height, or the columns are recomputed. Every frame where cards move gets a cause: a card above resized, the virtualizer's guess didn't match a card that just mounted, the spacer changed on its own, a card jumped column, or — tellingly — nothing visible at all. When a card's height changes it also diffs the card's parts (banner loaded or still loading, chips, body, checklist items shown, completed items expanded or collapsed, URL previews, media grid, images loaded), so the report says *"604→368: completed EXPANDED→collapsed"* instead of just *"604→368"*. This exists because the card causing the shifting is almost never the one you can see moving. Documented in CONTRIBUTING.

## 1.13.0 - 2026-09-13

The note cards finally hold still while you scroll. This is the original bug — the one that kicked off the whole grid saga weeks ago — and it turned out to be three unrelated problems wearing a trenchcoat, none of which was the one we'd spent the most time on.

### Fixed
- **Cards no longer shift and oscillate while scrolling.** The grid kept a map of every card's real measured height, and the *packer* used it — but the **virtualizer**, which is what actually decides each column's total height and every card's scroll offset, was handed a generic estimate instead, even for cards whose true height we already knew. So it laid the columns out from guesses, and then every card that scrolled into view reported its real size and shoved everything below it. One lookup consulted the measurements, the other didn't, and they'd been sitting eight lines apart this whole time. Worth being honest about how we got here: 1.12.0 fixed how a card *computes* its height and an earlier attempt fixed what a card *starts* from, and neither made the slightest difference, because neither touched what the virtualizer was actually told.
- **One note could make the entire grid lurch.** A card preview rendered **every block in the note** and then let CSS clip it — so a note with a few thousand lines built a few thousand DOM nodes for a preview that shows about twenty, and because virtualization remounts cards as you scroll, it paid that cost again every single time the card drifted back into view. Capped at 120 blocks, which still overfills the tallest possible card about twice over. This also quietly explains a "why is dev slow but production fine" mystery we'd blamed on the GPU, then antivirus, then the dev build: it was one note, and it only existed in the dev database.
- **The checklist progress orb fired its whole pulse animation just from opening a note.** The bar's *travel* was already suppressed while a note settles in — but the orb's flash and its two staggered ring pulses are CSS keyframes, and CSS animations run whenever an element mounts. Opening a checklist note mounted the orb and set all three off. Now they stay off until an actual check or uncheck.
- **Preferences → Appearance flashed your previous pane before snapping back to Theme.** The modal renders nothing while closed rather than unmounting, so it remembers the last pane you were on; reopening painted that stale pane and only *then* ran the reset. Moved the reset to before the browser paints. Same bug's evil twin also fixed: changing the theme while sitting on the Language or Display pane used to drag you back to Theme mid-edit.

### Changed
- **Column balancing rebuilt as two layers.** The canonical layer deals notes round-robin, so the same notes appear in the same reading order whether you're on a two-column phone or a six-column desktop. The display layer then rebalances *only the bottom of the grid*, migrating the lowest note of the tallest column to the shortest. Cards above that never move — the note you know is "left column, partway down" stays exactly there. The previous balancer could only shift the boundary *between* columns, which re-deals the entire tail and, with tall cards, was too blunt to even them out at all, so it gave up and left the gaps you could see.
- **Dragging a card in grid view now swaps it with the card at the destination**, rather than inserting it and pushing everything along. That's not a stylistic preference: a note's column is determined by its position in the canonical order, so an insertion shifts every position in between and sends all of those notes hopping between columns — the exact "it shuffles a whole bunch of unrelated notes" behaviour we'd specifically set out to avoid. Trading two positions moves precisely two notes. Dropping past the end of a shorter column, or onto the other side of the pinned/unpinned divide, still inserts — swapping across that divide would silently change whether a note is pinned.

## 1.12.0 - 2026-09-12

We stopped patching the note grid and went back to the last version that was actually right.

Short version: 1.10.0 gave the note card's height/layout code a full audit. That audit destabilized it, and 1.10.0 → 1.11.2 was us chasing the fallout one symptom at a time, each fix landing slightly differently than the last. So we rolled the grid back to **1.9.0** — the last release whose cards genuinely looked correct — kept every non-grid improvement made since, and then fixed the real bugs properly. With measurements this time, not screenshots.

### Changed
- **The note grid is back to its 1.9.0 behavior.** Only the grid: every non-grid fix from 1.9.1 through 1.11.2 is untouched (shared-note trash and the restore-permission guard, the checklist "remove completed"/reactivate-duplicate work, the progress-bar animate-on-open fix, the note-color-aware URL previews, the offline and reminder fixes, the Docker scripts, the `?forceVirtualization=1` flag, and the 3-dot menu's touch-padding fix). It turned out the grid had barely moved since 1.9.0 in the first place — the packing algorithm and the whole drag-and-drop manager were still byte-for-byte identical to it. Essentially all the damage lived in one release's worth of card-height changes, which is why this ended up being surgery rather than a rewrite.
- **The height-cache invalidation from 1.11.0 stays.** Tagging cached card heights with the app version is genuinely useful and had nothing to do with the layout mess, so it survived the rollback.

### Added
- **A note-card height diagnostic (`?cardDiag=1`).** Every term that decides a checklist card's height, what was computed, what actually rendered, and exactly how many pixels are being clipped off which element — captured into a copyable report. This exists because we spent days trying to read layout bugs off screenshots, which cannot tell you whether a card is short because the formula under-reserved, because a measurement was stale, or because something overrode the height. Those three have completely different fixes. It found every bug below in one pass, including one we'd have never guessed. Documented in CONTRIBUTING.
- The diagnostic also grades clipping honestly: a few pixels shaved off a row's own padding is invisible and gets reported as cosmetic, separately from clipping that actually removes something you can see. The first version of it flagged any overlap at all, which made all eight checklist cards look broken at every font size and buried the two that really were.

### Fixed
- **The 3-dot menu is anchored to a row instead of floating in the card's corner.** It was absolutely positioned at the bottom-right, with a padding hack bolted onto whichever element happened to be last, so it drifted across all sixteen card variations — below the URL preview on some cards, near the completed-items row on others, never quite aligned to anything. It now lives *in* the "N completed items" row on checklist cards and on a slim action row everywhere else, so it stays put when you expand or collapse completed items, and short cards no longer reserve a dead band at the bottom for it.
- **Checklist cards clipped their completed-items row and URL previews right off the bottom of the card.** Four separate causes, all of which had to go:
  - The collapsed height was clamped with `Math.min(maxCardHeight, …)` *after* the item count had already been trimmed to fit that same budget. Chrome and the completed row can't shrink, so clamping didn't make them smaller — it just pushed them outside the card's own `overflow: hidden`. The cap does its job at the item-count budget; it doesn't get a second bite.
  - The checklist row pitch was read from the DOM once, in a memo with an empty dependency array, and then never recomputed. Change the text size and every row physically grew while that number stayed frozen at whatever scale the card happened to mount at — so the budget thought more rows fit than really did *and* under-reserved the height. It's a real prop now.
  - That same pitch was floored at 18px, but a row can't be shorter than the checkbox plus the gap between rows — and the checkbox is 20px on desktop, 18px on touch, and doesn't scale with the font at all. At 60% text on desktop that under-reserved about 5px per row, which on a nine-item card was enough to push the entire completed-items row out of view.
  - Row cost was bucketed 1/2/3 from two booleans, where "3" meant *being truncated* rather than *three lines tall*. A row that wrapped to exactly three lines was therefore billed as two, losing a full line of reserved height per wrapping row at large text sizes.
- **Every checklist card was short by exactly 5px, on every device, at every text size.** The card header carries `margin: -1px -1px 6px -1px` — a net five pixels of real layout space — and the height budget measured it with `offsetHeight`, which excludes margins. Five pixels doesn't sound like much, and on most cards it just quietly ate the completed row's bottom padding where nobody could see it. On cards with a URL preview it clipped the preview instead. This is the one we'd never have found by looking; the diagnostic reported an unexplained ~5px on all 26 cards at once and the margin was the only thing that fit.

## 1.11.2 - 2026-09-07

Reverts 1.11.1's grid fix, which was worse than the problem it solved. Same-day rollback.

### Fixed
- **Rolled back the "settle gate" from 1.11.1.** The idea was to stop reporting a card's height to the layout until it stopped changing, to starve the oscillation of the rapid updates feeding it. It worked on paper and broke virtualization in practice: deferring each card's measurement meant the virtualizer never had real sizes to lay out with, so columns rendered at estimated heights and only crept toward correct after scrolling the whole grid top-to-bottom several times — and drag-and-drop, which reads those same measurements, fell apart completely (invisible drag ghost, every column jumping to the wrong height the instant a card was picked up, and not recovering after drop). You can't quietly withhold measurements from a measurement-driven layout engine; that was the wrong layer to touch. Back to 1.11.0's grid behavior now.
- The upside kept from 1.11.1: the `?forceVirtualization=1` dev flag and the local Docker run scripts are unaffected and stay — those are what let us catch this class of bug in the first place.

### Known Issues
- The note-grid oscillation described in 1.11.1 (cards shifting while scrolling on a large, virtualized grid, and settling into an up-and-down "dance" at the wrong stopping point) is unfixed again, deliberately, after the 1.11.1 attempt made things worse. The root cause is understood — checklist cards render ~230px too tall for ~90ms on every mount, then correct, and virtualization remounting turns that transient into a loop — but the fix has to stabilize the card's own render, not gate the grid's measurements. That's the next attempt. A broken drag is not a trade worth making for a cosmetic settling issue on big grids.

## 1.11.1 - 2026-09-07

The note grid oscillation, finally cornered with data instead of theories. On a production-sized grid (dev never had enough notes to trigger it), cards in both columns would drift up and down while scrolling, and if you stopped at just the wrong spot they'd settle into a rapid, hypnotic up-and-down *dance* that only stopped when it felt like it. This one took building actual tooling to see, and one wrong turn we backed out of first.

### Fixed
- **Cards shifting during scroll, and the stop-and-it-oscillates dance, are gone.** We instrumented a real production grid card-by-card, and the culprit was unambiguous: of 43 cards, exactly 3 were unstable, and all 3 were checklist cards. Every other card type — text, drawings, image-only, even checklists carrying a banner + image + link preview + chips — measured one rock-solid height and just rode the shove. A checklist card renders ~230px too tall for about 90ms on every mount, then corrects to its real height; on its own that's a one-frame blip nobody would notice. But once a grid is big enough to virtualize (mount/unmount cards as you scroll — only production had the note count for it), that card keeps getting remounted every time it passes the edge of the render window, and each remount restarts the tall-then-correct cycle. Since a single card's height change re-renders the entire grid, one checklist card stuck in that loop shoves *every* card in *both* columns, ~10 times a second, until the timing happens to line up and it stops. Fixed by refusing to report a card's height to the layout until it's held steady for a beat (a settle gate), seeded from the height the grid already expects — so a card that remounts at its known height matches instantly and its transient never reaches the layout at all. The 40 stable cards wait on nothing; only a genuine, sustained height change ever pays the small delay.
- Honesty, because this changelog does that: the first swing at this made it *worse* and got reverted the same day. The theory — force the checklist's own correction to happen synchronously before paint — was reasonable and completely wrong; it fed a measurement back into the thing that produced the measurement and turned a shrink into an ever-growing item count. The fix that stuck came from instrumenting production and letting the data name the culprit, instead of reasoning about which knob felt right.

### Added
- **A `?forceVirtualization=1` dev switch.** The whole reason this bug hid for so long: the grid only virtualizes once a column crosses ~20 notes, and a dev database rarely has that many — so the entire subsystem where this lived never even ran in testing. This flag drops the threshold so a dozen notes reproduce production behavior on demand. Runtime-only and opt-in per browser, so it's inert for anyone who doesn't set it. Documented in CONTRIBUTING.
- **Scripts to run the app in Docker against an existing Postgres/Redis** (`scripts/run-docker.ps1`, `scripts/run-docker.sh`, `docker-compose.local.yml`) — one command builds the current code into a container and points it at a database you already have (e.g. your real one), instead of typing a wall of `docker run -e ...`. This is how production data got reproduced locally to catch the bug above.

### Changed
- Documented what `NODE_ENV` actually does here — narrower than you'd think: it gates some dev-only logging and a schema-sync fallback that committed migrations already override, and the browser bundle bakes its own value at build time regardless of the runtime variable. Written up in CONTRIBUTING and the Unraid template so nobody goes chasing it as the source of a dev-vs-prod difference again. It was not the source of this one.

## 1.11.0 - 2026-09-06

Same-day follow-up to 1.10.0: a production-only report ("cards resize when reopening the app, and shift constantly while scrolling") that never showed up in testing, because testing resets its database often and production doesn't. Turned out to be exactly the kind of bug that hides from you on purpose.

### Fixed
- **A production account with a long note history could see cards resize on reopen and visibly shift around while scrolling fast — completely absent on a database that gets reset regularly, which is the only reason this took this long to notice.** Two separate local caches feed a card's height before it's ever measured for real, and the existing "Remeasure all card heights" dev-tools button only ever cleared one of them. The other — a per-workspace/view/device snapshot that also stores card height — was never touched by that button, so it just kept quietly reseeding whatever number it last saved, sometimes from months and several releases ago, no matter how many times you clicked "fix this." Neither cache had any idea a new release could be the reason a cached number was wrong; only a viewport or preference change ever invalidated anything. Both now carry the app's own version, so shipping a release invalidates every previously-cached height for everyone automatically — not just the one account that happens to click a button. Also fixed the button itself, since it's still there and should actually work now.
- Nearly went a much worse route on this one: the initial theory was "reset the production database." It wasn't a database problem — it was sitting entirely in the browser's own local storage, and wiping the database would have thrown away real content for a bug that lives nowhere near it.

## 1.10.0 - 2026-09-06

The note card height/layout thread from 1.9.1's Known Issues finally got the full audit it needed instead of another patch on top of a patch — both open issues from that list are closed out below. Also: shared notes can finally be thrown in the trash like a normal person would expect, checklists can clear their own completed-item graveyard in one click, and a few animations that were technically firing exactly as coded were, once again, doing something nobody asked for.

### Added
- **A "Move to trash" option for notes someone shared with you.** Previously the only way to get rid of a note shared to you was to open it, dig into the Collaborators modal, and hit "Leave Note" — a completely undiscoverable path unless you already knew "leaving" was the mechanism. It's now a normal menu entry, right where you'd look for it, and does the exact same thing under the hood (same real-time sync to everyone else) — you just don't need to know that. Works for view-only shares too, which is more than the old modal-only path could say: that one was accidentally locked to editors only.
- **"Remove completed items"** in the checklist menu — one click empties out the completed section instead of hand-deleting a hundred checked-off grocery items one at a time.
- **Checking off (or autocompleting into) an item that matches an already-completed one now reactivates the old one instead of making a duplicate.** Buy apples every week? You get one "apples," not fourteen stacked in the completed section forever. Reactivates whichever completed match was checked off most recently if there's more than one, so it doesn't have to guess; anything the completed item was carrying — sub-items, a count, formatting — survives, since we're waking the original back up, not deleting it and typing a fresh one.

### Fixed
- **Closes out 1.9.1's "3-dot menu overshot" known issue.** The corner menu icon on checklist cards without a preview was never going to line up right as long as it was a reserved empty band below the row it's supposed to share a centerline with — centering a glyph in dead space below a row is not the same thing as centering it on that row, no matter how many times you nudge the number. Rebuilt it as an actual flex sibling of the toggle row so it shares the row's real height by construction, then went back and fixed the *other* menu icon (text/drawing cards) to line up with it by matching the same right-edge inset instead of eyeballing a center point — turns out matching an edge holds regardless of glyph width; matching a "center" never quite does.
- **Closes out 1.9.1's "cards render taller than they should, then shrink" known issue, at least for checklists and drawings** (the two card types that actually had this). Checklist cards used to guess their own header/rail height using a fake placeholder card width because the real one wasn't known yet at render time — now it is, threaded down from the grid's own column math, so the first paint is correct instead of correct-a-frame-later. Native drawing card previews had the same disease for a different reason: the skeleton and the real thumbnail were sized by two genuinely different mechanisms (a fixed minimum vs. the image's real aspect ratio), which is exactly why they never quite matched up — each drawing's real aspect ratio is now captured the moment its thumbnail is generated and reserved up front, so there's nothing left to correct.
- **Checklist cards with a URL preview could still, on rare occasion, cascade through several visible resizes right after a cold page load** — item count would shift (6 active + "3 more" would become 7 + "2 more"), the preview would get shoved around, the corner menu icon would end up somewhere else entirely. Root cause: the item-count budget was reading the *live* rendered height of the link preview, and that preview's real content (title, description) can keep arriving for several seconds after the note first loads while it hydrates over the network. Every time real data landed, the budget recalculated, and recalculating the budget can change how many items fit. It now budgets off a fixed worst-case number derived from the preview's own CSS clamp instead of whatever the network happened to deliver by that render — the number literally cannot be exceeded by real content, so there's nothing left to react to mid-hydration.
- **Collapsed checklist cards could clip the completed-items row behind the corner menu's hover-reveal dock**, at certain combinations of text size and card-height preference. Took real on-device DevTools measurements (thank you for those) to actually nail this one instead of guessing at another number — turned out the card's own "never clip, grow past the height cap if you truly have to" safety net only ever protected the empty-chrome case, not the case where the real, already-decided-on item count needed a few more pixels than the estimate assumed it would. It clipped instead of growing, silently, right where the dock est real estate lives. Now honors the actual content it committed to rendering, not just the bare minimum.
- **A shared note could show up in your own Trash if the *owner* trashed it — and you could then hit Restore on it**, un-trashing someone else's note without them doing anything. Trash state lives on the same shared document both of you are looking at, so this was always going to sync across; the fix isn't in the sync, it's that we found the one action here that was never actually yours to take and turned it off. Leaving still works, restoring someone else's note doesn't.
- **The checklist progress bar animated its "N of X completed" fill every single time a note was opened**, not just when something was actually checked or unchecked. It has no way to tell "this note's data is still settling in from local storage" apart from "a checkbox just got clicked" — both look identical from where the bar is standing, a completed-count change between renders. Now anything that happens in the first moment after a note opens gets treated as settling in, not a real toggle, and just snaps into place instead of playing the whole animation like you just checked off a dozen items you didn't touch.
- **A URL preview on a note colored "white" (or several other light colors) rendered as a barely-legible grey chip with pale grey text.** The link-preview component never got wired to the per-note color system at all — it was hardcoding this app's own dark-theme surface/text colors regardless of what color the actual card was, which happened to look fine by accident on darker note colors and fell apart completely on light ones. Now follows the note's own resolved color scheme, the same one the rest of the card already uses, and falls back to the exact same colors as before everywhere else this component renders.
- **The completion pulse glow got a hard, ugly clip on whichever edge was closest to the scrollable list's own boundary** — worst on the very first item, whose glow had nowhere to bloom upward into at all. This is not a z-index bug and bumping one wouldn't have fixed it (the glow already paints above the row, always did) — it's that a scrollable container can't opt into vertical scrolling without also clipping horizontal overflow, a CSS rule nobody remembers agreeing to. Added a little breathing room around the list instead of touching the glow itself, which someone clearly spent real time getting to look right and didn't need us re-tuning it to fit a smaller box.

### Known Issues
- Drawing thumbnails and checklist chrome height are now deterministic; text-note and plain image-attachment cards weren't part of this audit and may still show a similar, smaller settle on cold start. Not reported as a live problem yet — flagging so it doesn't look like an oversight if it turns up.
- Workspace pre-warming (making a workspace switch you've never visited this session behave identically to one you have) was investigated and deliberately not built — the existing background preload already appears to close most of the practical gap, and actually solving the rest would mean touching connection-lifecycle internals for a benefit nobody's confirmed is still missing in practice.

## 1.9.1 - 2026-08-31

A round of user-reported bugs, tackled root-cause-first instead of batched. Most of it landed clean. One thread of it — note card height/layout — pulled on a loose end and the loose end turned out to be attached to the whole sweater; see Known Issues below.

### Fixed
- **Rapidly tapping inbox cards could pop a false "no longer have access to this workspace" dialog, or stack up enough redundant navigation history to fall through to the app's own exit guard.** Inbox cards had no re-entrancy guard, and workspace activation checked a stale value instead of a call-sequence token — a second tap could switch workspaces out from under a still-in-flight note open from the first. Both are now guarded the same way an existing, similar race was fixed a few releases back.
- **Swiping from the left edge to navigate images in the viewer could open the sidebar underneath it, invisibly, until you closed the viewer.** The sidebar's edge-swipe gesture had no idea a full-screen overlay was on top of it.
- **Bubble View wouldn't open notes by tapping their bubble unless the active workspace was Personal**, self-healing the moment you switched workspaces again. Bubble click-routing was reading a note's workspace off a layout snapshot that lags the real active workspace during another workspace's multi-second background load — Personal is always already settled by the time you can click, everything else wasn't.
- **A newly-accepted collaborator didn't show up in the Collaborators modal's suggestions (or the @ mention list) until a full app restart.** The suggestions cache is a once-per-session singleton; accepting a share now invalidates it immediately, from every accept path.
- **A workspace created and edited entirely offline, then switched away from before reconnecting, never got its link previews synced — permanently, not just until the next reconnect.** The bootstrap logic that reconciles other local workspaces on reconnect only ran when the active workspace itself needed switching; a workspace that matched the server's on reconnect skipped it entirely, so that workspace's server-side record was simply never created.
- **Reminders: marking one complete from the note editor didn't clear the inbox card or the bell badge until you happened to open and close a few other notes, and the overdue chip could show with no corresponding inbox card or notification anywhere.** Two separate, non-communicating pieces of state were driving the bell/inbox vs. the editor chip. Unified them so completing a reminder from any surface updates all of them together, and split the chip's "is this actually due" signal from the bell's "acknowledged" state — clearing a notification no longer silently resolves the reminder, only actually completing or rescheduling it does.
- **Dragging a checklist item could make the whole list jump and send other items sliding to the wrong spot mid-drag**, specifically when scrolled down into a mix of active and completed items. The completed section used to fully unmount during a drag to keep auto-scroll from wandering into it (see 1.9.0) — removing that much content out from under a scrolled position forced the browser to snap the scroll position back to fit, which is the jump, and desynced the drag library's own animations for the rest of the gesture. It's hidden in place now (`visibility: hidden`) instead of removed, so the scroll container's height never changes and there's nothing to snap.
- **Checklist cards with a banner image visibly shrank when switching Card view → List view → Card view, and a card with a URL preview could clip the preview at the bottom of the card.** Checklist cards estimate their own chrome height before measuring the real DOM so they know how many items to draw; that estimate assumed a plain 39px header regardless of whether a banner made the real one 2-3x taller, so every fresh mount over-drew and then visibly corrected down.
- **The 3-dot overflow menu's reserved space below a URL preview (so it doesn't sit on top of the preview) has done nothing on any touch device since the release that added it (1.5.4).** A later CSS rule in the same file, same specificity, same selector, quietly zeroed the padding back out every time — a plain source-order shadow, invisible until someone went looking for it.

### Known Issues
- **The 3-dot menu fix above overshot**: it's no longer centered against the completed-items row on checklist cards without a preview, and text/drawing cards now reserve more space above it than needed. Being fixed as a follow-up.
- **Some checklist cards still render their completed-items dropdown or their checkboxes in a beat late on a cold app open or page refresh.**
- **A broader "note cards render taller than they should, then shrink" effect on cold start**, seen across card types, not just checklists — tied to how card heights get cached and replayed before a note's real content has loaded.
- These turned out to be threads of the same underlying tangle rather than independent bugs. The note grid's height/layout system is getting a proper ground-up audit next, instead of another round of one-off patches on top of each other.

## 1.9.0 - 2026-08-26

The big one this cycle is checklists — recency ordering, a progress bar, a real completion animation, and a new "get this out of my way" shortcut — plus a full pass on Bubble View, which turned out to have more wrong with it than just "the slider's broken."

### Added
- **Completed checklist items now sort most-recently-completed-first instead of always showing original list order.** Check things off in any order and the completed section reads like a timeline of what you just finished, not a frozen copy of the active list. Checking a parent (which cascades to its children) keeps the whole cascaded group reading top-to-bottom instead of backwards — stamping each item's timestamp in the order it got processed handed the parent the *oldest* stamp in the group and the last child the *newest*, so a most-recent-first sort surfaced the whole thing upside down. Also found and fixed the actual reason this looked broken in the live editor specifically: the code syncing Yjs into the interactive editor's live state was never reading the `completedAt` field off the document at all, so the sort had nothing to sort by no matter how correct the sorting logic itself was.
- **A checklist progress bar** — "N of X completed" plus an animated fill — sitting quietly above the title. The fill doesn't just resize: checking an item fires an accent orb from the start of the bar that drags the fill along behind it; unchecking fires an opposing grey orb from the far end that shoves the fill back the other way, like two sides fighting over the same space. Either way it finishes with the same double-expanding-ring pulse as the mobile FAB's long-press haptic feedback — deliberately, since that's already everyone's favorite animation in this app and it deserved a second home.
- **Checking or unchecking an item plays an actual animation now** instead of just teleporting into its new section: a strikethrough sweeps across the text while a soft two-layer glow blooms outward from the whole row, then the item slides into place. 1.8.8 shipped a first attempt at this that, on paper, worked completely correctly — right keyframes, right timing, nothing wrong with the code — and was still totally invisible to an actual human looking at the screen. Took a few more passes (a checkbox-anchored ring that read as too small and isolated, a full-row *border* that read as "the row grew a static outline" rather than a pulse, an `animation` shorthand silently resetting `animation-fill-mode` back to its default and killing the lead-in) before landing on the row-wide glow bloom that's shipping now. Also sped it up: the pulse used to wait for the strikethrough to finish before it even started, adding an extra beat before the item actually moved — the two now play at the same time, and the whole hold-before-relocating window dropped from 560ms to 300ms.
- **"Get this out of my way" — swipe a checklist item right to send it to the bottom of the list, left to bring it back to the top.** Long grocery lists were the original complaint: skipping an item you can't find yet meant dragging it across dozens of rows and then scrolling back to find your place. On desktop, hovering a row reveals the same two actions as up/down arrow buttons next to the existing delete button, with tooltips. Both platforms reuse the exact reorder logic drag-and-drop already had — a parent still carries its children along with it, a child landing at the very top still becomes top-level — same behavior as if you'd dragged it there by hand, just instant. Unlike drag-and-drop, this also pushes an undo entry, since a swipe is a lot easier to fire by accident than a deliberate drag.

### Fixed
- **Bubble View could duplicate a note into two overlapping bubbles**, most visibly right after tapping one. A leftover merge step from before shared notes became first-class `noteOrder` members (1.8.6) was still separately re-adding them on top of notes the normal note-order walk had already resolved — the same note, counted twice. Removed the leftover double-bookkeeping instead of papering over the symptom.
- **The Bubble View zoom slider snapped bubbles straight to their new size instead of growing into it, and never responded to touch on iOS at all.** Every zoom step was forcing the same instant-snap transition normally reserved for score changes, so dragging the slider looked like a jump-cut instead of a slide. Zoom now rides the same slow, organic transition as everything else. The iOS slider — `<input type="range">` and WebKit quietly disagreeing about who owns the drag gesture, so it just never moved — got replaced with a custom pointer-driven slider that actually works on touch.
- **Bubbles reshuffled their stacking order on every zoom step, and small bubbles could nest inside large ones** instead of finding their own space. Packing order now sorts by score before growth is applied instead of after, so ordering stays stable as bubbles resize; the vertical depth curve was retuned so smaller bubbles can reach real depth in the layout instead of capping out early and getting swallowed by their neighbors.
- **A note shared directly into a workspace other than the one you currently had open never showed up as a bubble for that other workspace**, even though opening that workspace directly worked fine. Every other (inactive) workspace's note list was resolved as if each entry were a real note id — but since 1.8.6, a directly-shared note shows up in a workspace's own note order as a `shared-placement:<uuid>` reference instead, and blindly guessing an IndexedDB room name from that reference points at a room nothing was ever written to. Those references are now recognized and resolved through the real placement data instead.
- **A shared note's title and content (not just its collaborator/label chips) could take a beat to actually show up on a cold app open**, in a normal personal workspace with some accepted shares mixed in. The chip-flash version of this got fixed a release or two ago, but the piece of state actually driving a shared note's whole card — not just its metadata chips — still started blank on every mount and only caught up once a network fetch resolved. Same underlying disease, a more visible symptom, deliberately left alone the first time since the reported bug back then was the chip, not the card. Warm-seeded from cache now, same as its sibling state.
- **The mobile editor's floating undo/redo buttons crept into the text area, and the media dock had a dead gap of blank space above it that visibly cut off the note's own text.** Both were CSS sizing bugs, not layout logic bugs: a scoped custom property that wasn't actually reaching the rule reading it, and a flex `gap` still reserving space for something the layout no longer had.
- **The checklist checkbox (and its drag handle) drifted out of alignment with the text next to it in the completed section and the read-only note viewer** — but not in the normal active/editable section, which made it a genuinely confusing report at first. The draggable handle is a real `<button>`, and this app's global button style reset gives every button asymmetric padding that the completed section's plain, non-draggable `<div>`-based handle never inherited — same CSS class, two different effective boxes depending on which element happened to host it. Matched the div's padding to the button's rather than the other way around; an earlier attempt at fixing it "at the root" by stripping the button's own padding instead just moved the misalignment onto the previously-correct active rows.

## 1.8.9 - 2026-08-23

Quick follow-up. Font scaling and one more offline-first gap, both found by actually testing the sliders and the throttle instead of assuming they worked.

### Fixed
- **Checklist checkboxes (and the drag handle next to them) drifted away from the text at any font scale that wasn't close to 100%.** The formula deciding their vertical offset computed the text's line-box from an unscaled `1em` that never once multiplied in the font-scale preference — it just happened to sit close enough to correct right around the default size that nobody noticed, which is exactly why "80-90% looks fine" was the reported range: that's just "close to 100%," not an actual safe zone. Drag the slider to 60% or 150% and the assumed line-box and the real rendered one diverge enough that the checkbox visibly floats above or below the text instead of sitting next to it. Fixed at the root instead of adding more special-case offsets on top of a wrong number.
- **The collapsible-heading dropdown arrow was a flat 20px icon that did not care in the slightest what font size was in play** — same size on h1 as h6, same size at 60% scale as 150%. Switched it to `em` units so it inherits the heading's own already-correctly-scaled font-size instead of ignoring it, which also makes it proportionally right across heading levels for the first time, not just across the font-size slider.
- **Throttle your connection and the Images gallery loaded like garbage instead of instantly** — going properly offline was already fast (cached previews kick in immediately), but a merely slow, "technically online" connection sat there waiting on a real network fetch every time, the exact same class of bug this whole offline-first pass keeps finding. Turned out the existing poor-connection detection only trusts the browser's Network Information API, and that API's thresholds are tuned for something close to dial-up — ordinary DevTools throttling doesn't reliably cross them, so the app kept thinking the connection was fine the entire time it very much was not. Every network image load now races against a timeout (short for thumbnails, longer for the full-size viewer) and falls back to the cached preview if it loses, and reports the slow load so every other image in the gallery benefits immediately instead of each one individually rediscovering the same bad connection one timeout at a time.

## 1.8.8 - 2026-08-23

Smaller than 1.8.7 on paper, but two of these took multiple genuine attempts before they actually worked, and one "bug" turned out to be four separate bugs wearing the same trenchcoat. Testing this hard keeps paying for itself.

### Added
- **Checking or unchecking a checklist item finally does something other than teleport it into the completed section like it got raptured.** Checking now sweeps a strikethrough left-to-right across the text, pulses once the sweep finishes, then animates the item sliding into its new section; unchecking plays the same sequence backwards. Works identically whether you're editing an existing checklist note or composing a brand-new one — those are two entirely separate implementations of "a checklist" in this codebase for reasons that made sense to somebody once, and both needed the same treatment, twice the work for one feature.

### Fixed
- **Dragging an unchecked checklist item near the bottom of the screen auto-scrolled the (permanently undroppable) completed section into view for absolutely no reason, and dropping there just snapped the item back and made you lose your place.** This is attempt number three. The first two — a reactive scroll-position clamp, then a "smarter" sensor-level pointer clamp — were both written and both reverted in the same night about a month ago. The reactive clamp fought the drag library's own auto-scroll loop and oscillated like a broken metronome. The pointer clamp technically worked but froze the drag ghost dead at the boundary while your actual finger kept moving past it, which just feels broken, not "blocked." This time we stopped trying to out-clever a black-box drag library's internal pointer tracking and just removed the hazard instead: the completed section's item list unrenders for the duration of any active-item drag, so there's nothing left to scroll into or hover over. Can't lose a race against a library's internal state over something that no longer exists.
- **The completion pulse for the animation above was firing exactly as designed and doing nothing visible whatsoever.** Checked the compiled CSS — keyframe name matched its own reference, no conflicting rules, animation genuinely playing on schedule — it was just a 16%-opacity tint and a 1.03x scale, completely lost underneath a strikethrough sweep and an item flying across the list. Bumped it to 34% plus a glowing ring so it reads as an actual pulse instead of a rounding error nobody could see.
- **"Shared With Me" subfolders could flash the wrong folder's notes on refresh, or just silently dump you back at the root folder for no visible reason, and it took finding four separate pieces of state all starting blank on every page load to fully explain it.** `sharedPlacements`, `sharedPlacementsHydrated`, `activeWorkspaceSystemKind`, and `activeSharedFolder` all started null/empty/false on mount and only became correct after an async round trip finished — any single one of them still being wrong on the very first render was enough to reproduce some flavor of this bug, which is exactly why it took four separate fixes before it actually stopped happening. All four now seed synchronously from the same local caches that already made other state (like the sidebar workspace list) correct instantly on a warm reload. Also turned up a genuinely separate bug during the same investigation: switching shared folders persisted the change to the server behind a ~1-second debounce that nothing ever explicitly flushed, so refreshing shortly after switching — a completely ordinary thing to do — could lose the pending write entirely and silently revert you to whatever folder the server had on file before you touched anything.
- **"Clear notifications" on the share-invitation bell only ever wrote to localStorage. Never touched the server. Not once.** Clear your browser cache, or log in from a different device, and every notification you already cleared comes back from the dead like nothing happened — because as far as the server knew, nothing had. Added actual server-side persistence for dismissed invitation IDs, mirroring the pattern that was already implemented correctly for dismissed failed-link notifications right next to it, which somehow nobody thought to copy when this feature got built.
- **A dev-only console warning was flooding the log with false positives on every shared note, on basically every re-render that touched one**, which was actively getting in the way of debugging something completely unrelated. The guard checking for orphaned `noteOrder` entries never got updated for 1.8.6's "shared notes are first-class `noteOrder` members" change, where a `shared-placement:<uuid>` alias is *supposed* to live in `noteOrder` with no matching entry in `notesList`. It was dutifully flagging every single shared note as broken, all the time, forever. It is not broken. Excluded on purpose now.
- Offline-first cold-start hardening: a fresh login on a new device that goes offline before hydration finishes now degrades to a clear "hasn't synced yet" message instead of quietly showing an empty Shared With Me workspace forever; a device auto-warms every Shared-With-Me workspace's placements in the background on login instead of only the active one; a stale login-timeout gap in the post-login `/api/auth/me` re-fetch and the avatar upload got the same `fetchWithTimeout` treatment as the rest of the auth flow; and "Authentication failed" no longer lies to you when the real problem was a timeout, not a rejected password.
- **`DocumentManager.preloadWorkspaceFromServer` only ever read a workspace's `notesList` array — which for a Shared-With-Me workspace is *always empty by design*, since shared notes only ever live in `noteOrder`.** So the background preload that's supposed to make every workspace usable offline was silently preloading nothing for the one workspace type that actually needed it, and Shared With Me stayed a blank grid offline no matter how long you waited. Now reads both arrays and resolves shared-placement aliases through the real room-alias map instead of guessing a room name that was never going to exist.
- Closed a folder/permission leak where a shared note could render inside the wrong folder (or a folder you shouldn't have been able to see it in) before its real placement data had loaded.
- Continued the offline-first fetch-timeout audit from 1.8.7 into roughly ten more files that never got the memo the first time around — note banners, note documents, note links, move/trash, prior-collaborator lookups, the sync outbox, workspace invites, the admin user-management modal, the public share landing page, and the workspace switcher. Same fix everywhere, because it's the same bug everywhere: plain `fetch()` on a "technically online" mobile connection can hang forever instead of erroring out, so every one of them got wrapped in the same hard-timeout helper as everything else.

## 1.8.7 - 2026-08-17

This one's a monster, and honestly a good chunk of it is us finding and fixing things that were only ever exposed by testing this hard in the first place. No regrets — better to find them now.

### Added
- **A build-verification system**, because "did the thing I just built actually get deployed" turned out to be a real, recurring question this cycle. A random 4-character tag is generated once per Vite process start, shown in Preferences → About next to the version number, and logged unconditionally as the very first thing the app does on boot (both browser console and, for the dev server, the terminal). `package.json`'s version alone couldn't answer "is this actually running" since it barely changes between iterations — this can. Matters most on an installed PWA, where a stale service worker can silently keep serving old code without anything on screen looking wrong.

### Changed
- **Dev now proxies `/yjs` WebSocket traffic to the real backend, same as production**, instead of handling it with a separate, simpler stand-in that ran inside the Vite process. See the "shared notes permanently broken in dev only" entry below for why — this wasn't a style preference, it was restoring an actual correctness guarantee (if it works in dev, it'll work in prod).
- Sidebar collaborator avatars are bigger (18px → 28px) and their names get a marquee scroll if they're too long to fit — they were hard to actually make out at the old size, and long names just ran off the edge before.
- The debug logger (`server/debugLogger.js`) now writes through a persistent stream with a 2MB rotation cap instead of reopening and appending to the log file on every single event. Found out the hard way that `fs.appendFileSync` against a file that's grown to several MB runs roughly 100x slower per write than against a fresh one (almost certainly antivirus scanning it on every write) — enough on its own to blow a 5-second database transaction timeout and make a perfectly healthy app look catastrophically, alarmingly broken for a good chunk of an evening. Turned on a diagnostic tool to go find a bug and the tool became the bug. No actual app regression was involved in that scare at all — just a badly-behaved logger we'd been happily running for weeks without ever letting the file grow big enough to notice.

### Fixed
- **A stale `vite.config.js` had been silently shadowing every edit to `vite.config.ts` for months, and it was infuriating to finally track down.** Vite picks `.js` over `.ts` when both exist, and this repo had both — the JS one frozen since release 1.5.5, long before the config moved to TypeScript, and never actually removed. Every change anyone made to `vite.config.ts` since then — including work everyone believed had shipped — was dead on arrival. Months of that. Found via `vite.resolveConfig()` returning the `.js` path directly, with absolutely nothing in the console to hint at it; a silent no-op is about the worst, most bullshit failure mode a config change can have. Fixed by renaming the stale file to `vite.config.legacy.js` (kept for reference, not deleted, so we remember what bit us) so Vite falls through to the real config.
- **Shared notes were permanently broken in local dev — forever-empty skeleton cards, not a loading flash.** Dev's Yjs WebSocket handling ran in a separate Node process from the one holding the actual database persistence layer, and never registered which workspace a room belonged to before opening it. Since the persistence layer's PostgreSQL read is workspace-scoped, a room whose workspace was never registered just silently loaded as empty — invisible for your own notes (their workspace gets inferred some other way), permanently broken for a note someone else shared into your workspace, since nothing else ever supplies that mapping. It also skipped auth and workspace-membership checks entirely. This was a deliberate tradeoff from earlier work, not an oversight — the separate handling was built specifically to quiet some noisy disconnect logging during mobile testing — but it traded away correctness to do it, which wasn't a fair trade. Dev now proxies to the real handler instead (see Changed, above).
- **Shared notes could vanish from the grid entirely while offline, then reappear once back online.** The reconciliation logic that keeps a workspace's shared-note references up to date treated a failed or timed-out network request identically to a real "you have zero shares" response — `navigator.onLine` alone can't tell those apart, since it can still read `true` during a dropped connection, a captive portal, or plain DNS failure. A false-empty result was trusted as ground truth and pruned every shared note from the workspace. Now tracks whether the fetch actually succeeded and refuses to prune (or corrupt the offline cache) on any cycle where it didn't.
- **Assigning a label or collection to a note shared with you, while offline, looked like it worked and then silently reverted once you reconnected.** The offline queue for this edit was only guaranteed to replay via PWA Background Sync, which iOS Safari and some desktop browsers don't support — and two other reconnect paths (the browser's `online` event, workspace-metadata WebSocket reconnect) fetched fresh server state without flushing that queue first, so stale pre-edit data could win the race and clobber the edit before it ever replayed. Now flushed from inside the single shared reconciliation function itself, so every caller benefits, not just the one background-sync path that happened to remember.
- **Two overlapping reconciliation calls for the same workspace could resolve out of order and silently overwrite good data with bad**, most visibly as two specific shared notes permanently stuck as empty skeleton cards — verified their underlying data and server responses were completely correct the whole time; the problem was purely a stale, superseded call's incomplete result winning the race against a newer, correct one. Fixed with a monotonic call-sequence token, so a superseded call can no longer write state, cache, or note-order data no matter how the network responses happen to land.
- **Note card chips (collaborators, labels, collections, attachments) on a shared note would flash empty and then pop back in on every refresh or reconnect** — three separate, stacked bugs in the same area, all boiling down to the persisted render-snapshot system (used to avoid exactly this kind of flash) not accounting for shared notes at all. It read a shared note's label/collection data straight from the note's own document instead of the placement row where that data actually lives (always empty, not just briefly stale), and never persisted the routing information the attachment chip needs to render at all, so that chip didn't even attempt to show until a slower async fetch caught up. List view had the same root problem through a different path — it had no fallback at all for a note whose live data hadn't loaded yet, silently rendering nothing, which visually looked like shared notes sorting to the bottom of the list until they popped in. All follow the same fix now: prefer live data, fall back to the last-known snapshot, never regress to empty on a transient gap — matching how collaborator count and attachment counts already correctly behaved before any of this was touched.
- **The collapsible rich-text heading chevron drifted off its heading on wrapped (multi-line) titles**, and its clickable area didn't line up with where the icon actually was, especially on mobile. Rebuilt the hit-testing to anchor off the icon's own geometry instead of a fixed pixel guess, and fixed a scrollbar that would briefly flash during the collapse/expand animation on multi-line headings.
- **Leaving a note shared with you didn't remove it from the grid promptly on a slow or degraded connection** — button worked, note stuck around anyway until a later refresh. And if you left a note from inside its own editor on mobile, the editor stayed open on a note you'd just left. Both fixed; leaving now updates the grid and closes the editor immediately regardless of connection quality.
- **Having your access to a note revoked while you had it open just yanked it out from under you with zero explanation** — abrupt enough to feel like data loss even though nothing was lost. Now shows a blocking overlay explaining what happened before closing, instead of tearing down instantly and silently.
- Four permission bugs specific to a drawing shared with you as **view-only**: trash was still available in the more-menu (the only correct way to leave a note is the collaborator modal, same as everywhere else); the collaborator icon was incorrectly greyed out, blocking you from even opening the modal to leave; the canvas background color was still editable; and a shared drawing didn't center its content in the viewport on open on mobile.
- The Preferences → Appearance → Display setting **"Banner Title Position" is now labeled "Note Title Position"** — while in there, discovered this string (and its two option labels) had never actually been added to the real English or Spanish translation files, only to the in-code fallback dictionary, meaning Spanish-language users were always seeing English text here regardless of their language setting. Fixed properly in both locale files, not just patched in the fallback.

### Changed
- **Shared notes accepted into a workspace are now genuinely part of that workspace's note order, not a separate group bolted on top of it.** 1.8.5 shipped a version of "accepted shared notes appear at the front" that was really a client-side illusion — a real note you own could get bumped down by them, but a shared note could never get bumped down by anything, drag-and-drop on it didn't persist, and refreshing the page was a coin flip. Turns out none of that was actually necessary: `noteOrder` — the same Yjs array that already drives position, drag-drop, and cross-device sync for your own notes — can just as easily hold a reference entry (`shared-placement:<uuid>`, the same id format already used elsewhere) alongside real note ids. So that's what it does now. A newly accepted share lands at the front exactly like a note you just created, and from that point on it *is* one, as far as the grid's concerned: draggable, reorderable, synced in real time across your own devices, no asterisk. Ownership of a note's content stays with whoever shared it — only where it lives in *your* workspace changed hands.
- **The dev-only "reset canonical note order" debug tool is gone.** It rebuilt `noteOrder` from scratch assuming every entry was a real, locally-owned note — an assumption the change above makes false, and the tool would've happily nuked every shared-note reference in your grid. Wasn't going to be needed going forward anyway.

### Fixed
- **Accepting a share while offline through the Inbox tab's own "Confirm & Open" button didn't work — and didn't tell you it didn't work either.** The notification-bell dropdown already had a full offline story (queue the accept, replay it once you're back online), but the Inbox tab's own accept button was a completely separate code path that never got the memo: offline, it just silently ate the click. Now uses the identical queue-and-replay logic as the bell, so accepting from either surface behaves the same regardless of connection.
- **The collapsible-heading chevron drifted off-center and could dangle below wrapped heading titles like it had given up on the layout entirely.** It was pinned to 50% of the heading block's *total* height, which only means anything when the heading is exactly one line — the moment a title wrapped to two (which its own reserved padding made more likely than it needed to be), the icon landed somewhere in the gap between the lines instead of centered on either one. The whole positioning approach is different now: the chevron is a floated element that genuinely rides along with the last line of wrapped text, wherever that ends up, with a per-heading-level vertical offset so it's pixel-centered at any font size instead of centered on a number that only made sense for the single-line case. Also gave it some actual breathing room from the title text instead of crowding it.
- **Collapsing a heading with a lot of content underneath could launch your scroll position toward the bottom of the note.** Once the content under a heading vanishes, the browser has nowhere left to keep you where you were, so it just clamps and you land somewhere you didn't ask to be. Fixed with the same trick already shipped for the note grid's checklist completed-items collapse: reserve the space that's about to disappear *before* it disappears, so nothing gets forcibly clamped, then quietly let that reservation shrink away as you scroll past it. The previous attempt at this (measure before/after, nudge scrollTop once) never actually worked for the animated collapse path — the fade doesn't remove the layout height until it finishes, by which point the one-shot correction had already fired against the wrong numbers — so it's gone now, replaced with a strategy that's actually correct instead of just plausible.
- **Chased down a report of the Android PWA status bar going black with invisible icons on light themes.** Added a live `color-scheme` meta tag alongside the existing `theme-color` one, since it turns out Android reads status-bar icon contrast from that independently — reasonable fix, except it turned out to be solving a problem that wasn't ours: on the actual device, the bug only reproduced on Chrome *Beta*, not stable Chrome. A browser-channel quirk, not a bug in the app. The meta tag's still correct to have, so it stayed, but this one's mostly a story about a very specific dead end.
- **A note's collaborator chip could get stuck forever — sitting right there on the card, doing absolutely nothing when you clicked it.** Didn't show up in quick testing, only after real multi-day use (devices closed or backgrounded between share/accept/leave actions), which made it a pain to even confirm was real. Turned out the on-device number deciding whether to show the chip was cached and only ever allowed to go *up*, never down — a note that once had a collaborator could never again be shown as having zero, even long after they left. Worse, "confirmed zero collaborators" and "haven't checked yet" were stored as the exact same thing, so the stale inflated number always won. Both are fixed now: a confirmed zero is tracked as its own real state instead of getting lost in the shuffle, and the cached count is only ever a fallback, never blended upward with a fresher number that says otherwise. Also closed a smaller gap where a missed real-time update — device offline at the exact moment a collaborator changed — wouldn't self-correct until a full app restart; reconnecting now triggers the same resync, not just cold-starting the app.
- **Leaving a note shared with you could hang forever on a bad connection** — button greyed out, modal just sitting there like it forgot what it was doing. The app only checked whether the browser thought it was *fully* offline, which a merely "connecting, technically alive" network sails right past, and only recognized a clean server error as a reason to fall back to the offline queue — not a request that just never comes back at all. Every request in this area now has an actual timeout so it fails fast instead of hanging indefinitely, and the app's own connection-status signal (which does catch "connecting") gets checked before it even tries. Covers leaving a note, revoking a collaborator, inviting one, canceling a pending invite, and generating a share link.
- **Adding a label or collection to a note shared with you just quietly failed if you were offline** — applied optimistically, then rolled straight back with an error dialog the moment the request failed, with nothing queued to retry later. Your own notes never had this problem (labels/collections live in the CRDT doc, offline by construction), but a shared note's placement metadata is a real server row, and this path never got the memo that the rest of note-sharing already lives by. Now queued and replayed automatically once the connection holds, same as everything else around it.

## 1.8.5 - 2026-08-03

### Changed
- **Round two on accepted-share placement: back to "appears at the front," not "scroll to it and pulse."** 1.8.3 shipped a scroll-to-and-pulse nudge for a freshly accepted shared note instead of reordering the grid, on the reasoning that reordering was more invasive than a one-time "here it is." On reflection that trade went the wrong way — scrolling to an arbitrary position in a workspace with hundreds or thousands of notes is its own kind of annoying, potentially paging through a large chunk of the grid just to see something appear for a second and fade. Accepted shared notes are now prepended to the front of the grid again (newest-accepted first among shared notes, ahead of your own notes), with no scroll and no pulse — removed that machinery entirely rather than leaving it dormant. Worth noting for testing: this isn't literally "the note gets inserted into your own note order like one you created" — shared notes are a separate group that always renders ahead of your regular notes, and don't get bumped down by newer notes you create afterward the way a real reorder would. Flagging this explicitly since it's still being evaluated against how this used to feel in earlier versions — real usage on production will tell us more than reasoning about it in the abstract.

## 1.8.4 - 2026-08-03

### Fixed
- **Switching between the Images/Links/Drawings tabs in the note editor's Attachments panel flashed a "Loading..." label plus a slide-up-from-bottom animation on every single switch**, even though the data was already sitting in cache. Didn't fit the offline-first feel this app is going for. Root cause was two-fold: the Images and Links tabs already had their content cached synchronously but still flipped on a loading flag the moment the panel mounted (which happens on every tab switch, since switching tabs remounts whichever panel wasn't showing), and the Drawings tab had no cache at all — it started empty and re-awaited every drawing's title and thumbnail render from scratch each time. Images and Links now refresh silently in the background instead of showing a loading state on mount; Drawings gets a small in-session cache so a drawing already rendered once just shows up immediately on the next visit. The slide-in animation (`mediaPanelSlideIn`, applied on every tab-panel remount) is gone entirely — tab content now just appears.

## 1.8.3 - 2026-08-03

### Fixed
- **Sharing a note with a collaborator before ever saving it (a brand-new, still-draft note) sent the invite immediately** — if you then canceled instead of saving, the collaborator was left with a "note shared with you" notification pointing at a note that no longer existed. Collaborator invites added to an unsaved note are now held locally and only actually sent once you save; canceling discards them along with the note, so nobody gets notified about something that never stuck around.
- **A "your note was accepted" inbox card stuck around forever, doing nothing, after you revoked the collaborator's access or they left the note themselves.** Now silently archived (removed from the inbox and its unread badge count) the moment access ends — no replacement notification, just gone, since a card that can't do anything shouldn't be sitting there either.
- **Switching to the Images view from the sidebar, then to Inbox, left the images gallery on screen underneath the inbox cards, overlapping both.** `sidebarView` (Notes/Trash/Images/Archive) and `viewMode` (Card/List/Strip/Bubble/Inbox) turned out to be two entirely independent pieces of state — switching view modes never reset which sidebar section was active. Bubble view already had a guard for this exact case; Inbox never got the same treatment. Both of Inbox's entry points now reset back to Notes when leaving Images.
- **On mobile, scrolling inside an open note could scroll the note grid behind it instead** — either after hitting the bottom of a long note, or immediately on a short one with nothing to scroll at all. The editor overlay deliberately allows touch scrolling (it needs to, for its own content), but was missing `overscroll-behavior: contain` on the actual scrollable note body outside of one narrow case (keyboard open), so a gesture with nowhere left to go fell through to the grid instead. Contained properly everywhere now.
- **Round three: the Samsung Copilot Search popup over the hyperlink URL field, again.** Last release's fix (`type="text"` + `inputMode="url"`) turned out not to actually change anything the keyboard could see — Android maps `inputMode="url"` to the exact same native input-type flag as `type="url"`, so Samsung Keyboard still classified the field as a URL field and kept showing the popup. Dropped `inputMode="url"` entirely this time; the field loses its `/` and `.com` quick-keys but should actually stop triggering the overlay.
- **Round three: the "Shared With Me" flash of personal notes, again.** 1.8.2's fix cleared the right state (`sharedPlacements`) on workspace switch, but the *refresh* that repopulates it afterward wasn't staleness-guarded the way its sibling state already was — a slow request closured to the workspace you'd already switched away from could still silently overwrite the new workspace's correct list with the old one's. Same race, one more unguarded write site. Guarded now.

## 1.8.2 - 2026-07-31

### Fixed
- **The "Shared With Me" flash-of-personal-notes fix in 1.8.1 wasn't actually fixed.** Turned out the previous attempt cleared the wrong state: `visibleSharedPlacements`'s "Shared With Me" branch reads from the global `sharedPlacements` array, not the `activeWorkspaceSharedPlacements` array that got cleared on switch. `SharedNotePlacement` carries no field for which workspace a placement is displayed in for the viewer (only `sourceWorkspaceId`, where the note originated), so there's no way to filter out just the old workspace's entries after the fact — the only fix is clearing the array outright on switch, same as its sibling already did. The notes that were flashing were never stale/corrupted data, either — they're real: notes shared directly into your Personal workspace (not routed through a "Shared With Me" folder) sitting at the root level, briefly shown in the wrong workspace's list until the next refresh corrected it.
- **Typing a URL into the hyperlink toolbar's input showed a "Microsoft Copilot Search" suggestion overlay on Samsung Galaxy devices, floating right above the keyboard.** Samsung Keyboard apparently attaches its own web-search-suggestion UI specifically to `type="url"` inputs. Switched to `type="text"` with `inputMode="url"` instead, which gives the identical URL-optimized keyboard layout (the `/` and `.com` quick keys) without the "this is an address bar" signal that was triggering it.

## 1.8.1 - 2026-07-31

### Added
- **Reminders now get an actual completion story instead of just piling up as bell icons forever.** Note card bells shift color as a reminder approaches (amber, same day) and once it's overdue (red), so the note grid tells you something useful at a glance instead of the same icon regardless of urgency. Opening a note with an overdue reminder shows a "Mark done / Reschedule" prompt right above the title. And there's a new **Reminders** tab in the Inbox — overdue and due-soon-within-48h reminders, grouped separately, each with inline Mark done / Reschedule and its own count badge — for the far more common case where you never reopen the note the reminder was on in the first place.

### Fixed
- **The add-collaborators dropdown (previous-collaborator suggestions) scrolled the whole invite section along with it** — username field, role picker, and all, instead of just the suggestion list. A leftover `overflow-y: auto` on the card wrapping the whole form was absorbing the dropdown's overflow into its own scroll area. Removed it; the dropdown's own internal scroll (which was already there and already correct) is now the only thing that scrolls.
- **Logging out could leave you stuck on the registration form instead of the login form**, and **brand-new accounts could land on the Inbox instead of Card view** — both traced back to state that gets set once and never reset. `authMode` wasn't reset on logout, and `fn_view_mode_v1` (view mode) turned out to be a single device-wide key rather than per-user, so a new account on a device where a previous account had left the view on Inbox would just inherit it. Both are now explicitly reset — one on logout, one right after registration.
- **Switching to "Shared With Me" briefly showed a few notes from your personal workspace mixed in with the correct shared ones, which then vanished a moment later.** A real, previously-latent race: the effect that refreshes shared-note placements re-runs on every workspace switch, but nothing canceled a *previous* call still in flight — if its async work resolved after the new workspace's, it would silently overwrite the correct data with the old workspace's. Added a staleness guard so a stale in-flight call can no longer clobber a newer one.
- **The hyperlink toolbar popover closed itself — and dropped the mobile keyboard — the instant you started typing a URL.** The popup's `<input>` is portaled straight to `document.body`, outside the editor's own DOM subtree, so the app's "is the keyboard still needed" check saw focus land there and concluded focus had left the editor entirely, which triggered an existing (and otherwise correct) "keyboard closed, blur whatever's focused" cleanup — except the thing it blurred was the URL field you were still actively typing in. Fixed by teaching that check to recognize the toolbar's own popovers as part of the editor. While in there: applying a link with no text selected now inserts the URL itself as visible clickable text instead of silently doing nothing.
- **The notification bell popup's "you have unread inbox items" card could get visually squeezed thinner than its own content** whenever several other notification types were also showing, since it had no protection against the flex layout shrinking it to make room. It now holds its natural size regardless of what else is in the popup. Trimmed the text size slightly across the whole popup while in there.
- Welcome note copy cleanup, English and Spanish: removed a mention of a right-click copy option that doesn't actually exist, clarified that auto-scroll works in text notes too (previously implied checklist-only), "arrow" → "lambda" for the heading-collapse icon description, and "local storage" swapped for plain language that doesn't assume the reader knows what that means.

### Changed
- Renamed the note editor's "Media" panel to **Attachments**, since it holds links and drawings now too, not just images — the images-only tab within it is now labeled "Images" so it isn't confusingly named the same thing the whole panel used to be called.
- Inbox tabs: "Assigned to me" shortened to "Assigned" (Spanish: "Asignados") since it was the one tab wrapping to two lines and throwing off the row's height. Tabs now scroll horizontally instead of wrapping at all, so this can't recur for a longer translation or a narrower screen.
- The condensed rich-text toolbar's "Formatting" section button used a bold "B" icon, which reads as "this is the Bold button" — except that section actually holds Bold, Italic, Underline, Strikethrough, Link, and Highlight. Swapped for a generic text-style icon.
- Toolbar mode (full vs. condensed) now actually defaults based on device type for new accounts — desktop gets the full toolbar, touch devices get condensed. It was quietly defaulting to condensed for everyone regardless of device, both client-side and in the server's own new-account defaults.
- The Markdown / Rich-text copy-mode picker (and its condensed-toolbar icon) now only appears when text is actually selected, instead of sitting there uselessly all the time.
- Desktop's row of 4 create buttons (Quick reminder / New note / New checklist / New drawing) redesigned into a single "+ New note" button with the other three revealed as icon buttons on hover or keyboard focus — same one-click access as before, but the row no longer wraps awkwardly at different window widths.

## 1.8.0 - 2026-07-29

### Fixed
- **Card banner icons were getting clipped in List view and Detailed List view on desktop** — the household icon's roof peak and a couple others were flat-cut at the top. The regenerated banner SVGs (new artwork, same canvas/position as before) turned out to be drawn slightly larger than the old hand-drawn ones, so they no longer fit inside the same crop window at 44px/64px row heights. Scaled the icon down uniformly across all 40 wide banner assets (light + dark, every category) rather than touching the crop logic itself, which was already correct.
- **The image viewer's top-right button was Delete, right where every other modal in the app puts Close** — easy to hit by habit and lose an image you didn't mean to. Replaced it with a Close button; deleting is still available (and always was) from the media panel itself, so nothing was actually lost, just moved out of the one spot muscle memory says is safe to tap.

### Changed
- Unraid Community Applications template polish: added the repository-level `ca_profile.xml` profile file CA submission requires (was missing entirely), removed a trailing slash from `<WebUI>`, added a Buy Me a Coffee donation link/message, and switched the template icon to a transparent-background mark that reads cleanly on both Unraid's light and dark themes.

## 1.7.9 - 2026-07-29

### Fixed
- **Right after drawing a new shape (rectangle, diamond, ellipse, line, or freehand), the properties panel that popped open didn't actually do anything — stroke color, background, opacity, none of it applied to the shape you just drew.** You had to switch to the selection tool, click the shape again, and only then could you edit it. Root cause: this app deliberately keeps the shape tool "locked" active after drawing so you can draw several shapes in a row without reselecting the tool — but Excalidraw's own logic for auto-selecting a shape right after you draw it is gated on that same lock being *off*. With it always on, the just-drawn shape never actually landed in the selection, so the panel that opened was silently showing "defaults for the next shape" instead of editing the one you'd just made. Text was never affected since it selects itself through a separate, unconditional path. Now the freshly drawn shape gets explicitly selected the moment its stroke finishes, so the panel is actually bound to it.
- **Deleting an image from a brand-new, not-yet-saved note didn't remove it from the media panel — it just sat there. Deleting it again then threw "Image not found."** The delete really did succeed on the server both times it looked like it "failed" once — but a pending-new note's media panel deliberately reads its image list from a local cache instead of the network, and the delete handler never pruned that cache on success (only the offline-queued-delete path did). So the image kept rendering as if nothing happened, and the second delete attempt on that same stale tile hit the server again, found it already gone, and surfaced the "not found" error. Fixed by pruning the local cache immediately on a successful delete.
- **Accepting a checklist autocomplete suggestion on mobile closed the keyboard — but only when the suggestion was long enough to wrap across two lines before getting ellipsized.** Short suggestions worked fine. Turns out this was the one tappable target in the checklist editor missing a guard every other control here already has (drag handle, checkbox, remove button, save button): a `mousedown`/`pointerdown` handler that stops the browser's default "focus whatever you just pressed" behavior before it fires. Without it, a long suggestion's messier tap geometry could let the browser blur the editor and dismiss the keyboard before the accept click handler even ran. Fixed in both places this logic lives — the standalone checklist editor and the checklist-embedded-in-a-text-note variant.

## 1.7.8 - 2026-07-28

### Added
- **Renaming an image before upload now actually does what it was built for — you can find it again by that name.** The rename box (defaults to "image 1", etc.) always saved the name you gave it, but search never looked at it — only OCR'd pixel text was indexed for images, meaning naming an image "Eng. Bld. Transformer" and later searching for it turned up nothing. Fixed on both the server (`/api/search`) and offline search, as its own "Image name" match badge (kept separate from "OCR" so the badge doesn't claim the app read text out of the image that it didn't).
- **Image quality is now a deployment-level setting** (`IMAGE_CAPTURE_MAX_DIMENSION_PX` / `IMAGE_CAPTURE_JPEG_QUALITY` env vars, default 2560px / 0.82) instead of a hardcoded constant, since "how much quality per image" is really a storage-budget call for whoever's running the instance — a 5-person self-hosted install and a 1,000-person org don't want the same answer. Documented in `.env.example`, `docker-compose.yml`, `third-party/freemannotes.xml`, and the README with a rough sizing estimate (~0.5MB/photo at the defaults) so you can budget storage before you configure it.

### Fixed
- **Toggling a checkbox in the rich-text editor while scrolled away from the caret snapped the view right back to it — Android PWA only, not desktop, not even Android Chrome as a regular tab.** Took three wrong guesses (a transaction-meta skip for `selectionUpdate`, reordering a blur, snapshotting/restoring `scrollTop`) before we stopped guessing and got real device console logs. Turns out none of it was a JS scroll write at all: Android lets you dismiss the on-screen keyboard via gesture without ever blurring the still-focused editor, and toggling the checkbox gave it a reason to pop the keyboard back up — which shrinks the viewport around an off-screen caret and *looks* exactly like a violent scroll jump. Fix: blur the editor DOM right after a checkbox toggle, but only on coarse-pointer devices — desktop never had this problem and blurring there would just be annoying.
- **Note card banners flashed the wrong color scheme for a beat before snapping to the right one** on a warm PWA reopen, or switching Grid → List → Grid. The async canvas-based color sampling had no cache that survived a page reload, so every mount re-sampled every visible banner from scratch — plus a separate bug where the sampled color never got cached at all if the component happened to unmount mid-sample (a fast view switch). Sampled colors now persist to `localStorage` with a 14-day TTL (so a future banner-art regen self-heals instead of serving stale colors forever), and the cache write no longer depends on the component still being around to receive it.
- **The collapsible-heading toggle icon — the little arrow next to a heading — was next to unusable on iOS, working roughly 1 tap in 20.** iOS Safari can suppress the synthetic `click` event that would normally follow a touch once `preventDefault()` runs on an earlier event in that same gesture (`pointerdown`/`touchstart`), and the toggle only ever lived inside that `click` handler — which iOS was routinely eating before it got there. It now fires immediately from whichever touch event arrives first, with a short-lived guard so the same tap can't double-fire it if a `click` does still sneak through afterward.
- **Long-pressing the FAB to drag it to a new spot could pop up the phone's native text-selection tool right on top of it**, like it thought you were trying to select a word. Nothing told iOS this content wasn't selectable — the FAB never got the same `-webkit-touch-callout`/`user-select: none` treatment the note card's own long-press menu already has. Now it does.
- **Hotfix: the Excalidraw editor could still crash with React error #185 while dragging or rotating a shape**, despite 1.7.5's fix for the "same" crash. Turns out that fix only covered one trigger: it de-duplicated the `selectedElementIds` awareness field, but dragging/rotating fires raw `pointer`/`button` awareness writes on every native pointermove event, and `y-excalidraw`'s internal handler calls `updateScene({collaborators})` unconditionally on *every single one* of those — even for your own cursor, with nobody else in the drawing. Same infinite synchronous cascade as before, just through a field the old fix never touched. Pointer/button writes are now coalesced to at most one real awareness write per animation frame — the same throttling every real-time multiplayer cursor implementation uses, so the cascade can no longer recurse fast enough to trip React's update-depth limit.
- **Hotfix: in-app camera capture looked noticeably worse than attaching a photo you'd taken with the regular camera app afterward**, despite both going through identical resize/compression code. The gap wasn't the processing — it was the source: the in-app camera was grabbing a frame from the live preview video stream, which is capped well below the sensor's actual still-photo resolution and encoded for smooth playback, not photographic detail (no autofocus lock, no HDR, none of what a real still-capture pipeline does). Now tries `ImageCapture.takePhoto()` first, which asks the camera hardware for an actual still photo — the same pipeline the OS camera app uses — before falling back to the old frame-grab on browsers that don't support it (Safari/iOS). Verified on a Galaxy S23 Ultra: a real 5.36MB still photo straight off the sensor, correctly downscaled from there.
- **Hotfix: offline image previews were compressed so aggressively that any photographed text was unreadable** — 400px and a 50KB cap, which was never going to survive a photo of a document, whiteboard, or label. Since this cache is purely what you *see* while offline (search runs off server-side OCR of the full-resolution original, not this thumbnail), bumped the ceiling to 1024px / 200KB — meaningfully more legible while still keeping a large image library's offline footprint in the hundreds-of-MB range rather than gigabytes. Existing cached thumbnails regenerate automatically the next time you're online (a version bump forces it — no re-upload needed).
- **Hotfix: an "Offline preview" pill/badge was showing up on lower-quality offline image previews** — removed from the note's media panel, the workspace images gallery, and the full-screen viewer's subtitle. The image itself is unchanged; it just doesn't announce that it's a fallback anymore.
- **Hotfix: the Unraid Community Applications template was gitignored from day one and had never actually reached GitHub** — its own `<TemplateURL>` pointed at a raw GitHub URL that 404'd. Found while trying to document a new setting in it. Turned out to also be the wrong file: `third-party/freemannotes.xml` was the actual template this project ships (already correctly named/located, just stale), so the root `unraid.xml` — including today's new `IMAGE_CAPTURE_*` settings — was merged into it and the root copy removed instead of publishing a second, competing template.
- **Hotfix: `CLAUDE.md` and one stray file under `memory/` were committed to the repo before `.gitignore` had rules for them**, so adding the rule later never actually removed the already-tracked files — a classic git gotcha (ignoring a path doesn't untrack it retroactively). Both are AI-assistant context files, not part of the app; untracked from the repo (still present locally, just no longer pushed).

## 1.7.7 - 2026-07-25

### Changed
- **The desktop TipTap toolbar (note editor, condensed mode, and checklist editor) got a real design pass instead of looking like a pile of icons someone forgot to finish styling.** Buttons are now grouped into logical clusters — marks, block type, lists, insert, align — separated by dividers that are actually visible, instead of one undifferentiated row where everything blurred together. The whole container went through two iterations: first an "elevated card" treatment with a shadow and rounded corners, which on review looked like a floating panel disconnected from the editor underneath it; then flattened to a borderless strip with just a single hairline border-bottom, so it reads as an attached header on top of the content instead of something hovering apart from it. The "Headings" button got a small dropdown chevron so it actually looks clickable. Mobile's toolbar was already fine and is untouched — all of this is scoped behind `@media (pointer: fine)`.

### Fixed
- **Checklist autocomplete suggested a completion the instant you clicked into an existing item, before you'd typed anything — and a stray click anywhere in the row could silently accept it, overwriting real content.** Example: items "AAA Beef" and "AAA" existed side by side; clicking into "AAA" alone (no typing) showed "AAA Beef" as a ghost suggestion, and a second, unrelated click submitted it. Suggestions now require actual typing in the current focus session — merely placing the caret in a row that happens to be a prefix of another item no longer counts. Both places this logic lives (`ChecklistEditor.tsx` for new/draft checklists, `NoteEditor.tsx` for existing ones) got the same fix.
- **Accepting a checklist autocomplete suggestion had no predictable, deliberate gesture.** Enter used to double as "accept the suggestion" whenever one happened to be showing, which meant Enter's behavior silently depended on hidden state. Enter now always just creates the next item. Accepting is now Tab on desktop (matching VS Code/Copilot-style inline-suggestion conventions — takes priority over the existing indent/outdent behavior only while a suggestion is actually showing, so it doesn't fight with checklist nesting) or tapping/clicking the ghost suggestion text on either platform. That click target is intentionally generous — anywhere from where the suggestion begins to the end of the row, across the row's full height — rather than the suggestion text's own tight glyph bounds, since a one- or two-character suggestion is nearly impossible to tap precisely otherwise.
- **Ghost suggestion text was too dark to read as a suggestion, especially in some themes.** Dropped from 90% to 40% opacity of the muted-text color so it reads as a faint, unconfirmed ghost instead of nearly-real text.

## 1.7.6 - 2026-07-23

### Fixed
- **New offline workspace showed a blank rectangle where a note card should be.** Switching to a brand-new offline workspace dragged stale shared-note placements along from the *previous* workspace, riding shotgun in the grid's `orderedIds` snapshot branch. The offline fallback in `refreshNoteShareState` then dutifully restored those ghosts instead of clearing them, so a blank skeleton card just sat there haunting the grid until the registry WebSocket got around to syncing online. Fix: `handleWorkspaceActivated` now resets `activeWorkspaceSharedPlacements` to `[]`, so a fresh `NoteGrid` instance stops inheriting some other workspace's leftovers.
- **Banner picker panicked with a raw "Failed to fetch" when offline.** Now it just says "You are offline." like a normal, well-adjusted UI element. If the banner list was already cached (localStorage or service worker), banners keep loading fine offline regardless.
- **The Notifications section was proudly displaying the literal string `common.offline`.** Turns out that i18n key never actually made it into `en.json`, `es.json`, or `FALLBACK_MESSAGES`, so `t('common.offline')` had nothing to return except its own key name back at us. It's defined now. Notifications and the banner picker both say the correct thing.
- **Banner picker offline mode was a lie — it still waited on the network even with a perfectly good cache sitting right there.** `listNoteBanners` now returns the cached list immediately (stale-while-revalidate) and quietly refreshes in the background. The cache is also warmed once right after login so the picker isn't empty-handed the very first time you go offline.
- **Clicking a link or @mention pointing at a trashed/deleted note either opened it anyway or just crashed.** `/api/notes/:id/access-check` now actually checks live Yjs metadata (in-memory doc if it's loaded, otherwise the persisted state) — the same trick the trash-empty endpoint and reminder trash guard already used. Now a mention chip to a trashed note shows a toast with a "Restore note" action instead of barging in, and a permanently-deleted note gets an honest "This note no longer exists." Both the rich-text mention chips and checklist-item preview chips funnel through the same gated `openLinkedNote` handler in `App.tsx` so this applies everywhere at once. Also fixed the browser history getting corrupted by pushing an entry even when navigation should've been blocked — it only pushes now when navigation actually happens.
- **Same bug, different door: an inbox @mention card for a trashed/deleted note opened it without asking.** The inbox's `onOpenNote` handler skipped the existence check that the note-link path already had. It now runs through the identical access-check gate — restore toast for trashed, "no longer exists" for gone-forever, and the useless inbox card auto-archives itself so it doesn't keep coming back like a bad habit. Cross-workspace/shared-placement cards are unaffected, and a trashed-but-not-emptied note can still be restored right from the toast.
- **Self-mentioning yourself in a note's very first save produced total notification silence.** The server intentionally holds off on mention notifications while `metadata.pendingNew` is set (nobody needs a ping for every keystroke of a draft), and only flushes the queue when `/api/notes/:id/flush-mentions` gets called — which normally happens via `closeNoteEditor`. The "Save" action on a brand-new note/checklist (`savePendingNewNoteAndClose`, and the drawing equivalent `saveDrawingEditor`) cleared `pendingNew` but never actually called flush-mentions, so a self-mention from before that first save sat queued server-side, going nowhere, until the note's WS room happened to disconnect. First-time saves now call `flush-mentions` immediately, same as closing an already-saved note always did.
- **Swiping an inbox card to archive it also, somehow, yanked the mobile sidebar open.** `App.tsx` has a document-level `touchmove` listener that opens the sidebar on a left-edge right-swipe (anything starting within 36px of the edge). `InboxView`'s own swipe handler didn't know that zone was spoken for, so a card swipe near the screen edge got claimed by both gestures simultaneously — chaos. Now the card swipe leaves anything starting in that 36px zone completely alone (no preventDefault, no stopPropagation) so it passes straight through to the sidebar gesture; past that zone, it calls `stopPropagation()` so its own swipe stops bleeding into the sidebar listener either. Two gestures, one screen, now properly divided instead of fighting over it.
- **Clicking an inbox card for a mention in a different workspace either crashed the app or opened a suspiciously empty note.** Inbox cards are cross-workspace by design — a mention from any workspace you're in shows up regardless of what's currently active. If there was no share-placement alias for the target note, `onOpenNote` fell back to opening it under whichever workspace happened to be active, which resolves to the *wrong* Yjs room entirely (`${activeWorkspaceId}:${noteId}` instead of `${notesActualWorkspaceId}:${noteId}`). Best case: an empty stub doc. Worst case: the server slaps back a "forbidden namespace" WS rejection and the app just dies. Now it confirms access first, switches the active workspace to the note's actual owner (reusing `activateWorkspaceFromSidebar`, same as the workspace switcher), and only then opens it — trashed/missing notes are still caught by the same gate as every other entry point.
- **Checklist drag ghost showed a fossilized @mention avatar and a checkbox that jumped sideways.** `@hello-pangea/dnd`'s `renderClone` fully unmounts the real row — including the live `ReferenceChip`/`useLiveUserAvatar` node view — and rebuilds a preview through a plain, non-reactive `renderRichPreview` helper. That helper painted avatars from `node.attrs.avatarUrl`, captured once at mention-insertion time and never touched again, so a profile picture change never made it to the drag clone. `renderRichPreview` now accepts the same `liveAvatarLookup` (from `useLiveAvatarUrlLookup`) that `NoteCard`'s static preview already uses. Also: the clone's checkbox was a bare `<input>` while the live row wraps it in a `.checklistCheckboxHitArea` label that CSS positions differently — the clone's checkbox now uses the same wrapper so it stops visibly shifting mid-drag.
- **New/draft checklists were quietly eating @mention and note-link chips out of row previews.** `ChecklistEditor.tsx`'s pre-save `renderRichPreview` had zero handling for `reference` nodes — a mention or note link in a collapsed/inactive row just vanished from the preview, only reappearing once the row got reactivated. It now renders the same reference chip (icon/avatar + label) as `NoteEditor.tsx`, live-avatar-lookup fix included; note-type chips render as static (non-clickable) since the draft flow has no note-navigation callback to hand off to yet.

### Fixed
- **Notes grid could scroll about half a screen past its actual content whenever a checklist card's completed-items dropdown was expanded — a known, annoying, load-bearing bug since v1.4.6, and the graveyard of several previous fix attempts.** The grid used to reserve a flat `50vh` of scrollable padding for as long as *any* completed section anywhere was open, leaving a standing dead zone below the last row like an empty parking lot nobody needed. Turns out that reservation only ever actually mattered at the exact instant a dropdown *collapses*: the grid shrinks in one layout pass, and if you're scrolled deep enough, the browser clamps your scroll position and every visible card jumps like it got startled. The buffer has to already exist at that moment — you cannot add it after the fact, the horse is already out of the barn. Expanding, on the other hand, only ever grows the grid, and growth below the viewport can't move anything, so it never needed a buffer at all. We were solving a problem that only existed on one side of the toggle. The buffer is now reserved synchronously only on collapse (sized to the collapsing card's own height, which always covers the shrink), trimmed down to the exact viewport overhang once the collapse has painted, and ratcheted monotonically to zero as you scroll away. Critically: the buffer only ever shrinks, and we never once write to `scrollTop` ourselves — which matters, because every earlier attempt that *did* try to reactively correct scroll position got into a shoving match with the OS's own momentum-scroll physics on iOS and oscillated like a caffeinated metronome. Nothing to fight this time. The real scroll container (usually the page; `.test-harness-root` on the installed iOS PWA) is found via the same walk-up-the-DOM trick as the note editor's `findScrollableAncestor`.

## 1.7.5 - 2026-07-22

### Changed
- **@mention scroll highlight redesigned to match the mobile FAB long-press pulse.** Same `cubic-bezier(0.2, 0, 0.8, 1)` easing, a white flash at 100ms, then the accent ring expands and dissolves — total runtime dropped from 2.4s to 1s. It also now waits for the smooth scroll to actually settle (500ms delay) before firing, so the burst lands at the chip's final resting spot instead of fading out mid-scroll like it gave up early.
- **Drawing editor mobile toolbar now scrolls horizontally** instead of running out of room. Fade masks on both edges hint that there's more to see. Palette, reminder, and collaborator buttons get appended to the end and reached by scrolling like everything else.
- **Drawing editor "More tools" dropdown now renders above the overlay, as intended.** The Frame / Embed / Laser picker is a React portal to `document.body` now, so it stops getting clipped by the toolbar's `overflow: hidden` scroll container.

### Fixed
- **Labels on a shared note would just permanently vanish.** The lazy cleanup effect that prunes stale label IDs (runs when a note opens) had no business running on shared Yjs docs, but it did anyway. When a collaborator opened the note, their *empty* label registry made every label ID — all belonging to the owner's workspace — look orphaned, and the effect happily wrote `[]` back over the top. The effect now skips any doc whose room ID isn't the current user's own workspace.
- **React error #185 crash when dragging shapes on a collaborative drawing.** The y-excalidraw binding calls `awareness.setLocalStateField("selectedElementIds", …)` on every Excalidraw `onChange`. Yjs awareness fires a `change` event even when nothing actually changed, so we got `_remoteAwarenessChangeHandler` → `updateScene({collaborators})` → `onChange` → repeat forever. A textbook infinite loop. The awareness object is now wrapped in a Proxy that de-duplicates `setLocalStateField` calls for `selectedElementIds`, which breaks the cycle before it starts.
- **Note card's 3-dot menu icon was riding a little too high on mobile.** After the 40×40 touch-target expansion in 1.7.1, the icon was dead-centered in the full button box (20px from the bottom) instead of tucked near the card corner where it belongs (~14px). Now anchored bottom-right with `align-items: flex-end` and mobile padding; desktop keeps its centered look inside the 50px hover-dock footer.

## 1.7.4 - 2026-07-19

### Added
- **Excalidraw drawing library now follows you across devices.** Custom shapes you add live server-side (`/api/drawing-library`) and load on every device tied to your account. Still loads from local cache when offline, because obviously.
- **Excalidraw library browser now actually works inside the PWA.** "Browse Libraries" routes the selected library back to the original editor via BroadcastChannel relay — handles both same-window in-place navigation (browser) and the cross-context relay-tab dance mobile PWAs need.
- **Avatar upload now works offline.** Cropped profile images apply immediately as a local `data:` URL and upload to the server in the background; if you're offline, the pending upload retries automatically once you're back.
- **Inbox now renders instantly on cold start.** Each filter tab's first page gets persisted to localStorage and shown immediately on open, before the server fetch even lands.
- **Mention notifications now wait until the editor actually closes.** @mention activities, invitations, and push notifications only fire when the last WebSocket client disconnects from a note room (or the editor explicitly closes). Type a mention, delete it, close the editor without saving — zero notifications, zero drama.
- **Mention role gets remembered within a session.** Mention the same person twice in one sitting and the second time skips the role picker, reusing whatever you picked the first time.
- **Server now waits patiently for PostgreSQL on reboot.** `dbInit.js` polls Postgres for up to 60 seconds on startup so the app can recover cleanly from a database restart without needing a manual app restart too.

### Fixed
- **Inbox badge was double-counting and going stale after archive.** Two separate bugs stacked on top of each other: (1) archive/read actions now wait for the server response before re-fetching the badge count, closing a race where stale data won; (2) the count endpoint now returns the nodeIds of unread mention activities so the client can immediately clear matching optimistic entries instead of counting them twice.
- **PWA update notice kept showing up every single reopen after you'd already updated.** When the installed version already matches the running version, the notification now clears itself. Shows at most once per upgrade, like it should have from the start.
- **Moving a note between workspaces duplicated inbox cards.** The move transaction now does delete-then-insert for `EntityReference`, `Activity`, and `NoteReminder` rows instead of assuming a clean slate, avoiding unique-constraint blowups when target rows already exist (note moved back, or a prior visit created them first).
- **`note_shared` inbox card kept reappearing after a cache clear or app update**, like some kind of notification zombie. On share acceptance, the server now immediately archives all `note_shared` activities for the acceptor, so it can't resurface on any later fresh fetch.
- **"Force clear all notifications" didn't actually reset the inbox badge.** The optimistic `pendingSelfMentions` list wasn't being cleared alongside the in-memory activity list. Now it is, and the badge actually drops to 0 like the button promised.
- **Mention activity wasn't archived when a share got accepted.** The acceptance endpoint now archives all `note_shared`-related activities targeting the acceptor, not just the one that kicked things off.
- **Self-mentions were being shown the role picker, which is a weird thing to ask yourself.** `authUserId` now gets forwarded to `ChecklistRowContent` and the TipTap reference extension so mentioning yourself skips the picker automatically.
- **Icons broke offline after a server restart.** Two bugs, one symptom: (1) the service worker's stale-while-revalidate strategy was evicting a perfectly good cached asset whenever a background revalidation returned a non-ok response (like a 502 mid-restart); (2) when a SW update installs while the server happens to be temporarily offline, assets that can't be fetched now get copied from the *previous* version's cache instead of silently dropped on the floor.
- **Drawing's anchor point jumped on the very first stroke.** `scheduleInitialViewportFit` now marks an empty canvas as already-fitted on open, so the first `onChange` doesn't trigger `scrollToContent` and yank the newly drawn element somewhere else.
- **Task list items were overflowing their container.** `min-width: max-content` on checklist rich-editor content divs is now `min-width: 0`, so long text actually wraps like text is supposed to.
- **Inbox avatar didn't update when a collaborator changed their profile picture.** Inbox activity cards now pull the actor avatar from the live avatar cache, so a profile-image change shows up immediately instead of on the next full reload.

## 1.7.3 - 2026-07-13

### Added
- **Note-link navigation now has a real back/forward history stack, across every platform.** Tapping a note chip (@reference, backlink) appends to an in-session note chain instead of just replacing whatever you were looking at. Android: system Back unwinds the chain one note at a time; the close/save button exits the whole chain in one shot (`history.go(-N)`). iOS/mobile: an explicit **← Back** button shows up above the note title whenever there's history to unwind. Desktop/browser: **← Back** / **Forward →** buttons in the editor header, plus `Alt+Left` / `Alt+Right` for the keyboard-shortcut crowd. Opening a note from the grid, inbox, search, or bubble view always starts a fresh chain — no inherited baggage.

### Fixed
- **Moving a note to another workspace duplicated inbox cards.** `server/apiRouter.js`'s move transaction now migrates `EntityReference` and `Activity` rows (the backbone of inbox mentions) to the new `sourceDocId`/`sourceWorkspaceId`. Without this, `_syncEntityReferences` found nothing on the other side and treated every @mention as brand new, minting a duplicate inbox card per collaborator.
- **Moving a note also silently dropped its reminders.** The move transaction now migrates `NoteReminder` rows too, so scheduled push notifications keep firing after the move like nothing happened.
- **Heading portal collapsed content and misaligned the toolbar dropdown** (welcome note / rich text editor). Clicking a heading now correctly highlights its level in the toolbar dropdown, and picking a heading type no longer collapses whatever's underneath the selection.
- **Image viewer closed itself on a downward swipe, whether you wanted it to or not.** That swipe-to-dismiss gesture is gone. Navigation controls (back, title, delete) now overlay the image with a dark-to-transparent gradient header, the image fills the full viewport on mobile, and desktop's max height goes up to `min(88dvh, 960px)`.

## 1.7.2 - 2026-07-13

### Fixed
- **PWA permanently claimed to be "version 1" in Android's app info screen.** `version` and `version_name` are now injected into the web app manifest from `package.json` at build time, so Android shows the actual semver instead of a lie.
- **Inbox badge double-counted pending self-mentions while online.** When `inbox_updated` fires and a fresh unread count comes in, the endpoint now also returns the `nodeId`s of every unread mention activity, and the client reconciles those against the optimistic `pendingSelfMentions` store immediately — clearing anything the server already processed. Badge stops inflating.

## 1.7.1 - 2026-07-13

### Added
- **New accounts get the Freeman BMRF Lab theme by default.** New registrations and post-cache-clear logins start there now instead of the generic dark theme.

### Changed
- **New-account defaults now get set server-side on first login.** Note card text size (85%), note editor text size (85%), max card height (400px), and condensed toolbar apply the moment a `UserDevicePreference` row is created — no UI fiddling required to get the intended starting point.

### Fixed
- **Pressing Enter on a checklist title didn't reliably jump focus to the first item.** Now it does, whether editing an existing note or making a new one; on an empty list it creates and focuses a blank item instead. Uses `editor.commands.focus()` via the TipTap API instead of a raw DOM selection, which was flaky on an empty ProseMirror doc.
- **Note card shrank after closing a checklist that had a blank item in it.** Blank items (created by pressing Enter and not typing anything) are now filtered out of the card preview, so `pruneEmptyChecklistRows` removing them on close doesn't change the card's height out from under you.
- **Checklist cards rendered too tall, then visibly shrank after switching views.** The row-height estimate for initial sizing was hardcoded at 26px, calibrated for 100% font scale. At 85% the real pitch is ~22px, so you'd get a visible snap. The estimate now derives from the live `--note-card-font-scale` CSS variable instead of a magic number.
- **Stale session cookie caused an FK constraint error after wiping the database.** `/api/auth/me` now clears the session cookie before returning `{ authenticated: false }` whenever it can't find a matching user (say, after a DB reset), instead of letting a stale JWT go on to blow up the next request with a foreign-key violation.
- **Note card's 3-dot menu hitbox was too small on mobile.** `.cardMenuButton` is now 40×40px (was 24×24px). Fat-finger-friendly.
- **Blue native touch highlight showed up on note list rows.** Added `-webkit-tap-highlight-color: transparent` to list and strip view rows.
- **PWA install prompt showed a generic 📱 emoji instead of the app icon.** Now shows `/pwa-192x192.png` like a real app.
- **Image sidebar was showing a redundant "Status: Ready" label.** Removed it. It was always ready. That's not information.

## 1.7.0 - 2026-07-09

### Added
- **Language picker on the register screen.** Pick a language during account creation and the whole UI translates immediately; the chosen locale gets sent along with the registration request.
- **Localized welcome note.** The feature-guide note every new account gets is now created in whatever language you picked. English and Spanish supported so far.
- **PWA install prompt after first login.** When a browser that supports app installation notices you've authenticated and the PWA is installable, a one-time dialog offers "Install Now" (fires the native install flow) or "Not Now." Shown once per user per device, never repeated once acknowledged — we're not that annoying.

### Changed
- **Welcome note — Markdown support.** The Note Types section now explains that Markdown syntax converts live as you type, and that pasted Markdown from anywhere converts automatically too.
- **Welcome note — Copy format options.** Explains that selected text can be copied as Markdown or Rich Text for pasting outside the app.
- **Welcome note — Collapsible Headings.** The "Collapsible Headings" heading is itself now collapsible, so you can just click the arrow and see the feature in action instead of reading about it. Also explains that a higher-level heading collapses everything below it at a lower level.
- **Welcome note — Auto-Scroll fix.** Corrected the description: it scrolls to the bottom of the note when opened, not after you check items off. We had it backwards.
- **Welcome note — Checklist Counts fix.** Rewritten for accuracy: click +1 to turn an item into a count item, use +/− to move the count, click the checkbox to turn it back into a normal item.
- **Welcome note — User Preferences section.** Added detail on text size, avatar upload, toolbar size, and card height/click-behavior preferences.
- **Welcome note — Mobile FAB section.** Explains that long-pressing the floating + button lets you drag it anywhere on screen.

### Fixed
- **Shared-device privacy: the user identity cache was leaking PII across logins — not great.** `userIdentityCache.ts` stored collaborator names, emails, and profile image URLs in `freemannotes.userIdentityCache.v1` with zero user scoping. A second person logging in on the same device could just see the previous person's contacts sitting there. `clearUserIdentityCache()` now wipes it (localStorage + in-memory) on logout.
- **Shared-device privacy: avatar URL cache had the same problem.** `userAvatarCache.ts` stored userId → profile image URL in `freemannotes.userAvatarCache.v1`, unscoped. `clearUserAvatarCache()` now wipes it on logout too.
- **Shared-device privacy: drawing thumbnail cache leaked note images across logins.** `drawingThumbnailStore.ts` stored base64 thumbnails from the previous user's notes in an unscoped `freemannotes.latest-drawing-thumbnails.v1`. `clearDrawingThumbnailLocalCache()` now clears the localStorage warm-start snapshot on logout. (IndexedDB is left alone — server access is already gated by workspaceId there.)
- **Shared-device privacy: Excalidraw's shape library leaked across logins.** `DrawingEditor.tsx` stored custom shapes in an unscoped `freemannotes:excalidraw-library`. Now scoped per-user as `freemannotes:excalidraw-library:<userId>`, with a one-time migration that moves any existing data from the legacy key into the new one on first open.
- **Shared-device privacy: the admin user cache leaked every registered user's PII, to any admin who happened to share the device.** `UserManagementModal.tsx` cached the full admin user list (names, emails, roles) in an unscoped `freemannotes.adminUserCache.v1`. `clearAdminUserCache()` now wipes it on logout.
- **FAB ghost-clicks: hidden action buttons kept receiving pointer events they had no business receiving.** When the FAB was collapsed, its four action buttons were invisible but fully clickable — tapping in that dead-looking space could silently fire note creation or another action out of nowhere. Fixed by scoping `pointer-events: auto` so it only applies when `.mobile-fab-stack.is-open`.

## 1.6.9 - 2026-07-09

### Added
- **Draggable mobile FAB.** Long-press the floating action button (500ms) to enter drag mode, release to drop it anywhere on screen. Position is saved per user + device to `freemannotes.fabPosition.v1` in localStorage using viewport-relative fractions, so it survives rotation and different device sizes without getting lost off-screen. The action pill stack adapts automatically — opens downward when the FAB is in the top half, extends rightward when it's on the left. Extracted out of the `mobileFabOverlay` useMemo in `App.tsx` into its own `MobileFab` component (`src/components/MobileFab/MobileFab.tsx`).
- **Long-press ring animation, because why not make it satisfying.** A two-layer SVG ring traces clockwise from 12 o'clock as you hold the FAB down — a wide glow layer lagged 40ms behind gives it a trailing-comet look. The button compresses to `scale(0.9)` during the hold, spring-pops to `scale(1.12)` at the 500ms threshold with a haptic pulse, and finishes with a ring-explosion exit (expands + flashes white + fades). Pure CSS (`@keyframes fab-ring-charge`, `fab-ring-fire-exit`, `fab-ring-fire-stroke`) — no animation library needed for something this small.

### Fixed
- **First tap after dragging the FAB got silently eaten.** After a drag that moved the pointer significantly, the browser doesn't fire a `click` following `pointerup` — so `wasJustDraggingRef` never got cleared and quietly ate the next legitimate tap. Now the stale flag resets at the start of every `pointerdown` instead of waiting around.
- **Sidebar swipe opened while dragging the FAB near the left edge — two gestures walked into a bar, only one left.** The app-level sidebar swipe detector listens on `document`, and even with pointer capture active it kept firing during FAB drag. `MobileFab` now adds a capture-phase `touchmove` listener with `preventDefault()` for the entire duration of both the long-press charge and the active drag, blocking any competing gesture handler cold.

## 1.6.8 - 2026-07-09

### Fixed
- **Holding down backspace in the note editor could crash the whole thing with "Maximum update depth exceeded."** Three `useSyncExternalStore` subscriptions in `NoteCard` were each calling `onStoreChange()` synchronously on every single Yjs `afterTransaction` event. Hold backspace and y-prosemirror fires roughly 30 transactions a second — more than enough to blow past React's 50-render depth limit and crash the UI outright. All four Yjs-driven card preview subscriptions (`useTextNoteRichPreview`, `useChecklistItems`, `useDrawingThumbnail`, `extractedLinks`) are now RAF-throttled, coalescing rapid transaction bursts into at most one React re-render per animation frame. `useChecklistItems`'s cache still updates eagerly/synchronously so the snapshot stays fresh even though the render itself is deferred.
- **Unpinning a note made it vanish and then fly back to wherever it used to live.** Pin state is user-scoped and stored separately from the canonical Yjs `noteOrder`. Unpin a note and `pinnedFirst()` (applied at render time) yanked it from the top, sending the card flying back to wherever it sat in the pre-pin order — visually jarring, not what anyone wanted. Now, unpinning writes the note's current visual position (index 0) into the canonical `noteOrder` via a Yjs transaction, treating the unpin as an implicit "actually, keep it right here" move. Works from both the card more-menu (`NoteGrid`) and the open editor toolbar (`App`).
- **Navigating to a linked note on mobile flashed the keyboard open and shut, for no reason anyone asked for.** Tapping a note chip (@reference) triggered `pointerdown` focus on the TipTap `contentEditable` before the click handler even ran, popping the software keyboard briefly before the old editor unmounted. `handleReferenceClick` in `RichTextEditor` now blurs the active element synchronously at click time, before the async access-check fetch, so the keyboard starts dismissing right away instead of after navigation finishes.
- **The notes grid was visible through the "Loading editor" overlay during note-to-note navigation** — not exactly the polished feel we were going for. The loading placeholder used `var(--color-overlay)` (45% opacity) as its background, so the grid bled straight through. Now opaque `var(--color-surface)`. Same fix applied to `DrawingEditor`'s Suspense and error-boundary fallbacks.
- **Notes grid was also visible behind the new editor on the very first render frame, mobile only.** `.fullscreenOverlay` uses `var(--color-overlay)` (45% opacity), which is fine once the editor card fills the viewport — except on the first paint frame, before the card has measured its own height, leaving the semi-transparent background exposed for one frame. Mobile now gets an opaque `var(--color-surface)` override, killing the single-frame grid bleed on editor open.
- **Six pre-existing TypeScript errors in `NoteEditor.tsx` and `NoteCard.tsx`, finally dealt with.** (1) `mediaSheetStyle` cast to `React.CSSProperties` to allow CSS custom property keys; (2) a `readonly ChecklistItem[]` snapshot cast to satisfy a mutable undo stack slot; (3) `titleFieldRef` typed as `(HTMLTextAreaElement & HTMLInputElement) | null` since the ref attaches to both element types depending on branch, and the intersection keeps every used method (`scrollHeight`, `setSelectionRange`, etc.) type-safe on both; (4) `getChecklistItemRichPreviewJson`'s parameter widened to accept `Y.Map<any> | null` with an early-return guard, closing off a potential runtime throw when a checklist item's map is absent; (5) `isElementLayoutMeasurable` now returns a type predicate (`element is HTMLElement`) so TypeScript actually narrows `card` after the guard; (6) swapped a `for...of` over `NodeListOf<HTMLElement>` for `Array.from(textNodes)` for compatibility.

## 1.6.7 - 2026-07-08

### Fixed
- **Inbox cards disappeared entirely when the device went offline** — the feed just blanked to "Sector clear" even with existing unread cards sitting right there. The filter-change effect cleared `activities` before fetching, and the offline fetch returned nothing, so the list stayed empty. `InboxView` now keeps a per-filter in-memory cache (`cacheRef`); tab switches show cached activities immediately, a background fetch refreshes when online, and offline just keeps showing the last-known state instead of nothing.
- **Switching inbox tabs caused a "Loading" flash and, offline, an indefinite freeze.** Every tab press blanked the list and spun a loader for the full network round-trip — and offline, that spinner just never went away (browser-level request timeout). The loading spinner is now suppressed whenever the filter already has cached data, and a 5-second `AbortController` timeout is applied to every fetch so the UI always resolves promptly no matter what.
- **@mention chip pulsed every single time a note was opened after inbox navigation, even long after the mention had been seen.** Clicking an inbox activity card sets `pendingMentionScrollNodeId` to scroll the editor to the chip. That value was only cleared by the explicit close-note path, not the mobile back-button path (`applyOverlaySnapshot`), so it stuck around and re-pulsed the chip on every subsequent open. A `useEffect` watching `selectedNoteId === null` now clears the scroll nodeId whenever the editor closes, no matter how it closes.
- **@ mention dropdown was empty on cold start + offline.** `UserReferenceProvider` fell back to an empty list when the workspace members LS cache was absent (cleared, or first session before the proactive fetch finished). The workspace list LS cache (`freemannotes.workspaceListCache.v1.<userId>`) — already used to populate the sidebar offline — happens to contain `ownerUserId`, `ownerName`, `ownerEmail`, and `ownerProfileImage` for every workspace you belong to. `initWorkspaceMembersCacheForUser` now falls back to that secondary source, so workspace owners show up in the @ dropdown under the same offline conditions the sidebar already handles.

## 1.6.6 - 2026-07-07

### Fixed
- **Offline self-mentions came back from reconnect with a broken avatar.** Mention yourself while offline, and the Yjs state syncs back to the server on reconnect via `messageYjsSyncStep2`. The server only called `recordDocUpdate` (which sets the activity's actor ID) for `messageYjsUpdate` messages, leaving `actorId = null` for sync-back updates — so the Activity row got created with no actor, and the inbox card showed initials instead of your face. `recordDocUpdate` is now also called for `messageYjsSyncStep2`, since the authenticated WS connection's userId is unambiguously the author of those accumulated changes.
- **Offline self-mentions also produced zero notification, full stop.** The server-side activity pipeline only runs on WS sync, so a self-mention created offline just went nowhere. Now an optimistic pending notification gets created client-side the instant you insert an @self chip — it appears at the top of the Inbox feed with your current avatar and the note title, and gets swapped for the real server Activity on reconnect (matched by the reference node's UUID). Clicking or swiping the pending card opens the note / dismisses it like normal. Entries persist to userId-scoped localStorage so they survive page reloads while offline.
- **The bell notification panel hid the inbox section entirely while offline, even with pending self-mention badges actively showing.** `ShareNotificationsModal` was getting `inboxUnreadCount` straight from the server (always 0 offline), so the inbox preview vanished right when it should've shown pending mentions. The prop now includes the pending self-mention count too.
- **@ mention dropdown was empty after a cache clear + going offline.** `UserReferenceProvider` only held workspace members in an in-memory module cache, wiped on every reload and never populated proactively. After a cache clear, typing `@` offline returned nothing until you'd typed `@` at least once while online first. Workspace members are now persisted to userId-scoped localStorage (`freemannotes.workspaceMembersCache.v1:<userId>`) and restored on login (`initWorkspaceMembersCacheForUser`), with a proactive background fetch on every login so the cache is warm before you ever type `@`. `refreshUserAvatarsCache` also stopped pre-clearing the cache before fetching — it updates in place now so the dropdown is never briefly empty mid-session.

## 1.6.5 - 2026-07-05

### Added
- **Import system.** Notes can now be imported from Google Keep Takeout ZIPs, plain Markdown files, and a few other formats. A new import UI (`ImportModal` → `ImportVerificationModal`) parses the archive, previews the notes, and writes them out as real Yjs documents. After import, a full-screen "Syncing notes…" overlay with a live progress counter covers the grid until every WS doc is confirmed received — the shimmer stall timeout is stretched to 3 minutes for freshly-imported workspaces so the grid never shows itself half-loaded.
- **Export note.** New "Export note" action in the card more-menu. Rich-text and checklist notes export as Markdown; drawings export as native Excalidraw JSON.
- **Welcome note for new users**, so first login doesn't land on a completely blank, faintly judgmental grid. `server/seedWelcomeNote.js` inserts a pre-written rich-text note on account creation — non-fatal if seeding fails, registration still succeeds.
- **Freeman theme family.** Six new Half-Life–inspired themes under a "Freeman" category in Appearance: Black Mesa, Xen, City 17, G-Man, Combine, and Freeman. Labels drop the redundant "Freeman:" prefix in the picker list.
- **Live avatar updates.** Profile picture changes now propagate in real time to every @mention chip and note card preview, no reload required. `liveUserAvatarCache.ts` is a reactive module-level store; `useLiveUserAvatar` (per-user, `ReferenceChip`) and `useLiveAvatarUrlLookup` (global, `NoteCard`) subscribe at different granularities to keep re-renders sane. `profileRouter.js` now emits `changedUserId` + `profileImageUrl` in the workspace metadata event so every connected client updates immediately.
- **Rich-text link menu with heading anchors.** The toolbar's link button opens a floating menu showing the current href plus every heading in the document as a clickable anchor target. Clicking one sets the link to `#slug` (GitHub-style slugification). Positions itself above the keyboard on mobile. Slugs resolve against the live ProseMirror doc rather than DOM IDs, avoiding timing dependencies on the MutationObserver.
- **In-editor TOC navigation.** Opening an editor with a pending mention scroll (`scrollToMentionNodeId`), or activating a `#slug` link inside the editor, triggers `scrollToSluggedHeading`, which walks the ProseMirror tree, finds the matching heading by slug, and scrolls to it. The editor blurs before scrolling on mobile so the browser's cursor-chase doesn't fight the programmatic scroll.
- **Inbox scroll-to-mention.** Clicking "View" on an inbox activity card with a `deepLink.nodeId` now passes `scrollToMentionNodeId` into the editor, which scrolls to and highlights the @mention node automatically.
- **Self-mention shortcut.** Mentioning yourself in the @ dropdown skips the role-picker and inserts the chip directly as EDITOR.

### Changed
- **Sidebar "Notes" entry now shows the workspace name.** The generic "All Notes" entry now displays the active workspace name with a small "WORKSPACE" eyebrow label above it. Bubble view keeps "All Notes" since it spans everything.
- **Scope chip label simplified.** No more "All Notes / Workspace Name" — just the workspace/path string, matching the sidebar change above.

### Fixed
- **"Move to Trash" reopened the note editor on mobile, which is the opposite of what trashing a note should do.** On coarse-pointer devices, `NoteCardMoreMenu` pushes a `{__moreMenu}` history entry; its cleanup calls `history.back()`, which fires a `popstate` that raced with `closeNoteEditor()`. The popstate handler now checks whether the note being restored is already trashed in its Yjs doc — if so, it applies a grid snapshot instead and `replaceState`s the stale overlay entry so forward/back navigation stays clean.
- **TOC fragment links in note card previews triggered a full navigation** instead of, you know, scrolling. Clicking a `#heading-id` link resolved against the outer document and reloaded the page. `getSafeHref` now blocks any href starting with `#`; these render as non-interactive styled text instead. Heading navigation is exclusively handled by the in-editor link menu now.
- **Shared-device privacy leak: @ mention suggestions.** `priorCollaboratorsApi.ts` stored collaborators under a flat, unscoped `freemannotes.priorCollaborators.v1` key that survived across user sessions. A new user on the same device could see the previous user's contacts in the @ dropdown, both from localStorage on cold load and from the in-memory module cache within the same tab session. The localStorage key is now user-scoped (`freemannotes.priorCollaborators.v1:<userId>`); `initPriorCollaboratorsForUser(userId)` runs on every login, `clearPriorCollaboratorsCache()` + `invalidateWorkspaceMembersCache()` run on logout, and the old unscoped key gets deleted on first login to mop up any data that already leaked.

## 1.6.4 - 2026-06-28

### Added
- **Inbox view and the @mention activity system.** Collaborators can now @mention each other inside rich-text notes, checklist items, and quick reminders. Mentions create a real-time inbox card for the mentioned user — an "Accept & View" button when access needs granting, or a plain notification when they already have access. Assignments (a mention next to a checkbox) surface as `assignment_created` cards. Accessible via the new Inbox nav button with a live unread badge.
- **Bell notification panel now shows an inbox teaser.** When the badge count includes unread inbox items, clicking the bell shows a compact "N unread mentions & assignments" card with an "Open Inbox" button — no more confusing "No notifications right now" while the badge is sitting there non-zero.
- **Draft-gate for @mentions.** Push notifications and inbox cards for @mentions are suppressed while a note is still unsaved (pending new). Mentions only get processed on save; discard a draft and it produces zero notifications, as if it never happened — because for notification purposes, it didn't.

### Fixed
- **"Accept & View" button was missing on assignment cards.** Inbox cards for `assignment_created` activities (a mention beside a checkbox in a checklist or rich-text task item) weren't showing the button. `showAcceptBtn` now includes `assignment_created` alongside `mention`.
- **Notification badge was double-counting mention invitations.** They were being counted in both `pendingShareNotificationCount` (via `/api/note-shares/invitations`) and `inboxUnreadCount`. The invitations endpoint now excludes `source: 'mention'` invitations from `pendingCount`, since those are already surfaced through the inbox.
- **"Clear all" in the inbox left a stale badge count behind.** The old `archiveAll` handler only sent the currently-visible page of activities to `/api/inbox/archive` — if you were on the "assigned" tab, unread items on "mentions" and "all" never got archived, and the badge stayed stubbornly positive. A new `POST /api/inbox/archive-all` endpoint archives every non-archived activity for the user in one transaction, no page-scoping gotchas.
- **User A didn't get real-time inbox updates when User B accepted a share.** After `emitNoteShareAcceptedActivity`, the server now also broadcasts `reason: 'inbox_updated'` via `onWorkspaceMetadataChanged` targeted at the inviter's userId, so their client re-fetches the inbox count without needing a page reload.
- **App icons and the inbox icon broke offline.** The header logo and inbox nav icon (`/icons/*.png`) were routed through `cacheFirstImage` in the service worker, which only checks `IMAGE_CACHE` with no fallback to `APP_SHELL_CACHE` (where `precacheAppShell` actually stores them on install). These paths are now classified as static app-shell assets via `isStaticAssetRequest`, routing through `staleWhileRevalidate` with a fallback to `APP_SHELL_CACHE` — available offline even on the very first use after install.

## 1.6.3 - 2026-06-26

### Fixed
- **Drawing images disappeared on reopen, as if they'd never been drawn.** Images added via the Excalidraw image tool were blank when the drawing closed and reopened. `ExcalidrawBinding` (which calls `api.addFiles`) only runs when a WebSocket awareness object is available, so offline or slow-connect reopens never got their files restored. A new `useEffect` on `[api, yAssets]` calls `api.addFiles` as soon as Excalidraw mounts, covering both the case where IDB already applied its state and the async case where IDB loads after mount via a `yAssets` observer.
- **Android hyperlinks discarded unsaved note data.** Tapping a hyperlink in an unsaved note editor while in Android standalone (PWA) mode navigated the WebView in-place (`target="_self"`), wiping all React state. Pressing back landed on a blank app. `getExternalLinkTarget()` now always returns `"_blank"`, opening links in a Chrome Custom Tab and leaving the PWA intact behind it.
- **Grouping filter chip label showed up blank.** Applying a group-by filter from the sidebar showed an empty chip at the top of the grid. `ScrollingScopeChipLabel` renders `chip.value` (scrolling part) and `chip.title` (static prefix), but the grouping chip was only setting `chip.label`. Added `title` and `value` fields to match the contract every other filter chip already followed.
- **Background scroll leaked through modal overlays on touch devices.** Touching the dim background beside a modal scrolled the notes grid behind it, which felt broken even though technically nothing was. Added `touch-action: none` to the overlay element in `PreferencesModal` (main overlay + the `subOverlay` covering User, Appearance, Note Management), `SendInviteModal`, `MetadataModal` (shared by Manage Labels/Collections), and `WorkspaceSwitcherModal`. `touch-action` doesn't inherit, so each modal's children keep their normal scroll behavior.
- **Cross-column drag reverted to the original position — a dead-zone no-op that looked like a bug even when it technically wasn't one.** The drag preview showed the right insertion point but snapped back on drop whenever the destination's row-major index in `flattenColumns` happened to match the note's existing canonical position, since `applyTierReorderToCanonicalVisible` produced an unchanged order and the Yjs write got skipped entirely. Fixed with a cross-column swap fallback: when the post-drag flattened order equals the pre-drag canonical order but the note's column changed, the dragged note swaps with whatever note occupied that column slot before the drag.

## 1.6.2 - 2026-06-24

### Added
- **PWA session restore after page discard.** Android/iOS can silently kill the PWA process while backgrounded (`sessionStorage` dies, `localStorage` survives). `src/core/sessionRestore.ts` writes the open note to `freemannotes.session-restore.v1` on every navigation change; after auth completes, a once-per-session effect re-opens the note if the stored workspace matches. Cleared on sign-out. Needs a local test to believe: open a note, background the app 5–10 min, come back — should restore instead of dumping you on the grid.
- **SW debug logging.** Service worker lifecycle events (install, activate, cache hits, update checks, navigation) now get captured to localStorage and surfaced in Preferences → Developer Tools (10-tap dev mode). Buttons for enable/disable, copy log to clipboard, clear log. Documents PWA reload regressions without needing DevTools plugged in. Full event reference lives in `CONTRIBUTING.md`.
- **i18n for the developer tools UI strings.** All the dev tools panel labels now use `t('prefs.devTools*')` keys instead of hardcoded English. Spanish translations added, fallback entries added to `FALLBACK_MESSAGES`.

### Fixed
- **Deleting a label left stale chips scattered across notes.** Deletion only removed the label from the registry and the one note open in the labels modal — every other note kept the chip visually, forever. `handleDeleteLabel` now iterates every loaded note doc via `manager.peekDoc` after the registry delete and strips the label everywhere. A `useEffect` on `openDoc` does lazy cleanup for docs that weren't in memory at delete time, pruning any IDs no longer present in the registry on note open. The first-click confirmation button now shows the affected note count from the workspace render snapshot.
- **Same story for collection deletion.** `handleDeleteCollection` clears `collectionId` across all loaded docs; lazy cleanup prunes stale IDs on open. `window.confirm` now includes the note count: `Delete "{name}"? {count} note(s) in this collection will be unassigned.`
- **Label/collection duplication when moving notes into an offline workspace.** If the target workspace had never opened a WS session (e.g. created while offline), its labels/collections registry had no live doc and no DB row. The server created new Yjs `Y.Map` entries per remapped label/collection; when the offline client later synced, Yjs's append-only `Y.Array` kept both — duplicates. `loadWorkspaceDocRow` now returns `wasEmpty`. `ensureTargetLabelIdsForMove` and `ensureTargetCollectionIdForMove` accept `targetWasEmpty`; when true and the client supplied a `preferredTargetIdsBySourceId` entry, they use the preferred ID directly and skip writing new Yjs entries. The empty registry also stops getting persisted to DB, so a blank server snapshot can't clobber the client's offline state on sync.
- **Undo/redo re-opened the software keyboard on mobile, which is not what "undo" implies.** The bottom-left FAB undo/redo buttons (visible only when the keyboard is dismissed) called `.chain().focus()`, re-focusing the editor and popping the keyboard right back up. Separate no-focus variants (`handleTextUndoNoFocus`, `handleTextRedoNoFocus`, `handleChecklistPrimaryUndoNoFocus`, `handleChecklistPrimaryRedoNoFocus`) now drive the FAB buttons specifically. The in-keyboard TipTap toolbar undo/redo still calls `.focus()`, since that one's supposed to.

## 1.6.1 - 2026-06-22

### Added
- **Sidebar reminders "All" section.** New `has-reminder` filter mode surfaces every note in the workspace with any reminder set, regardless of due date. Shows up first in the Reminders sidebar group.

### Changed
- **Masonry tail-balanced column layout.** Column slot allocation now starts from round-robin sizes, then iteratively transfers one slot from the tallest column to the shortest (up to 4 passes, 150px minimum imbalance threshold). Only the bottom rows of the tallest column ever move — canonical note order and the `flattenColumns === renderedIds` invariant both stay intact. Fixes the uneven columns that showed up once canonical order got unified across device widths.

### Fixed
- **Notes grid scrolled during modal open/close on desktop, then snapped back — visually unsettling for no functional reason.** Opening a modal (image upload, label, collection, move, collaborator) while scrolled down would visibly scroll the grid, then snap back on close. `useBodyScrollLock` now applies `html/body overflow:hidden` via a JS inline style guarded by a `pointer:fine` media query; Chrome desktop preserves `window.scrollY` under `overflow:hidden`, so the grid position just stays put. Mobile unaffected (touch-action only there).
- **Preferences modal Back button was a bare, unstyled `←`.** User and Appearance sub-sections referenced an undefined `iconButtonLeft` CSS class. Replaced with a proper `← Back` text button in `.subFooter`, matching every other section.
- **Preferences Notifications Back button was hidden behind scroll on mobile.** It sat inside the scrollable recent-deliveries area, unreachable without scrolling all the way down. Now sits in a `position: sticky; bottom: 0` footer outside the scroll container. Recent delivery log capped to 4 entries everywhere.
- **Checklist autocomplete ghost text overflowed the note card.** Long suggestions ran across multiple lines. Now capped at 2 lines with `…` via `-webkit-line-clamp: 2`.
- **Android camera activity hid the media handle.** Camera and file-picker transitions on Android cause a transient Visual Viewport shrink that `useKeyboardHeight` was misreading as a software keyboard, collapsing the media sheet. `mobileKeyboardOpen` is now a `useMemo` that additionally requires focus inside the editor overlay and no image-upload modal open, filtering out the false-positive shrinks.
- **Bottom-dock Add Image button skipped the media sheet entirely on mobile.** Tapping it launched the upload modal directly, so the sheet stayed closed after confirming the upload. The handler now expands the media sheet before calling `onAddImage`, so it stays visible post-upload like it should.

## 1.6.0 - 2026-06-21

### Added
- **BubbleView `notesStable` flag.** `useBubbleNotes` now returns `{ notes, notesStable }`. Gates `stableFilteredNotes` updates and CSS transition enablement so nothing repacks or snaps while inactive workspaces are still streaming in from IDB.
- **BubbleView `layoutChangeKey`.** Encodes `${containerWidth}:${Math.round(effectiveZoom)}`; the disable `useLayoutEffect` fires on this key so zoom-slider drags and window resizes snap bubbles immediately, while score-driven repositioning keeps its slow, organic transitions.

### Changed
- **BubbleView debounce raised from 120ms to 5,000ms.** Score buckets only change on ≥5-min granularity anyway, so the longer debounce batches rapid Yjs `updatedAt` writes during collaborative editing without losing any actual scoring signal.
- **BubbleView content/checklist Yjs observers removed.** `onContentChange` and `onChecklistChange` were firing on every keystroke without affecting scoring at all — dead weight. Only `meta.observe` and `titleText.observe` remain wired in `useBubbleNotes`.
- **BubbleView `cloudRef` / `hasMeasuredCloud` — now ResizeObserver-only.** The synchronous pre-warm call no longer sets `hasMeasuredCloud=true`; only the ResizeObserver callback does, so bubbles never position against a width the browser hasn't actually finalized yet.
- **BubbleView size-class gate for `stableFilteredNotes`.** `packedLayout` deps now use `stableFilteredNotes` (updated only when `notesStable=true` and a size class actually changed) instead of raw `filteredNotes`, eliminating streaming repacks and minor-EMA micro-repositioning that nobody asked to see.
- **BubbleView CSS transitions slowed way down, on purpose.** `.cloudItem` width transitions went from 640ms cubic-bezier to 2,500ms/4,000ms ease-in-out so score-driven drift reads as imperceptibly slow rather than "why is this bubble twitching."
- **BubbleView two-`useLayoutEffect` pattern.** The disable effect reacts to `layoutChangeKey` only (not `notesStable`); the enable effect requires both `hasMeasuredCloud` and `notesStable`, with a `requestAnimationFrame` delay before enabling transitions.
- **BubbleView CSS overflow fix.** Removed `overflow-x: hidden; overflow-y: visible` from `.cloud` and `.container` — the CSS spec quietly computes that pair as `overflow-y: auto`, creating a scroll container that clipped transitioning bubbles and produced spurious scrollbars nobody wanted.
- **Camera capture button in `NoteImageUploadModal`.** Swapped a hand-drawn CSS button (nested spans + circle CSS, a whole ordeal) for `<img src="/icons/Capture.png" />`. Sometimes an image is just easier.
- **`PreferencesModal` X button now closes instantly.** The root modal X calls `onCloseDirect` (via `commitOverlaySnapshot('replace')`) instead of `history.back()`, killing the extra back-navigation step nobody wanted.
- **`PreferencesModal` sub-section X now closes the entire modal.** New `onCloseAll` prop — sub-section X closes everything instead of just bouncing back to the list.
- **`PreferencesModal` Back button relocated to the footer.** Moved from the top-left header to a `← Back` button in `.subFooter`, bottom-left, matching the sub-sections pattern established elsewhere.
- **`PreferencesModal` About section icons.** Switched from PNG imports to static `/icons/` URL paths — fixes broken images in production builds.

### Fixed
- **Collaborators stopped appearing in the sidebar after a note move.** `handleMoveNote`'s success path now calls `bumpCollaborationRefreshToken()`, forcing the sidebar to reload collaborators for the note's new workspace location.
- **BubbleView bubbles flickered on every single collaborative keystroke.** Content and checklist observers removed from `useBubbleNotes`; the 5s debounce now batches remaining metadata changes instead of reacting to every character typed.
- **BubbleView streaming-load jitter.** `stableFilteredNotes` stays frozen while `notesStable=false`, so no partial repacks happen while individual workspaces load in parallel.
- **BubbleView snap-on-view-switch (bubble→list→bubble).** `hasMeasuredCloud` is now only set from the ResizeObserver callback, never the synchronous pre-warm, so bubbles never position against a stale width before layout is actually final.

## 1.5.9 - 2026-06-20

### Fixed
- **List/strip view scroll jumped to the top after drag-and-drop, undoing the whole point of scrolling down.** Two-part fix: (1) `dragColumns` in `NoteGrid` now uses `renderedIds` (which includes the pending committed order) instead of stale `visibleIds` when the drag preview clears, so row order stops reverting at drop; (2) `NoteListView` keeps window virtualization enabled during drag — toggling it off remounted the whole list, collapsed document height, and reset `window.scrollY` in the process. Neighbor shift animations now run via document-space flip on mounted rows instead, with wider overscan during drag/drop settle.

## 1.5.8 - 2026-06-20

### Added
- **Bubble view float animation restored.** The `bubbleFloat` keyframe, per-bubble `--bv-float-duration`/`--bv-float-delay` CSS variables, and hover `animation-play-state: paused` were all still intact — a stray `animation: none` added during virtualization work had just silenced them. Restored to `animation: bubbleFloat …`. Sometimes the fix really is that boring.

### Changed
- **Excalidraw editor defaults.** New drawings now open with Nunito as the default text font, thin stroke width, architect sloppiness (0), and sharp edges. Existing drawings keep restoring their own saved `appState` — nothing retroactive here.

### Fixed
- **Excalidraw drawing anchor landed at the wrong position.** The `syncViewportOffsets` effect that keeps Excalidraw's `offsetTop`/`offsetLeft` in sync with the canvas's real viewport position was guarded on `usesMobileEditorLayout` only, so on desktop the offset just stayed at 0 — first-click anchors landed at some incorrect scene position, usually dead center of the screen. Guard removed; sync now runs on every device type.
- **List view untitled notes showed nothing instead of `(untitled)`.** Now shows the localized `(untitled)` label in both list and detailed-list views, matching note card and search behavior.
- **List view drag ghost didn't match the real note row.** Ghost icon, title, content, and 3-dot menu now exactly mirror the live row layout for all note types (text, checklist, drawing) in both list views.
- **Mobile FAB vanished after a banner image change + sidebar open — a weird combo bug.** `NoteBannerPickerModal` now pushes a `__noteBannerPicker` history entry on mobile; `App.tsx` recognizes it as a dismiss-layer state and corrects a stuck `isMobileSidebarOpen: true` condition that was blocking the FAB.
- **"Move to workspace" modal allowed background scroll.** `useBodyScrollLock` added to `MoveNoteModal`, so the note grid stops scrolling behind the modal on iOS and desktop.
- **Note banner warm-start pop-in / stale-removal.** A `noteBannerWarmCache` (localStorage) now gets written at every banner assignment and read by `createSnapshotDocFromWorkspaceRenderSnapshot`, ensuring the correct banner state is present on the very first paint of a warm restart.
- **Cold-start drag animations didn't work on the first drag after boot.** `cardPositionAnimationsReady` now bypasses startup gates whenever a drag is active, so neighbor cards animate correctly on the very first drag after a cold boot instead of just teleporting.

## 1.5.7 - 2026-06-15

### Added
- **`noteCardDragMediaRetention` module.** Retains blob URLs for image/drawing card previews for the duration of a grid drag, so cross-column remounts don't revoke URLs the markup ghost is still holding onto.
- **Collapsible heading section-boundary test.** `tests/collapsible-heading-boundaries.test.js` covers collapsible-only section ownership, nested collapse, and markdown-it `horizontalRule` ad blocks between headings.
- **i18n locale key rule for agents.** `.cursor/rules/i18n-locale-keys.mdc` (local only); workflow documented in `memory/i18n.md`.

### Changed
- **Drawings panel tab now lists the drawing's name and relative created date** instead of the generic "Drawing preview ready" / element-count copy.
- **Search results and filter chips now use i18n for `Collection:` / `Label:` prefixes** (`search.collectionPrefix`, `search.labelPrefix`, `search.matchCollection`, `search.matchLabel`; en + es).

### Fixed
- **Cross-column note-card drag was dropping media previews mid-flight.** Blob URLs are now retained during drag and revoked only after drop-settle; `NoteCard` defers revoke while retention is active.
- **Drag-start flash on media/drawing cards.** The grid drag ghost now uses a synchronous HTML markup snapshot only — never a live `NoteCard`, never `placeholderHiddenDragId` (that path was duplicating the card in the grid, which explains a lot).
- **Desktop search clear control had gone missing.** The × button clears the search bar and results again, on both desktop header and mobile search overlay.
- **Collaborator modal layout shifted right on open.** Removed a syncing label that was shifting layout; accordion manage sections now stay mounted until access resolves (`showManageSections`); cached share links hydrate in `useLayoutEffect` before paint so link rows don't pop in one at a time like a slot machine.
- **`SendInviteModal` prior collaborator suggestions on focus.** The identifier field now shows the privacy-scoped suggestion list on focus, matching `CollaboratorModal` behavior.
- **Collapsible heading section boundaries.** Collapsed sections now end at the next **collapsible** heading of the same or higher level — non-collapsible headings no longer break multi-H1 pasted markdown collapse.
- **Nested collapsed heading parent expand/collapse flashed on the way in.** Section hidden state and collapsible heading decorations now apply before parent opacity fades, instead of racing it.
- **Markdown horizontal rules inside collapsed sections.** Sections containing `horizontalRule` nodes now collapse instantly so `<hr>` atoms don't get left visible mid-fade like an afterthought.
- **Collapsible heading toggle got stomped by a stale prefs echo.** A 3s recent-local-write guard now preserves optimistic collapse toggles when a debounced preferences API or websocket snapshot arrives stale and tries to overwrite what you just did.

## 1.5.6 - 2026-06-14

### Added
- **Collapsible rich-text heading polish, made production-ready.** In-flow opacity fade animations for collapse/expand, Enter-to-write under collapsed headings with transient "Writing..." feedback, and scoped per-note collapse-pref subscriptions to avoid grid-wide re-renders every time someone clicks an arrow.
- **Heading collapse debug tooling.** Enable via `localStorage.__headingCollapseDebug = '1'` and summarize with `window.__printHeadingCollapseDebugSummary()`.

### Changed
- **Warm PWA grid startup now honors cached pin order immediately.** `pickRenderedDisplayOrder()` bridges warm layout cache and live pin snapshots; workspace render snapshots persist user-scoped pin state; virtual columns remeasure when note order changes.

### Fixed
- **Collapsible heading expand/collapse animations.** Removed a two-phase expand spacer that was causing empty gaps and missing fades; decoration refresh is now sequenced so opacity animations actually run reliably on PWA/production builds instead of just in dev.
- **Collapsible heading chevron hit-testing.** The toggle hitbox is now anchored to the chevron icon, so the caret can be placed after the last heading character while coarse pointers still keep a 44px target.
- **Collapsible heading summary UI.** Removed the persistent `• N lines` / item-count text beside headings; "Writing..." now clears on note save/close, and empty draft paragraphs get pruned instead of lingering.
- **Warm-load pinned notes were missing from the top of the grid for a beat.** No more pop-in-a-beat-later when the layout cache already had the correct pin-tier order.

## 1.5.5 - 2026-06-13

### Added
- **Note pins are now per-user preferences, synced across devices.** Pin state lives in `UserPreference.notePinsByDocId`, hydrates on login, and broadcasts through the existing user-preferences pipeline — so each user's pinned notes follow *them*, without rewriting the shared Yjs note order out from under everyone else.
- **Quick reminder creation from the notes workspace.** A dedicated quick-reminder modal creates a text note and registers its reminder in one flow, right from the top actions row.
- **Collapsible rich-text headings in note editors.** Heading blocks can now collapse and expand in text notes, with per-device collapse preferences synced through user preferences.
- **Centralized reminder lookup utilities.** Reminder state for cards, filters, and editors now flows through shared lookup helpers, so doc/note IDs, local cache, pending offline mutations, and server refresh actually reconcile consistently instead of occasionally disagreeing with each other.

### Changed
- **Pinning and grid drag now use a display-layer pin tier on top of canonical note order.** Yjs `noteOrder` stays manual/canonical; pinned notes sort to the top for display purposes only, drag commits reorder within the active pin tier, and cross-tier neighbor shifts no longer mix pinned and unpinned cards during drag previews.
- **Card-grid reading order stays stable across viewport sizes.** Masonry columns are now packed in round-robin reading order instead of height-greedy placement, so A→B→C→D order no longer reshuffles just because the column count or card heights changed.
- **Cross-column drag hit-testing is hybrid again.** The first insertion into a foreign column follows pointer Y; once the dragged card adopts that column, row hit-tests switch to the same ghost-edge logic native in-column drags already use.
- **Mobile/PWA checklist editors now scroll through completed-row handles instead of getting stuck on them.** Non-draggable completed-item grip icons no longer block vertical page scroll along the left edge.
- **Touch note-card drags no longer lock root overflow.** Scroll suppression during touch drag now uses `touch-action` and grid-level `preventDefault` instead of `overflow: hidden` on `html`/`body`, which was breaking the sticky scope chip whenever the page was already scrolled.

### Fixed
- **Drawing note cards could be long-pressed to drag from the preview image itself**, which is not where a drag should start. The thumbnail no longer intercepts the grid's coarse-pointer drag gesture.
- **Pin and unpin no longer flash thumbtack badges or shuffle columns multiple times on the way to settling.** Display-order updates now sync on the same render pass, pin-tier settle gates stop re-arming on pin toggles, and preference POST responses include `notePinsByDocId` instead of wiping local pin state out from under you.
- **Reminder bell icons now clear on every device when a reminder is deleted**, not just the device that deleted it. Server reminder refresh no longer preserves stale local lookup entries for notes removed on another client.
- **Push reminder sync and notification deep links are generally more reliable now.** Reminder state changes broadcast to connected clients, preference API responses consistently include pin/reminder fields, and installed/PWA flows handle notification navigation more predictably.

## 1.5.4 - 2026-06-06

### Added
- **Bubble-view mode switches now carry traceable layout diagnostics.** View-mode changes can stamp a transition trace ID through the bubble layout path, so intermittent warm-switch or repack issues can actually be inspected instead of requiring a one-off logging patch every time.

### Changed
- **Bubble view and reminder navigation behave more intentionally across device sizes now.** Bubble cards use steadier packed layouts without the idle float animation, collaborator counts are cached between renders, zoom/detail scaling is tuned more carefully across mobile and desktop widths, and the sidebar Reminders section now includes `Past Due`.
- **Note-card action chrome adapts more cleanly to whatever input model is actually in play.** Mobile note cards keep the persistent corner 3-dot entry point, desktop cards keep the footer-dock menu action, and desktop more-menus stay aligned with their source card while clamping fully inside the viewport instead of drifting off-screen.

### Fixed
- **Touch note-card dragging froze whenever it crossed a column boundary.** Coarse-pointer card drags now use the same pragmatic drag path as the (already-working) title/banner handle path, with steadier cross-column insertion cooldowns and cleanup, so whole-card drags can actually move between columns without seizing up.
- **Desktop/tablet editors and checklist controls were inconsistent with each other.** Fine-pointer editors now cover the full app shell, duplicate checklist save/close chrome is gone, checklist footer undo/redo stays wired after keyboard dismissal, and the shared autoscroll toolbar control now renders correctly across draft and existing note/checklist editors.
- **Note-card and editor actions were losing or clipping key controls.** The desktop dock regained its 3-dot action, desktop more-menus no longer open partly off-screen, and note-card menu spacing stopped cutting off preview rails while still keeping the open menu visually tied to its source note.

## 1.5.3 - 2026-06-04

### Changed
- **Mobile media sheets now use one anchored drag-following model across saved and draft editors.** Saved notes plus the draft text and checklist editors now share the same handle-anchored mobile media sheet behavior, note-color-driven media panel theming, and stable collapse/open transitions, so the sheet tracks the dock instead of floating around like a separate overlay.
- **Shell branding and quick-create icons are cleanly separated again.** The header/splash app icon now uses its own stable branded asset path, the mobile FAB keeps its dedicated theme-aware button artwork, and the Appearance preference now just labels the display controls `Display`.

### Fixed
- **Saved-note and draft media-sheet regressions, resolved.** The checklist editor regained its missing Media header/handle, the sheet no longer starts below the dock or duplicates handles, dock chrome stays visible during collapse, and the drawings tab no longer shows the lingering "linked drawings" placeholder copy that had outlived its usefulness.
- **Banner, icon, and drag-preview polish regressions, cleaned up.** The Select banner image modal now blocks background touch scrolling, the original app header/splash image renders reliably again, the FAB rotates correctly on open, and dragged note ghosts no longer shrink across grid, list, or strip views.
- **Light note-color control contrast was inconsistent.** White and other light note colors now keep readable checklist controls and media drag handles with the intended dark-contrast treatment, instead of going pale-on-pale.

## 1.5.2 - 2026-06-03

### Changed
- **List and detailed-list note rows communicate note type more clearly now.** Desktop list-like views use width-based column breakpoints so they resize more predictably, list rows use larger note-type icons, drawing notes get a dedicated drawing icon, and detailed-list previews stay aligned directly beneath the title instead of drifting.
- **Bannered note cards now follow the selected card color more closely.** Explicit note colors drive a stronger shared banner/title tint treatment, so colored cards read as one coherent surface instead of the banner's original hue fighting the card color for attention.

### Fixed
- **Development startup and locale bundling were shaky.** The dev server now uses dedicated web/server helper scripts, locale JSON is bundled from `src/locales`, and the recent duplicate banner-preference import regression no longer breaks Vite startup.
- **Banner artwork didn't load reliably in Linux/Docker production builds.** The banner asset set now follows one lowercase on-disk naming convention across both theme folders, the dark-theme typo in the travel list asset got fixed, and banner URL generation now normalizes stored filenames before resolving paths on case-sensitive filesystems — a classic "works on my Mac" bug.
- **Banner pickers didn't populate at all in Docker/Unraid production runtimes.** The server banner-definition API no longer assumes the source `public/` tree exists inside the runtime image, and now falls back to the built `dist/CardBanners/Dark` directory that production containers actually ship with.
- **Grid/list banner presentation regressions, resolved.** Grid card banners now use the intended centered crop, banner-only cards keep a readable checkbox accent color, and mobile list views reserve enough bottom space for the last row to actually clear the floating action button.

## 1.5.1 - 2026-06-02

### Added
- **Note cards can now use banner artwork as a first-class visual surface.** Banner selection is available across the grid, editors, and card menus, with dedicated card/list asset contracts, localized labeling, and a distinct banner-picker icon path.

### Changed
- **Banner presentation is now collaborative and workspace-live instead of device-local.** Banner selection moved into shared note metadata, so editors and eligible collaborators see updates immediately across devices; legacy per-user banner preferences stick around as a fallback for older notes until explicitly touched.
- **Card, list, and detailed-list banner rendering now follow clearer appearance rules.** Users can choose whether titles render above or below banners (default: above), compact list views stay distraction-free without note chips, and drag previews follow the same reduced metadata treatment as everything else.
- **Bannered card visuals are now intentionally unified instead of an accident of layering.** When a banner is present, title readability, banner tinting, and the displayed card surface all derive from the same transformed banner palette, so header, media, and body stop fighting each other when a note color is also selected.

### Fixed
- **Warm startup and offline-first note recovery were flaky.** Startup hydration, render snapshots, offline banner preload, and cached workspace restores now reopen previously-loaded workspaces more consistently, without dropping saved notes or waiting on a full live refresh just to show something.
- **Banner and collaborator interactions regressed during offline or cold-start sessions.** Collaborator pickers can now surface immediately from cached state, banner selections hydrate earlier, and previously-loaded shared workspaces reopen faster with steadier live note state.
- **Reminder clears kept coming back after reloads or reconnects, zombie-style.** Local reminder caches and pending reminder mutations now correctly reconcile explicit clears, so stale reminders stop resurrecting themselves from cached or queued state.
- **Development startup used the wrong database migration path.** The server/db init flow now uses the corrected migration path during local startup, so `npm start` and friends don't silently miss recent schema changes.

## 1.5.0 - 2026-05-30

### Added
- **Workspace note moves now have a built-in trace workflow for live debugging.** Client and server move phases can be captured with `?moveDebug=1` and retrieved from `/api/debug/move-trace?traceId=...`, making collaborator/media follow-up failures much easier to diagnose without shipping a one-off logging patch every time something goes sideways.

### Changed
- **Card banner artwork now ships as SVG assets instead of PNGs.** Lighter to bundle, and better aligned with the rest of the app's vector-heavy offline asset pipeline.
- **Build and server diagnostics got more intentional by default.** Excalidraw font files are now served from `/fonts/*` in both dev and production builds, Prisma query logging is opt-in through `LOG_PRISMA_QUERIES=true`, and personal-workspace lookup now treats `PERSONAL` system workspaces as first-class user destinations.

### Fixed
- **Moving a note between workspaces didn't reliably preserve its full working state.** The optimistic/local move path now keeps docId-keyed image, link, collaborator, reminder, and note-order caches aligned with the new workspace, remaps collection and label IDs into the target workspace, and keeps attached drawing subdocuments on the same move path instead of orphaning them.
- **Interrupted note moves used to corrupt server state or fail with a false conflict.** The server move transaction now creates target document rows before repointing foreign-keyed child rows, reuses stale target note rows left behind by a partial move instead of choking on them, and keeps collaborator/share/media rows consistent as the source rows are retired.
- **Shared-note follow-through after a move was shaky for both owners and collaborators.** Media and collaborator refreshes now carry move trace IDs, stale shared-placement aliases no longer resolve to invalid doc IDs, retained workspace members get materialized into direct share rows during a move, and transient post-move 403/404 or empty responses no longer wipe out richer migrated caches before the server catches up.
- **A handful of startup and collaboration regressions uncovered during the move investigation, also fixed while we were in there.** Fresh login no longer trips the restored auth gate hook order, detached rich-text fragments no longer warn at startup, the drawing editor waits for Yjs awareness before binding collaboration, and note pin state resolves through the user-scoped pin preference store in note grids.

## 1.4.9 - 2026-05-25

### Changed
- **Shared With Me placements are now persisted in IndexedDB like the rest of the workspace shell**, instead of being the one thing that wasn't. The app keeps shared note placements per user and workspace in a dedicated local store, hydrates them before network refresh, and reuses that cache in Bubble View so Shared With Me and its subfolders stay on the same offline-first footing as everything else.

### Fixed
- **Shared With Me notes disappeared when the app went offline or reopened from local cache.** Placement refreshes now read through IndexedDB instead of falling back to an empty network result, so the Shared With Me workspace and its folders keep their visible notes while offline.
- **The About version badge didn't render offline in installed builds.** The version icon is now bundled like the rest of the About artwork, so the About screen stops falling back to a broken image placeholder when offline.

## 1.4.8 - 2026-05-24

### Changed
- **Desktop list and detailed-list views now use responsive multi-column layouts with matching drag previews.** Non-grouped list-like views split into contiguous desktop columns, preserve cross-column neighbor shifting during drag, and the drag ghost now mirrors the real row badges, trailing ellipsis action, and strip preview truncation instead of being a rough approximation.
- **Chip overlays now open with cleaner, production-safe motion and sizing.** Attachment and collaborator overlays clip their row reveals inside the card width, use a smoother wipe-in animation, and no longer force a wider shell than the originating chip row.

### Fixed
- **Returning from a list reorder to grid view broke masonry repacking.** List/strip drag commits now keep the new note order without leaking list-column anchor state into the masonry repacker, so grid mode stops inheriting long-short column imbalances after a reorder.
- **Mobile and installed-PWA text editing drifted the viewport upward while deleting content.** Rich-text updates stop forcing selection visibility on every keystroke, which was the actual cause of repeated backspace ratcheting the editor shell upward while the keyboard was open.
- **Offline and lazy-loaded production flows were less resilient than they should've been.** Shared-with-me workspace placements can now recover from cached sidebar state during startup, the drawing editor falls back cleanly if its lazy chunk is unavailable on first open, and the service worker falls back to precached app-shell assets and cached API/image responses more reliably when the network drops.

## 1.4.7 - 2026-05-24

### Fixed
- **Attachment chips and media panels drifted out of sync with live note state.** Note cards now surface attachment chips from current attachment totals instead of a stale snapshot count, and deleting an image from the media panel no longer leaves a ghost entry behind after a successful (but empty) refresh.
- **Attachment drawing flows didn't reliably reopen from note cards and browsers.** Attached drawings now use the overlay replacement path instead of a history race, and markdown task-item text on note cards opens the editor again instead of getting swallowed by the checkbox row.
- **Toolbar and media flows behaved inconsistently offline and on desktop.** Custom editor icons now render without a network dependency, the condensed toolbar keeps the scroll-to-bottom control, themed URL preview actions match the rest of the toolbar, and the desktop media sidebar stays open while the add-image modal is active.
- **Localization never quite reached the remaining drawing and search surfaces.** The mobile create-drawing FAB, note-grid scope label, and Excalidraw chrome now respect the active app locale (Spanish included) without the localized undo/redo integration crash.
- **Mobile search dismissal wasn't history-safe on Android.** The mobile search overlay now closes through the shared overlay-history path, so the Android back button dismisses search without desyncing the header state.
- **The image upload modal's camera capability typing didn't compile cleanly under TypeScript.** Zoom, torch, and focus-mode capability reads now keep their extended camera-track typing, and the camera launch button uses the correct click handler signature.

## 1.4.6 - 2026-05-24

### Fixed
- **Cross-column drag-and-drop finally feels identical to same-column reordering.** Destination columns respond to the live drag anchor (finger/pointer position) instead of the dragged card's rectangle, so notes with very different heights — like an expanded checklist card — no longer cause missed or skipped insertion points during a cross-column drag.
- **Column entry is now driven by where the pointer actually is**, which sounds obvious in hindsight. The dragged card stays in its source column until the pointer physically leaves it, then snaps to the destination column the moment the pointer enters it, with an edge-proximity fallback when the pointer's in a gap. No more dead zones from center-distance column selection.
- **A small viewport-edge visibility bias now stops mostly-offscreen destination cards from stealing the insertion slot** near the top or bottom of the scroll container.

## 1.4.5 - 2026-05-15

### Fixed
- **Production startup now uses the pinned Prisma 5 CLI instead of falling back to `npx` at runtime.** Database initialization invokes the local Prisma package directly, and the `prisma` package stays in production dependencies so `migrate deploy` keeps working after `npm prune --omit=dev`.

## 1.4.4 - 2026-05-15

### Fixed
- **Docker image builds were using a stale build cache to run a `npx prisma generate` step that no longer existed.** The Prisma CLI is now invoked directly from `node_modules/.bin` instead of via `npx`, preventing npm from downloading an incompatible newer version whenever the cache happened to be warm. Build cache export is now `mode=min` to avoid caching intermediate layers that can replay outdated commands.

## 1.4.3 - 2026-05-15

### Fixed
- **Docker image builds didn't complete reliably depending on cached layer state — a genuinely annoying one to chase.** The Prisma client is now generated before `npm prune` runs, so the local `prisma@5` CLI gets used instead of `npx` downloading the incompatible v7 release out of nowhere.

## 1.4.2 - 2026-05-15

### Changed
- **Collaborator chips now lead each note card's metadata row and keep avatar spacing visually even.** Single collaborators render as a centered filter avatar, small groups use a centered rotating avatar stack, and larger groups keep the existing count chip behavior.
- **Checklist editor controls behave more consistently across note and draft editors now.** Mobile toolbar actions, checkbox interactions, and icon rendering all follow the same paths in both editor surfaces instead of diverging.

### Fixed
- **Checklist cards were stretching, shifting, or leaving inconsistent completed-section spacing as previews settled.** Card height budgeting and completed-item layout now stay stable across desktop, mobile browsers, and installed PWA sessions.
- **Warm relaunches and dense list layouts showed a visible post-paint shuffle and scroll jitter.** Startup hydration and list-view sizing now settle without the shuffle that had crept into recent builds.
- **Mobile checklist interactions flickered the keyboard or showed mismatched checkbox visuals.** Toggle, delete, undo/redo, toolbar icons, and note-card checkbox styling now stay aligned with the actual editor state.

## 1.4.0 - 2026-05-12

### Added
- **Drawing workflows are now first-class across the app.** Freeman Notes ships a dedicated Excalidraw-based drawing editor, complete with canvas background presets, warm-start thumbnail caching, and support for bundled or drop-in custom drawing libraries.
- **Share and invite flows now remember who you actually work with.** Collaborator and invite dialogs can suggest prior collaborators, including cached identity and avatar details, for faster repeat sharing instead of retyping the same email every time.

### Changed
- **Mobile and installed-PWA behavior stays aligned with desktop more consistently now.** External navigation, editor layout, docked actions, and attachment flows all follow the same interaction model across desktop, mobile browsers, and installed app sessions.
- **Drawing cards and drawing browsers reopen faster and stay visually steadier.** Cached thumbnails, viewport-aware preview sizing, and drawing-specific rendering paths cut down on first-frame placeholder flashes and keep drawing-heavy workspaces stable instead of jittery.

### Fixed
- **Bubble and drawing-heavy note views were trying to render the entire workspace at once**, which is exactly as slow as it sounds. View virtualization and viewport-scoped rendering reduce DOM churn, improve workspace switches, and keep bubble layouts steadier while notes stream in.
- **New drawings now use explicit Save and Cancel actions, while existing drawings keep Done.** Prevents accidental dismissals during first-save flows without slowing down the faster existing-note edit path.
- **Drawing ink contrast didn't update immediately against the selected canvas background.** Auto-contrast defaults, live text editing, and selective recoloring of auto-ink elements now stay in sync before the user commits the element, instead of a beat behind.
- **Drawing note-card previews didn't keep the full drawing visible across devices.** Warm relaunches now recover cached previews sooner, and desktop/mobile cards stop clipping or mis-scaling the rendered thumbnail.

## 1.3.5 - 2026-05-05

### Changed
- **Shared-note workspace metadata now stays collaborator-scoped instead of leaking into the owner's canonical state.** Shared placements now carry per-collaborator collection and label state through the API and client overlays, so each collaborator can organize a shared note without mutating the owner's actual metadata out from under them.
- **Workspace note moves now preserve local note context across the optimistic move.** Local media, link, document, and collaborator caches now follow the moved doc id immediately, and moved notes remap collections and labels into the destination workspace instead of just dropping that metadata on the floor.

### Fixed
- **Refreshing the app reopened whichever modal or editor happened to be last visible.** Overlay restore now strips transient UI state and returns to the current workspace view after a hard refresh, instead of resurrecting whatever you were doing.
- **Shared-note collaboration broke after the owner moved a note to another workspace.** Shared-note aliases now reopen against the remapped room id, and move flows update the destination registries and collaborator metadata consistently instead of leaving them pointed at the old location.
- **Checklist cards were unstable as collapsed and completed rows rebalanced.** Checklist preview budgeting, completed-section sizing, and grid position layout now avoid the clipping and jumpiness that recent checklist cards had picked up.
- **Mobile and PWA image viewing felt rough at the edges.** The image viewer now clamps zoomed panning to image bounds, hands edge swipes off to previous/next navigation, and resolves the next image source immediately so first-pass swipes stop flashing the previous image.

## 1.3.4 - 2026-05-04

### Added
- **The Add Image camera modal now surfaces device zoom and rear-lens controls when the browser actually exposes them.** Camera capture can show offline-safe zoom controls and dedicated rear-lens chips, including ultrawide lenses when Android/WebView reports them as separate rear cameras.

### Changed
- **Filter chips and sidebar rows now preserve full names without forcing horizontal overflow.** Active scope chips use bounded marquee labels, sidebar collections compress deep ancestry into a readable second line, and workspace switcher rows wrap long workspace and owner names instead of just clipping them mid-word.
- **Checklist completion visuals are consistent across cards and editors now.** The shared rounded-square checkbox shell, larger checkmark glyph, and lighter strikethrough treatment now match between note cards and checklist editors.

### Fixed
- **List, detailed-list, and bubble views were rendering the full note set at once**, which does not scale. Window virtualization and viewport culling now reduce DOM work in list, strip, and bubble views, and workspace switches reset restored scroll state so virtualized layouts reopen from the correct viewport position instead of a random one.
- **Collection chips and deep collection trees were unreadable on mobile and in dense sidebars.** Collection metadata overlays now wrap path segments cleanly, expanded branches auto-scroll into view, and deep indentation no longer pushes nested collection names off-screen entirely.
- **Camera zoom changes knocked the live preview out of autofocus.** Zoom and torch updates now reapply focus-capable constraints together instead of overwriting the active camera track state mid-capture.

## 1.3.3 - 2026-05-04

### Added
- **Workspace render snapshots now seed the PWA shell before live docs hydrate.** Warm relaunches can restore note shells, preview rails, metadata chips, and per-view scroll positions from local snapshot state, so desktop and installed-PWA sessions reopen with visible structure immediately instead of a blank flash.

### Changed
- **Note colors are now fully user-scoped preferences instead of collaborator-visible doc state**, which is what they should have been from the start. Personal note color choices sync across a user's devices through the preferences API, while legacy shared color metadata sticks around as a read-only fallback during migration.
- **The header view switcher now opens an explicit anchored icon row.** Desktop, mobile, and installed-PWA layouts now expose direct card, list, detailed list, and bubble view selection instead of cycling blindly through modes.
- **Quick-create actions now show drawing placeholders alongside the iconized note and checklist actions.** Desktop top actions and mobile FAB menus are aligned for the upcoming drawing flow without exposing an unfinished editor early.

### Fixed
- **Reminder clears and updates didn't propagate across a user's active clients reliably.** Offline reminder mutations are now retried until they flush, explicit clears stay represented as `null`, and workspace metadata events refresh reminder badges after cross-client changes instead of leaving stale state around.
- **Desktop refreshes reopened the last edited note, and warm relaunches didn't recover cleanly after backend restarts.** Overlay restore logic now avoids reopening editor overlays on fine-pointer devices, and offline-restored sessions keep probing until the server is reachable again instead of giving up.
- **Checklist cards visually jumped when completed rows expanded on desktop.** Masonry columns freeze after the first settle, completed rows stay in normal card flow, and desktop checkboxes now match the editor's native control styling, so cards stop jumping or clipping their footer/link rails.

## 1.3.2 - 2026-05-03

### Changed
- **`NoteGrid` now virtualizes masonry columns independently instead of flattening the entire grid.** Each column keeps the DOM as the layout authority, card heights refresh from `ResizeObserver` updates, and drag sessions temporarily render full columns so drop previews stay accurate instead of guessing.
- **Docker publishing now follows semantic GHCR release rules automatically.** The GitHub Actions workflow publishes immutable `major.minor.patch`, `major.minor`, and `major` image tags from release tags, updates `latest` only from the highest release tag or `main`, and uses the repository `GITHUB_TOKEN` instead of a personal access token nobody wanted to manage.

### Fixed
- **Warm relaunches and workspace switches showed note hydration behind the splash screen**, which defeats the purpose of a splash screen. Startup and workspace readiness gates now rearm whenever the active workspace or view changes, and the splash only dismisses after the first stable viewport paint for the next grid.
- **Warm masonry restores left a small repack tail as note heights settled.** Visible card measurements now refresh incrementally from observed DOM height changes, keeping cached layouts and collaborator chip placement steadier during startup instead of visibly settling in front of you.

## 1.3.0 - 2026-04-24

### Added
- **Checklist rows can now become count items across editors, cards, and shared views.** Checklist items support an optional numeric prefix, with toolbar actions to create, increment, decrement, and remove count rows. The new count state flows through note editors, note cards, public shares, workspace image search text, and checklist data bindings.

### Changed
- **Startup hydration now seeds the app shell from local cache before React even finishes booting.** Device appearance, workspace list, note order, labels, collections, and reminder state are all hydrated up front, so workspace switches and app relaunches feel immediate instead of waiting on IndexedDB and network round-trips one after another.
- **Masonry layout now reuses viewport-aware local layout snapshots.** `NoteGrid` persists per-device column slots, rects, and note-order hints, so the first visible cards can render in stable positions sooner on warm launches instead of a fresh repack every time.
- **Network-sensitive image loading now prefers lightweight previews on poor connections.** Image viewers, note media panels, and workspace galleries now favor cached thumbnails and progressive previews sooner, and remote media requests plus push endpoints use explicit request timeouts instead of hanging indefinitely.
- **Workspace pickers and sidebar rows now surface owner context more clearly.** Shared workspace rows display owner identity more consistently in the sidebar and switcher UI, and collaborator invites reject duplicate identifiers before wasting a server round-trip on them.
- **Verified Vite builds now preserve nested build artifacts.** The shared Vite config no longer lets nested inject-manifest builds empty the outDir mid-build, matching the verified `dist-build-temp` publish flow.

### Fixed
- **Fresh and warm launches used to hold the splash screen until every note finished loading**, which felt like forever on a big workspace. The grid now dismisses startup loading as soon as the viewport-visible cards are loaded, measured, and stable, while still guarding against empty-card flashes during the first WebSocket sync.
- **Server dev shutdowns sometimes exited with code 1 for no discernible reason during reconnect-heavy sessions.** Graceful shutdown now terminates active WebSocket clients, closes lingering HTTP keep-alive connections, and logs uncaught synchronous exceptions instead of crashing silently and leaving you to guess why.
- **Pasted rich text squashed note-card previews down to nothing.** Multi-block clipboard HTML now falls back to the normal line-aligned preview clamp when block-boundary clamping would collapse the card to a single short paragraph.
- **iOS Safari and iOS installed PWA launches looked globally zoomed and cropped**, an unpleasant first impression. The app now applies locked viewport settings earlier for iOS Safari and stabilizes text autosizing, so the shell opens at the correct scale from the first frame.
- **Queued note-image previews didn't survive the handoff to the real uploaded image smoothly.** Successful uploads now promote the queued preview into the remote preview cache instead of dropping to a blank placeholder while metadata refresh catches up.
- **Image URL imports failed silently on invalid input instead of failing fast.** The Add Image flow now validates `http://` and `https://` URLs before enqueueing them, instead of queueing a job that was never going to work.

## 1.2.33 - 2026-04-20

### Fixed
- **Mobile sidebar close interactions were janky, not smooth.** Closing the drawer from a drag no longer causes the panel to jump left and snap back under your finger before the gesture even finishes.
- **Mobile sidebar reopen behavior broke after tap-away close.** Dismissing the drawer by tapping outside it no longer leaves the FAB and sidebar state out of sync — the sidebar button and edge-swipe opener work again on the next interaction instead of needing a page reload.

## 1.2.32 - 2026-04-20

### Fixed
- **Docker image builds failed during `npm ci` postinstall.** The build stage now copies `scripts/prisma-generate-if-needed.cjs` before `npm ci`, so the install-time Prisma generate hook actually exists when npm runs `postinstall` inside the container instead of erroring on a missing file.

### Changed
- **Debug build artifact folders were being shipped in git**, which they absolutely should not have been. The tracked `dist-notegrid-debug`, `dist-notegrid-quiescence`, `dist-runtime-debug`, and `dist-sidebar-swipe-fix` directories were removed from the repository so release commits only carry source and intentional assets.
- **Ignore and Docker context rules now exclude local debug build output.** `.gitignore` now ignores `dist-*`, and `.dockerignore` excludes `dist-*` and `.venv`, so local troubleshooting output stops leaking into future commits or Docker build contexts.

## 1.2.31 - 2026-04-20

### Fixed
- **Default production builds could break `/` mid-deploy.** `npm run build` now compiles into a temporary output directory, verifies the result contains a complete app shell, and only then swaps it into `dist`. This stops partially-written frontend assets from breaking `/` while the Node server and health checks still appear perfectly healthy — the worst kind of failure, the silent kind.
- **Windows build publishing choked on file-lock rename failures.** The release build wrapper now retries transient filesystem errors and falls back to copy-and-delete when Windows refuses a directory rename with `EPERM`/`EBUSY`, so the verified build still lands in `dist` instead of just giving up.
- **Mobile sidebar edge-swipe open didn't work immediately after a fresh login.** The open-gesture listener now stays mounted for the full mobile session and reads auth, grid, editor, selection, and sidebar state through live refs instead of a stale closure captured during initial app bootstrap.

### Changed
- **Deployment and install templates now match the current runtime configuration.** Docker Compose, `.env.example`, `.env.docker.example`, `DEPLOYMENT.md`, the README install sections, and the Unraid template were refreshed to document the current auth, notification, cleanup, Redis, and OCR variables, including the workspace-cleanup controls and release image tag references.

## 1.2.30 - 2026-04-19

### Fixed
- **Android standalone/offline note editor reopened at the wrong height after Add Image flows.** The fullscreen editor overlay could retain a latent scroll offset after nested modal transitions, effectively shifting the editor off-screen on the next open. The mobile editor shell now derives its height from the live Visual Viewport, and the fullscreen overlay aggressively resets its own scroll position on mount, so reopen/dismiss cycles use the real visible viewport instead of a stale one.

### Changed
- **Temporary Android editor tracing was removed after the fix was verified.** The one-off modal/scroll diagnostics added during investigation got stripped back out, so the production bundle only keeps the actual viewport/overlay fix and none of the scaffolding.

## 1.2.28 - 2026-04-16

### Fixed
- **Bubble view: score-driven size changes and repacking used to snap instead of animate.** When a note's importance score increased (just edited, pinned, given a reminder), the bubble previously snapped to its new size and position almost instantly (240ms) — jarring. CSS transitions on `.cloudItem` are now lengthened to 640ms (smooth ease-in-out) for size and 820ms (gentle spring overshoot) for position, giving bubbles a physics-like quality where they gently inflate/deflate and drift into place instead of teleporting.
- **Bubble view: bubbles snapped instead of shrinking smoothly.** The bubble's inner circle is sized via `width: min(100%, var(--bv-bubble-diameter))`. When the diameter variable decreased, `min()` resolved instantly — the px value dropped below `100%` while the container was still mid-transition, producing an immediate visual shrink before the container caught up. A matching `width 640ms` transition on `.bubble` now keeps the inner circle tracking the container on both grow and shrink.
- **Bubble view: repacking after zoom-slider changes felt stiff instead of fluid.** Because each new slider position starts a fresh 820ms transition from the current interpolated position (not the old settled one), bubbles now drift through the cloud like they're suspended in liquid, rather than snapping to each new packing solution one at a time.
- **Bubble view: active workspace bubbles took a beat to appear when switching to Bubble view.** The component used to load every workspace's IDB data (one 4-second timeout per inactive workspace) before calling `setNotes` even once, so the cloud stayed blank until every workspace finished. Active workspace notes now emit immediately (already in memory), and each inactive workspace streams its notes into state as soon as its own IDB load completes.
- **Bubble view: bubbles now enter with a natural staggered drift instead of arriving all at once.** Entrance animations slowed (spring stiffness 180/damping 18 vs. 260/22) and staggered by 28ms per bubble in score-sorted order, so the most important bubbles appear first and smaller ones drift in behind them.
- **Concurrent offline edits to checklist items were concatenating into gibberish.** When two users each deleted and retyped the full content of the same checklist item while offline, Yjs CRDT merged their character-level edits into one mashed-together item (e.g. "breadCream" — not what either of them typed). The fix adds a ProseMirror `appendTransaction` plugin to `MobileSafeTaskItem` that detects "full-content replacement" transactions — any `ReplaceStep` whose range spans the entire text of an item's own paragraph — and converts the operation from a text-level edit into a node-level replacement: the original `Y.XmlElement` is tombstoned and a fresh element with a new UUID is inserted instead. On CRDT merge, both users' old elements get tombstoned (agreement) while each new element carries a distinct Yjs clock identity, so they coexist as two separate list items instead of merging into word soup. Covers select-all-then-type, paste-over-selection, and the final backspace that empties an item.
- **Header connection scan line restarted before reaching the full width.** The traveling highlight on the restored thin-line connection indicator now completes its sweep across the full line before looping, instead of cutting itself off early.

## 1.2.27 - 2026-04-15

### Fixed
- **Note cards were forced to a fixed height regardless of content — not the dynamic-height behavior anyone wanted.** The v1.2.26 `min-height` rule made every card fill the full configured height no matter how short the content was, leaving short notes with a big empty void and preventing cards from ever being shorter than the configured cap. The `min-height` rule is gone; cards resize freely to their content again, with `max-height` as the only ceiling.
- **Changing the Note Card Height preference didn't correctly apply to all workspaces.** Every time any preference slider moved, `persistDevicePrefsLocally`'s `useCallback` captured all current pref-state values in its dep array — meaning `syncLocalDevicePrefsFromServer` got a fresh function identity on every single slider tick. Because that function sat in the prefs-hydration `useEffect`'s dependencies, the whole effect re-fired on every slider movement, triggering a fresh `fetchUserPreferences` network call that raced back with the stale server value and overwrote the in-flight local change. The stable-ref pattern already used by `refreshActiveWorkspaceRef` is now applied to both `syncLocalDevicePrefsFromServer` and `persistDevicePrefsLocally`; the effect's dep array is trimmed to true auth-state deps only (`authStatus`, `authUserId`, `deviceId`, `authOfflineMode`, `setLocale`), so it stops re-firing for no reason.
- **Changing the Note Card Height preference didn't correctly rebalance masonry columns.** When the max-card-height cap changed (moving the height slider in Preferences), previously-measured card heights cached in memory stayed pinned at the old cap. The masonry column-distribution algorithm kept using those stale heights, leaving columns unbalanced until a workspace switch or full reload jarred it loose. `NoteGrid` now clears its in-memory height cache and triggers a fresh measurement pass whenever `maxCardHeightPx` changes, so masonry rebalances immediately at the correct heights instead of waiting to be asked twice.

## 1.2.26 - 2026-04-15

### Fixed
- **Note cards weren't rendering at a consistent height in the grid.** Cards previously rendered at their natural content height (often tiny for short notes) with no lower bound. A `min-height: var(--note-card-max-height)` rule was added so every card fills the configured height regardless of content length — making the Note Card Height setting actually visible across every workspace and note length. (This rule got reverted one version later in 1.2.27 once it turned out to overcorrect — see above. Software.)
- **Default card height and font scale weren't device-aware for new devices.** On first login from a fresh device (detected by the absence of a saved card height in the server record), mobile devices (coarse-pointer) now default to 480px card height, 75% note-card font scale, and 80% editor font scale; desktop defaults to 920px and 100% scales. Defaults are pushed to the server immediately so they persist across future logins.
- **Minimum font scale was stuck at 75%.** The Display Size slider in Settings now allows scaling down to 60%, for anyone whose display environment needs it.
- **Collaborator modal avatars showed the broken-image browser icon instead of falling back to initials.** All four avatar rows (invitee, current user, note owner, collaborators) now use a `MemberAvatar` component that tracks image-load errors and renders letter-initial fallback when the image is unavailable — e.g. an offline SW cache miss.

### Fixed
- **Fresh-login skeleton cards jumped the instant WS content arrived.** On a first visit (empty IndexedDB), the docs-loaded check finished almost instantly because IDB sync resolves immediately for empty stores. The shimmer disappeared while the WS server was still delivering note content, so card heights visibly shifted as real data populated behind it. `DocumentManager` now tracks a `registryWsSynced` flag that only flips `true` after the notes-registry WebSocket room fires its first full sync; `NoteGrid` holds `allDocsLoaded = false` (keeping the shimmer up) until that flag is set, so the grid measures real content heights before it reveals anything.
- **Pending-invitation rows in the Collaborators modal didn't show the invitee's avatar.** The server's `mapInvitation` function included the invitee's Prisma record in its DB select but never actually exposed the `id` field in the API response. Without `inviteeId`, the client had nothing to look up the cached avatar with. `inviteeId` is now included in the server response, stored in the collaborator IDB cache, and used as a fallback in `CollaboratorModal` via `getCachedAvatarUrl`.

### Fixed
- **Note card shimmer failed to suppress correctly across PWA re-opens.** The seen-workspace registry lived in `sessionStorage`, which iOS/Android happily clears whenever the app is terminated. Now stored in `localStorage`, so the "skip shimmer on warm IDB" logic works after every app relaunch, not just in-session refreshes.
- **Pending sync icon appeared even while editing online — misleading, since nothing was actually pending.** On every workspace switch, `DocumentManager` discarded WS providers but kept the per-doc `onAfterTransaction` listeners alive. Those stale closures held onto a reference to the destroyed WS provider, whose `wsconnected` reads `undefined` (falsy), so any subsequent edit triggered the 3-second debounce and showed a false pending-sync badge for no reason. `docCleanup` now runs alongside `wsCleanup` during workspace transitions, so handlers get correctly removed and re-attached when the workspace is revisited.
- **Connection indicator flashed "connecting" on every workspace switch**, which got old fast. Header icon transitions to the connecting state are now debounced by 600ms; workspace switches that complete their WS reconnect faster than that (the typical case) never become visible to the user at all.
- **Accepted personal-workspace shared notes took ~30 seconds to appear instead of under 2.** After accepting a share into a personal workspace, the WS provider for the new room connects immediately — but the server may not have committed collaborator permissions to its WS session store yet. A 1.5-second delayed `reconnectAllProviders` call now bridges that gap, instead of making you wait out the full 30-second `resyncInterval`.
- **Collaborator avatar images weren't cached by the service worker when first seen.** `updateAvatarCache` now fires a fire-and-forget `fetch` for each new same-origin avatar URL while online. The service worker intercepts the request and stores the image in `freemannotes-images-v2`, so it's served from cache on the next offline session instead of just being a broken box.

### Fixed
- **PWA re-open re-showed the shimmer/skeleton animation on a perfectly warm cache.** `seenWorkspaceIdsRef` was never populated after the grid was ready, so `suppressShimmer` was permanently `false`. The ref is now initialized from `sessionStorage` on mount and written to `sessionStorage` in the `onReady` callback, so workspaces already loaded this session skip the skeleton animation entirely instead of replaying it pointlessly.
- **Sync-pending icon flashed during brief reconnects that were never actually a real disconnect.** When the app returns to the foreground it force-reconnects WebSocket providers; any in-flight edits briefly set a pending-sync badge even when connectivity was never actually lost. A 3-second debounce in `DocumentManager` now delays the badge until the reconnect window has genuinely passed, eliminating the false flash on fast reconnects.
- **Accepting a note share into a personal workspace just... didn't work.** `handleAcceptedSharedPlacement` was returning early for `target === 'personal'` acceptances, silently dropping them on the floor. It now switches to the target workspace (if needed) and refreshes placements, so accepted notes actually show up in the grid. `visibleSharedPlacements` also now returns active-workspace placements for non-Shared-With-Me workspaces instead of always returning an empty array.
- **Inviter avatars went blank after an offline session.** User profile-image URLs from the note-share API are now stored in a lightweight `localStorage` cache (`freemannotes.userAvatarCache.v1`). The Notifications modal falls back to the cached URL when the live one is unavailable, so inviter chips stop going blank the second connectivity drops.

### Fixed
- **Bubble-click on Shared With Me notes stopped opening the editor correctly.** The v1.2.21 fix for keeping shared notes out of every workspace used an approach (splitting state) that broke placement lookups when clicking a bubble — a fix that fixed one thing and broke another. The fix now lives in `visibleSharedPlacements` instead: it returns an empty array when the active workspace isn't Shared With Me, so `NoteGrid` never injects shared alias IDs into other workspace grids in the first place. `sharedPlacements` keeps holding all placements from every SHARED_WITH_ME workspace, so bubble-click lookups, cross-workspace modal resolution, and room-alias registration all stay fully intact.

## 1.2.21 - 2026-04-15

### Fixed
- **Shared With Me notes were appearing in every workspace**, which defeats the whole point of having workspaces. Fetching placements from all SHARED_WITH_ME workspaces (needed for bubble-view alias resolution) was inadvertently storing them all in state, so the NoteGrid showed shared notes regardless of which workspace was actually active. Extra-workspace placements now live in a ref used only for room-alias registration, while `sharedPlacements` state (which actually drives the NoteGrid) stays limited to the active workspace.
- **Clearing failed link-preview notifications didn't persist and didn't update the badge.** Clicking "Clear notifications" when only URL-preview failures were present removed the rows on screen but left the bell badge count unchanged — and the items would just reappear on the next metadata refresh, like they'd never left. Dismissed failure IDs are now saved to `localStorage` and filtered out on every subsequent `refreshNoteShareState` call, with the badge count decremented immediately on dismiss.

## 1.2.20 - 2026-04-14

### Changed
- **Condensed toolbar toggle buttons are now icons instead of pill-shaped text labels.** "Headings", "Lists", "Insert", "Layout", "Copy" got replaced with compact icon buttons for a cleaner, more space-efficient layout. A new Formatting group (B icon) exposes Bold, Italic, Underline, Strikethrough, Link, Highlight, and Scroll-to-bottom — previously always visible in the primary row whether you wanted them there or not. Sub-toolbar action buttons are slightly larger in condensed mode than the full toolbar for better tap targets on mobile.

## 1.2.19 - 2026-04-14

### Fixed
- **"Clear notifications" was permanently disabled whenever the only items present were failed link-preview fetches.** Failed link-preview notifications are now included in `canClearNotifications`, and a new `onClearFailedLinks` callback actually clears them from app state on dismiss.
- **Bubble view didn't open notes from non-active "Shared with me" workspaces.** Clicking a bubble belonging to a workspace other than the currently active one failed silently for shared-note placements, because their Yjs room IDs were never registered. `refreshNoteShareState` now fetches placements for every SHARED_WITH_ME workspace (not just the active one) and registers them all in `setExternalRoomAliases`, so the cross-workspace note modal resolves the correct room and sub-folder notes actually work too.

### Changed
- **Debug overlay and debug console removed from the production build**, where they never should have shipped. The "DBG" pill, event-log overlay, and per-component mount/unmount tracking added during Android camera lifecycle debugging have been stripped from `App.tsx`, `NoteEditor.tsx`, and `NoteImageUploadModal.tsx`. No user-visible or functional change — just less clutter in the bundle.
- **Verbose WebSocket connection logging removed from the server.** The `[ws-debug] open` and `[ws-debug] close` lines that logged every Yjs WebSocket connection to the npm console are gone from `server.js`.

## 1.2.18 - 2026-04-12

### Added
- **Editors now support strikethrough and a per-device condensed toolbar mode.** Rich-text note editors expose strikethrough in the full, minimal, and selection bubble toolbars, and Preferences now lets each device choose between the full toolbar and a grouped condensed one.

### Changed
- **Checklist cards and note previews fit their space more cleanly now.** Checklist cards budget space for active and completed items without inner-scroll traps, recently completed rows stay visible first, and text cards only apply a fade/clamp when the body actually overflows instead of preemptively.

### Fixed
- **Bubble and cross-workspace ghost notes rendered even when they shouldn't have.** Bubble loading and cross-workspace hydration now treat empty title/body/checklist docs as stale ghost entries and close missing-note views cleanly instead of showing a broken placeholder and hoping nobody notices.
- **Android/PWA back navigation didn't restore the notes view from Images and Trash.** Special mobile sidebar views now reuse the sidebar history entry they were opened from, so Back returns directly to the previous notes list instead of reopening the sidebar or, worse, exiting the app entirely.

### Changed
- **Photo-upload modal behavior was hardened for Android and mobile testing.** The Add Image flow now includes stricter interaction shielding around Android camera return events, stronger on-submit filename checks across queued and stored note images, keyboard-dismiss timing adjustments when renaming before submit, and a fixed footer action area so the Add Photo button stays visible while the file list scrolls underneath it.

## 1.2.17 - 2026-04-11

### Added
- **Admins can now issue direct registration invites from preferences.** Global admins get a dedicated Send Invite flow that emails a one-time registration link for a specific address, even when public registration is turned off.

### Changed
- **Authenticated startup applies the user theme earlier.** Theme bootstrap now prefers the signed-in user's cached or freshly-fetched preference before workspace activation, so the first authenticated note load uses the right appearance sooner instead of flashing the default first.

### Fixed
- **Cold-login note grids reshuffled visibly as card data hydrated in.** Placeholder cards, first-pass masonry packing, and ready-state handoff now share the same fallback height model, so a clean browser login stays visually stable instead of jumping around while it figures itself out.
- **Auth sessions weren't as resilient across normal long-term use as they should've been.** Successful `/api/auth/me` checks now refresh finite session cookies as a rolling window instead of letting them expire on a fixed schedule, and the service worker no longer caches auth probes or any API response marked `Cache-Control: no-store` — which was the actual source of the stale-auth state that used to force some users to clear their browser cache just to log back in.

## 1.2.16 - 2026-04-11

### Added
- **Shared workspace owner context is easier to inspect now.** Foreign workspace avatar chips now open an inline owner card in the sidebar, and the workspace cache/API path carries the owner metadata needed to keep that identity visible across refreshes.
- **Cross-workspace bubble notes now expose the same note actions when permissions allow.** The standalone bubble note modal can hand off collaborator, reminder, attachment, collection, and label actions without switching the active workspace, while still respecting read-only roles.

### Changed
- **Highlighting and mobile checklist editing got more usable.** The rich-text toolbar now includes a default highlight swatch plus lime/cyan/rose options, unstyled highlights render consistently in note previews, and checklist checkbox undo/redo moved from the mobile keyboard toolbar into contextual controls beside the media handle.
- **Android standalone PWA chrome is more consistent with the active theme.** Installed Android launches now apply the stricter viewport and theme-color handling needed to keep the background and system navigation bar aligned with the app surface instead of looking like two different apps stitched together.

### Fixed
- **Mobile chip dropdowns drifted right on left-column note cards.** Collaborator, metadata, and attachment menus now clamp to the same 4px edge margin the mobile grid already uses.
- **Opening note collaborators scrolled the notes grid to the top for no reason.** Root scroll locking now captures and restores the real document scroll position when modals open and close.
- **Mobile note-card more menus leaked taps through or dismissed awkwardly.** The sheet now keeps the opening gesture guarded, adds an explicit close button, and supports a dedicated swipe-down handle without accidentally activating the note underneath it.

## 1.2.15 - 2026-04-10

### Added
- **Personal workspace is now canonically identified in the database**, instead of inferred by pattern-matching a UUID in the name like some kind of regex archaeology. A new `PERSONAL` value in the `WorkspaceSystemKind` enum replaces the legacy heuristic. New registrations receive `systemKind = PERSONAL` at creation; existing workspaces are backfilled by migration. The name-pattern fallback sticks around for any rows that predate the migration.
- **Workspace list now includes owner name and profile image for foreign workspaces.** Shared workspaces carry `ownerName` and `ownerProfileImage` in the API response, so the UI can tell apart identically-named workspaces from different owners.
- **Note-share invitations now carry the invitee's profile image.** The collaborator and invitation payload includes the invitee avatar alongside the inviter's, enabling richer accept/decline UI.
- **Granular note-card interaction preferences.** Three new per-device toggles — `noteCardCheckboxInteractions`, `noteCardLinkInteractions`, `noteCardCompletedInteractions` — give fine-grained control over checkbox tapping, link opening, and completed-item collapse directly on note cards. The existing `noteCardClickOpens` flag still acts as a master toggle that sets all three at once.

### Fixed
- **VIEWER-role collaborators couldn't sync Yjs rooms or use the editor at all.** The Yjs WebSocket handler was closing connections on `messageYjsSyncStep2` for read-only clients. `SyncStep2` is the client's *required handshake reply* to the server's own `SyncStep1` — closing on it created an infinite reconnect loop, which manifested as a perpetually flashing connection indicator, a locked/unusable editor, and continuous Prisma query spam on the server. Not a great first impression for a read-only user.
- **The collaborator-sync effect was re-running on every single Yjs connection state change**, way more than necessary. `NoteGrid`'s collaborator-sync `useEffect` depended on a `new Set(...)` that gets a fresh object reference on every `DocumentManager` snapshot emission, even when the pending note IDs hadn't actually changed. The dependency is now a stable `string` signature, eliminating spurious database queries every time the WebSocket transitioned between `connecting`, `synced`, and `offline`.
- **Note-share revoke didn't notify all source-workspace members.** `onWorkspaceMetadataChanged` on collaborator revoke now includes every workspace member of the note's source workspace, so open collaborator lists on any connected device converge immediately instead of drifting out of sync.
- **Gateway errors (502/503/504) during sharing operations used to just fail outright instead of queueing offline.** Share link generation (`ensureNoteShareLink`, `ensureWorkspaceShareLink`), workspace invite removal (`removeWorkspaceMemberAccess`), workspace creation, and collaborator role/revoke operations all now catch 502/503/504 responses and fall back to the offline queue like everything else does.
- **`WS metadata debounce` now prevents Prisma query bursts on note-share events.** Note-share WS events now debounce both `refreshNoteShareState` and `bumpCollaborationRefreshToken` together (300ms), so a burst of N events produces one pair of calls instead of N × DB queries hammering the database for no reason.

### Infrastructure
- **PostgreSQL enum split migration pattern, learned the hard way.** `ALTER TYPE ... ADD VALUE` only commits the new enum value when its enclosing transaction ends; any `UPDATE` referencing the new value in the *same* transaction fails with error 55P04. The `20260412000000_personal_workspace_kind` migration now contains only the `ALTER TYPE`; the backfill `UPDATE` runs in a separate migration, `20260412000001_personal_workspace_kind_backfill`.

### Debug instrumentation (development only)
- Server logs `[ws-debug] open/close room=… readOnly=… code=…` for every Yjs WS connection, so a rapid reconnect loop becomes immediately visible in the server terminal instead of a mystery.
- Browser console emits `[collab-debug]` when `bumpCollaborationRefreshToken` gets called more than 3 times in 2 seconds.
- Browser console emits `[ws-meta-debug]` when more than 10 metadata WS messages arrive in 2 seconds.
- Browser console emits `[collab-sync]` listing which dep changed each time the NoteGrid collaborator-sync effect fires.

## 1.2.14 - 2026-04-09

### Added
- **Workspace bubble colors are now user-customizable and theme-aware.** Each workspace can get a personal semantic bubble color that persists per user, syncs across sessions/devices, and resolves into light/medium/dark theme-adaptive shades instead of storing a raw hex value that'd look wrong the moment you switched themes.
- **Cross-workspace bubble opens now mount a dedicated standalone editor.** Tapping a bubble from another workspace opens that note directly without switching the active workspace, using a dedicated modal/editor hydration path that reuses the background-cached Yjs room.

### Changed
- **Bubble importance now spans a much wider size and placement range.** Bubble sizing uses a broader diameter ladder, a stronger freshness curve, a tighter title-growth cap, and rank-aware vertical packing, so important notes float noticeably higher while stale notes sink lower, more consistently across desktop and mobile.
- **Bubble zoom now scales by viewport.** Desktop keeps its existing 100% zoom feel, while mobile/PWA uses a flatter upper zoom curve, so the same slider value stays practical on a narrow screen instead of maxing out uselessly fast.

### Fixed
- **Workspace bubble color overrides didn't survive a refresh and didn't sync live to other sessions.** Preference fetch/save responses now always include bubble color overrides, discrete picker actions flush immediately, and a user-preferences WebSocket metadata event triggers other sessions to refresh without stomping on local changes.
- **Bubble workspace color picking was unreliable and clunky.** Picker outside-click handling no longer swallows swatch clicks, the palette now offers a broader mix of light/medium/dark families, and the portal-based picker stays within view without button-like borders or clipping off the edge.
- **Cross-workspace note opening flashed a malformed nested mobile layout for a moment.** The modal now delays its loading state slightly and shows only a lightweight loading shell while IndexedDB/websocket hydration settles, avoiding the transient fullscreen editor glitch that used to show up first.

## 1.2.13 - 2026-04-09

### Fixed
- **Workspace deletion left the connection indicator stuck permanently red.** On fast or local connections, the server's metadata WebSocket echo could arrive and get processed by the browser *before* the `fetch` Promise for the DELETE request even resolved — a race that caused `clearActiveWorkspaceState` to disable WebSocket sync before the new workspace's providers were set up. The fix registers a suppression guard *before* the HTTP request is sent (`onBeforeWorkspaceDelete`), adds a synchronous workspace-ID check via `DocumentManager.getActiveWorkspaceId()` as a reliable fallback, and explicitly re-enables WebSocket sync in `handleWorkspaceDeleted` as a recovery safety valve for whatever slips through anyway.

## 1.2.12 - 2026-04-09

### Added
- **Multi-color text highlighting in the rich-text editor.** The TipTap toolbar now includes a highlight button that opens an 8-color swatch picker (yellow, green, blue, pink, purple, orange, teal, red). Colors are stored as CSS variables and adapt to the active theme.
- **Emoji picker in the rich-text toolbar.** A quick-access emoji grid (48 emojis, no external dependency) is available directly in the TipTap toolbar for all rich-text note types.
- **Checklist undo/redo.** Both the new-note (`ChecklistEditor`) and existing-note (`NoteEditor`) checklist editors now support undoing and redoing check/uncheck actions via toolbar buttons and the standard `Ctrl+Z`/`Ctrl+Shift+Z` shortcuts.

### Fixed
- **Highlight colors weren't rendering in note card and list views**, only in the editor. The rich-text preview renderer in note cards and the detailed list view now handles the `highlight` mark and renders the stored color, matching the in-editor appearance instead of just dropping it.
- **Checklist undo/redo toolbar buttons were the wrong size and didn't adapt to theme.** The icons now use the same CSS `mask-image` technique as other toolbar icons, so they scale correctly at 16×16 and inherit the current theme color like everything else does.

### Added
- **Sidebar label management is now available outside note editing.** The sidebar now includes a dedicated `Manage labels...` entry, and the labels modal can switch into a standalone management mode with focused side-pane editing on mobile.
- **Pending note-share invites can now be cancelled.** Owners can revoke queued or server-persisted note-share invitations, and share notification panels now refresh live when invitation metadata changes elsewhere.

### Changed
- **Backend route edits now hot-reload in development.** The dev server script runs `node --watch server.js` after database init, so server-side fixes no longer require a manual restart every single time.
- **Reminder and test delivery now resolve against the originating device.** Test notifications and reminder fallbacks now target the current device registration before deciding whether email should be used instead of guessing.

### Fixed
- **Mobile and installed iOS PWA scrolling was flaky.** Mobile sidebar scrolling, short-editor auto-scroll, and the installed iOS quick-create FAB now stay anchored without pull-down drift.
- **Notification branding and fallback diagnostics were unclear.** Push notifications now use dedicated app icon/badge assets, and failed email fallback attempts now surface the actual SMTP transport error in the test UI instead of a vague failure.
- **Metadata management layouts overflowed on narrow screens.** Collection tree rows and the labels management layout now stay within the modal width while keeping edit controls reachable.

## 1.2.10 - 2026-04-07

### Added
- **Collection and label management is now inline and self-validating.** The Add to collection, Manage collections, and Add labels flows now support in-place create and rename actions, duplicate-name validation, and richer label color selection with preset swatches plus a custom picker.

### Changed
- **Note actions and metadata chips are more consistent across cards and editors now.** Collection chip menus show themed folder rows with compact nested paths, attachment counts use the note accent color, note editors expose pin and bulk checklist actions in the more menu, and link/image additions surface the same brief confirmation feedback in editors and attachment browsers.
- **Collection trees and label tools got more usable on mobile.** Collection modals now use their full height, support horizontal scrolling for deeply nested trees, and the custom label color picker opens in its own anchored container instead of shifting modal content around underneath you.

### Fixed
- **Chip overlays leaked taps through to note cards behind them.** Collaborator, metadata, and attachment chip menus now suppress ghost taps and close cleanly without opening the underlying note on touch devices.
- **Android back didn't close the Add to collection modal.** Coarse-pointer devices now push a temporary history entry, so the system back gesture dismisses the modal first instead of exiting the app or doing nothing.
- **Checklist and list interactions didn't settle cleanly after touch edits.** Expanded completed-item sections can now hand scrolling back to the page, list and strip reorders use a shorter settle window, and touch reorder cleanup now avoids accidentally opening the note right after a drop.

## 1.2.0 - 2026-04-06

### Added
- **First beta release baseline.** Freeman Notes now ships with a release-aligned Docker Compose stack, refreshed deployment docs, and an updated Unraid template, so the packaged deployment story actually matches how the app behaves.
- **Richer reminder delivery.** Reminder notifications and reminder emails now include note context, workspace context, and preview text, with a browser-viewable reminder email preview added under `scripts/reminder-email-preview.html`.

### Changed
- **Reminder delivery now prefers clearer branding and fallback behavior.** User-facing reminder/test delivery uses `Freeman Notes` branding, app-icon-based notification assets, and clearer notification-state copy when email fallback is active.
- **Sidebar organization is simpler now.** Reminder shortcuts, quick filters, grouping, and sort controls all have scoped clear actions, cleaner labels, and grouped rendering parity across card, list, strip, image-gallery, and bubble-derived reminder views.
- **Editor title fields and quick-create flows are more resilient.** New-note editing preserves metadata-aware drafts more reliably, uses autosizing title fields, and keeps checklist keyboard navigation/focus behavior consistent across editor surfaces.

### Fixed
- **Auto notification mode didn't fall back to email when push was unavailable or unregistered.** Server-side policy checks and client messaging now agree on when SMTP should kick in, instead of silently dropping reminder delivery on the floor.
- **Reminder-driven filtering used stale local metadata instead of the actual source of truth.** Note grid, image gallery, bubble view, and reminder modals now resolve reminder timestamps through synced reminder state.
- **Desktop sidebar scrolling felt heavier than it needed to.** Desktop sidebars now use the same minimal scrollbar treatment already used in note-card completed-item lists, while mobile keeps its existing hidden-scrollbar behavior.

## 1.1.43 - 2026-04-06

### Changed
- **Note-card chip dropdowns now share one card-aligned layout.** Label, collaborator, collection, and attachment chip menus use the full note-card width and stay horizontally centered on the card, instead of drifting based on whichever chip button happened to open them.

### Fixed
- **Chip dropdown vertical placement didn't actually follow the chip row.** The first pass at card-width anchoring used the full card rect for vertical placement too, so menus could appear way below the whole card or way too far above it. The anchor logic now keeps card-based width/centering but uses the actual chip trigger for the above/below flip, so menus open directly under the chip row when there's room and directly above it when there isn't.
- **Chip dropdown animations were janky and inconsistent.** All note-card chip menus now use a lighter, slightly faster stagger with reduced bounce and no height-jitter between rows.

## 1.1.42 - 2026-04-06

### Added
- **New notes are now hidden from the grid and Bubble View until they're actually saved.** Creating a note/checklist no longer flashes an empty card into the note grid or an extra bubble into Bubble View before there's anything in it. The note only appears once the editor closes with content — cancelling an empty note leaves the UI completely untouched, like it never happened.
- **Cancel always shows an X on new notes now.** The editor close button always displays a discard icon (✕) while composing a brand-new note, regardless of whether anything's been typed yet. Previously the button could flip to a save-checkmark in Bubble View, incorrectly implying the empty note would actually get saved.

### Fixed
- **403 errors fired just from opening the editor in Bubble View.** Creating a note while in Bubble View was triggering immediate API calls for media, documents, links, and share collaborators on a note that hadn't synced to the server yet — a request for permissions on something that didn't exist server-side. The draft note ID now registers before any async IDB/network work begins, so NoteGrid and BubbleView filter it out and attachment chips never mount during the creation window.
- **Bubble View widths were measured wrong on first render and after resize.** The previous `useEffect([], [])` ResizeObserver registration was a no-op when notes weren't loaded yet (the cloud div hadn't mounted). Replaced with a callback ref that attaches the ResizeObserver the moment the container actually appears in the DOM. The initial width estimate also correctly omits the sidebar on narrow/mobile viewports now.

## 1.1.41 - 2026-04-05

### Changed
- **Rich-text nesting controls now work consistently across toolbar, keyboard, and mobile editors.** The full editor toolbar exposes nest/outdent actions beside blockquote, mobile and PWA editor toolbars surface the same controls when list or quote nesting is active, and `Tab`/`Shift+Tab` follow the same structured nesting rules everywhere.
- **Android standalone chrome now picks up the app theme earlier and more reliably.** Theme bootstrap runs before React mounts, the root element background syncs alongside `body`, and the generated PWA manifest defaults to the app background instead of a jarring white fallback.

### Fixed
- **The mobile User Management Reset Password button didn't fit its text without changing width.** The label now wraps as a controlled two-line button on small screens with slightly smaller control text, instead of overflowing.
- **iOS PWA quick-create controls ignored safe areas and only blurred part of the app.** The FAB and its action stack now offset against safe-area insets, and the quick-create backdrop sits above the full shell, so opening it blurs the entire viewport like it should.

## 1.1.40 - 2026-04-05

### Changed
- **Checklist completion behavior is now shared across note cards and editors.** Parent/child checklist completion rules, including ghost parent rows in completed sections, now use a shared hierarchy helper, so note cards, the checklist editor, and the full note editor stay in sync instead of quietly diverging.
- **Admin user usage totals now span all owned workspaces**, not just the first one they happened to create. User Management reports database, document/file, and image usage across every live workspace a user owns.

### Fixed
- **Checklist editors didn't match note-card parent/child completion behavior.** Toggling a parent now cascades to its children, and unchecking a child correctly reopens a completed parent, in both checklist editing surfaces.
- **Mobile checklist alignment broke when the note card's view changed.** Checklist rows now remeasure line wrapping when the card or viewport layout changes, preventing checkbox/text drift after switching views.
- **Card masonry layout kept remeasuring while hidden or in list-style views**, wasted work nobody needed. Hidden card grids now freeze their resolved columns, and list/strip layouts no longer overwrite the masonry height cache that card view depends on.
- **User Management modal layout and scroll behavior needed tightening.** The modal now locks background scrolling, shows clearer usage categories, and uses a more compact control layout on desktop and mobile.
- **List and detailed-list label metadata duplicated label text.** List-style note rows now keep only the single label summary badge instead of repeating label names inline right next to it.

## 1.1.39 - 2026-04-05

### Added
- **BubbleView cross-workspace notes overview.** A new bubble-layout mode for the note grid shows every note as a sized, floating circle. Importance is encoded by bubble size using an eight-class scale derived from pin status, reminder presence, recent edits, and collaborator count. Bubbles are arranged in a seeded organic scatter layout — each one uses a deterministic y-stagger, rotation, and float-animation timing derived from its id hash, so the layout stays stable across devices and re-renders instead of reshuffling randomly. A zoom slider (also Ctrl+scroll / pinch) resizes all bubbles uniformly. Workspaces sharing the same note get a subtle color border. Ghost-click prevention keeps iOS taps on animated bubbles from accidentally opening a note.

### Changed
- **Bubble activity scores converge smoothly for remote clients now.** Rather than jumping to a new size class the instant a collaborator edits a shared note, scores advance by a 1.5s exponential-moving-average tick (α = 0.10), so size changes converge gradually over ~37 seconds instead of snapping like a startled cat.
- **Display-Size sliders now use an explicit Save commit.** The Bubble Zoom and Font Scale sliders in Preferences → Appearance show a live preview while dragging but only write to the database on Save. Closing or navigating back without saving reverts the sliders to their last committed values, so an accidental drag can't silently stick.

### Fixed
- **Bubble scores inflated just from opening a note.** `lastAccessedAt`-only writes and empty Y.js transactions no longer advance `updatedAt`, so a note stops looking freshly edited simply because someone looked at it.
- **iOS editor caret hid under the keyboard.** After the iOS virtual keyboard animates in, a 320ms delayed re-check of `ensureEditorSelectionVisible` scrolls the caret into view once the keyboard has actually finished settling.
- **Sidebar swipe gesture rubber-banded on iOS.** The open handler now sets a `didOpen` flag and always calls `preventDefault` while a touch is being tracked; the close handler sets `horizontalLocked` once vertical drift exceeds the threshold, preventing an accidental dismiss when you're just trying to scroll vertically.
- **Bubble zoom slider drag was unresponsive on iOS PWA.** WebKit's internal range-input drag handler gets disabled by `touch-action:none`. Replaced with explicit `setPointerCapture` plus manual `clientX`-to-value computation, so the slider actually responds to touch-drag in standalone mode.
- **Editor toolbar was double-counting the bottom safe area on iOS.** A duplicate `padding-bottom: env(safe-area-inset-bottom)` on `fullscreenOverlay` pushed the toolbar too far down; the redundant declaration is gone.
- **Checklist checkbox misaligned at non-default font scales.** Note-card checkboxes now use a scale-aware `calc(var(--note-card-font-scale, 1) * 0.675rem - 9px)` top margin, so the checkbox center tracks the first text line correctly at any font size instead of just the default one.

## 1.1.33 - 2026-04-04

### Added
- **Persistent QR code share links.** The QR Code Invite section of the Share Note and Share Workspace modals now displays all previously-generated, non-expired share links immediately when the modal opens — no regeneration required. Each active link shows its role badge and expiry, with Copy and View QR buttons. A count badge on the section header shows how many active links exist. Links are stored in `localStorage` keyed by entity, role, and expiry, so a 7-day Viewer link and a 30-day Editor link get tracked independently and both stay accessible until they actually expire.
- **Multi-link QR code list.** Generating multiple links for the same note or workspace (different roles or expiry windows) now produces a visible list entry for each unique combination instead of quietly replacing the previous one.

### Fixed
- **iOS PWA never received app updates**, which is about as bad as PWA bugs get. iOS Safari standalone mode doesn't reliably trigger the service worker `controllerchange` event or `window.location.reload()` in a frozen WKWebView. Added a `GET /api/version` endpoint and a polling loop in the PWA module that compares the server version to the build-time `__APP_VERSION__`. On a mismatch, the app navigates via `window.location.replace('/')`, which reliably escapes the frozen snapshot and loads fresh assets — `reload()` alone couldn't be trusted to do that on iOS.
- **iOS bottom navigation bar was transparent, letting the note grid bleed through underneath.** The system home-indicator/gesture bar area rendered transparent on iOS PWA. Added a `::after` pseudo-element on `.test-harness-root` (mirroring the existing `::before` for the status bar) that fills the bottom safe-area inset with `--color-app-bg`.
- **Android navigation bar theme color was wrong.** The `meta[name="theme-color"]` value was using `surfaceColor` instead of `appBackground`, causing Android's system navigation bar to mismatch the app background. Corrected to `appBackground` in `applyTheme()`, and aligned the initial HTML value with the actual dark theme color.
- **Disclosure arrow misaligned in accordion headers that lack a count badge.** The chevron on the "Send Invite", "QR Code Invite", and "Create User" section headers appeared right beside the label text instead of at the right edge, because `.sectionSummaryLabel` uses `max-width: fit-content` and without a `summaryCount` element carrying `margin-left: auto`, there was nothing to push the arrow right. Fixed with a `:has()` CSS selector that applies `margin-left: auto` to the arrow whenever no `summaryCount` sibling is present. Applied to all three accordion modal stylesheets.
- **Service worker `controllerchange` now uses `replace()` instead of `reload()`**, for consistency with the network-version update path and better reliability on iOS specifically.

### Added
- **Password reset by email link.** Users can now request a reset link from the login form, receive a one-hour password reset email, and securely choose a new password from the app.
- **Per-platform external notification delivery.** Server notification delivery can now be configured independently for Web, Android, and iOS with push, email, auto-fallback, or off modes, including branded reminder and test emails when SMTP is available.
- **Full-featured quick-create note editing.** New text notes and checklists now open as real notes immediately, so reminders, labels, collections, collaborators, links, media, images, and editor undo/redo are all available during creation instead of only unlocking after the first save.
- **Per-note auto-scroll toggle and note-card interaction preference.** Editors now expose an auto-scroll toggle, and Preferences lets each device choose whether note cards open on tap or allow direct interaction with checklist items and links.

### Changed
- **Collection-aware note creation.** Creating a note while filtered to a collection now seeds the new note into that collection and shows an inline checkbox in the editor, so it can be returned to Personal immediately if that wasn't the intent.
- **Notification and upload UI polish.** Preferences now shows the effective delivery mode for the current platform, and file/image/avatar pickers use explicit choose-file controls with clearer empty-state messaging.
- **Note presentation and bubble-view polish.** Note cards now clamp long checklist lines, show a softer overflow indicator, and optionally expose live checklist/link interaction, while bubble view handles shared placements better and uses the borderless bubble treatment.

### Fixed
- **Empty draft cleanup wasn't metadata-aware.** Auto-discard for newly-created notes now preserves drafts that contain reminders, labels, collections, links, media, documents, or collaborator changes, even when the text body is still blank — a blank body isn't the same as an empty note.
- **Quick-create collection flow broke App's hook order.** The selected-note metadata hook now stays in the stable top-level hook section, eliminating the runtime hook-order error the new collection-aware create flow had introduced.

## 1.1.31 - 2026-03-30

### Added
- **Workspace Images gallery.** Added a dedicated Images sidebar view showing every visible note image in the current workspace with square thumbnails, shared filtering/sorting/grouping support, offline preview fallback, OCR-aware search, and full-image viewing.
- **Shared note-grouping utility.** Extracted reusable week/month grouping helpers, so the main note grid and the new Images gallery stay aligned on section labeling and bucket boundaries instead of drifting apart over time.

### Changed
- **Images gallery cards are denser on mobile.** Thumbnail metadata now stays compact with just the note title, optional collection name, label and collaborator counts, and date — less vertical real estate wasted on a phone screen.
- **Images sidebar polish.** Removed the unused Archive sidebar entry and refined the gallery header into a compact sticky status bar, while keeping active sidebar filters visible in the Images scope.

### Fixed
- **Bubble titles didn't refresh immediately after note edits.** Active-workspace bubbles now read the live note title/content from the note doc and resubscribe to title/content/checklist changes, instead of relying on stale registry-only values.
- **Switching workspaces from Images got stuck or hung on loading.** Workspace clicks now return to the notes view, and the underlying note grid stays mounted so workspace activation can still complete and dismiss the splash screen properly.

## 1.1.30 - 2026-03-30

### Added
- **Device-local note-card completed-state persistence.** Checklist note cards now restore the completed-items dropdown state immediately on the same device, including after reloads and offline restarts.

### Changed
- **iOS Safari and standalone mobile polish.** Updated viewport handling, safe-area layout, modal spacing, and note-card/checklist touch targets to behave more consistently on iPhone Safari and iOS installs.
- **List and strip drag interactions now animate like checklist moves.** Flat note rows use neighbor-shift reorder animation, suppress accidental post-drop opens on touch, and clear selection more cleanly after a mobile drag commits.
- **Completed-items controls on note cards are easier to use.** Expanded spacing, a clearer disclosure arrow, and larger invisible checkbox hit targets reduce accidental taps on mobile without changing how big the visible controls actually look.

### Fixed
- **Bubble scoring grew notes just from opening them**, which made "important" mean "recently glanced at." Internal access/seeding writes are now excluded from note activity timestamps, so bubble size reflects meaningful updates instead of editor/view lifecycle noise.
- **Bubble size wasn't consistent across devices.** Bubble importance no longer mixes in device-local activity storage, so the same note renders with the same weight everywhere instead of looking different depending on which device you're on.
- **iOS Safari refresh jumped to a different workspace out of nowhere.** Startup now always seeds the local workspace-selection cache during auth/bootstrap flows, preventing a refresh from landing on a transient server workspace left behind by background preload.

## 1.1.29 - 2026-03-29

### Added
- **Four note-grid view modes, with persistence.** Added `Card`, `List`, `Strip`, and `Bubble` view modes with a dedicated top-of-grid toggle. The selected mode is stored locally per device and restored on next load.
- **List and strip layouts for notes.** `List` mode renders compact one-row notes (title + status badges), while `Strip` mode renders taller rows with a one-line content preview for faster scanning.
- **Cross-workspace bubble overview.** A new `Bubble` mode visualizes notes from every accessible workspace in a three-lane layout with size-weighted emphasis, workspace color distinction, and zoom controls (Ctrl+scroll or pinch).

### Changed
- **Grid rendering now supports mode-specific layouts.** The Note Grid conditionally renders masonry cards or flat rows depending on the active mode while preserving existing selection and more-menu behavior.
- **Localized view-mode labels.** Added English and Spanish locale strings for every view mode control and accessibility label.

## 1.1.28 - 2026-03-29

### Added
- **Per-user note color preferences.** Note background colors now live in each user's local device storage instead of the shared Yjs note document. Color choices are completely private now — changing a note's color on one account no longer broadcasts the change to collaborators, which honestly should have been the default from day one. Legacy color tokens already written to the Yjs doc stay visible as a migration fallback until you pick a new color.

### Fixed
- **Shared notes couldn't be drag-reordered.** Accepted shared notes silently snapped back to their original position after every single drag. The note-order guard was treating shared note aliases as orphans (since they don't appear in the user's own notes registry) and deleting them from the order array on every render — a slow-motion self-inflicted wound. Shared aliases are now whitelisted, so committed drag positions actually stick.

## 1.1.27 - 2026-03-29

### Added
- **Past-due reminder filter, in two places.** Added `Past due` under both `Sorting > Filters` and `Reminders`, so overdue reminder notes can be isolated quickly instead of scrolled past.
- **Sort-direction toggles for primary sort modes.** `Date created`, `Date updated`, and `Alphabetical` now support explicit ascending/descending direction with visible direction markers.

### Changed
- **Sort chips support in-place direction toggling.** The `Sort:` filter chip at the top of the notes grid is now interactive for toggleable sort modes, so direction can flip directly from the grid without reopening sidebar menus.
- **Mobile sidebar spacing and expansion behavior tuned.** Sub-item touch spacing was adjusted for coarse pointers while preserving tight vertical stacking; expanded sorting groups now remain visible without clipping inside an internal submenu scroller.
- **Workspace sidebar row simplified.** Removed the inline `- <active workspace>` text next to the `Workspace` top-level entry.
- **Redis deployment guidance clarified and enabled by default in compose.** Documentation and compose defaults now describe Redis as recommended for push badge reliability and required for multi-instance setups.

### Fixed
- **Mobile/PWA reminder notifications couldn't reliably be cleared.** Clear action enablement now respects pending reminder count in addition to currently-loaded reminder rows, preventing a disabled clear state when the count was very much not zero.
- **Sorting submenu overlap/legibility issues.** Adjusted submenu row metrics and nested spacing to avoid overlap and preserve readability when multiple sorting sections are expanded at once.

## 1.1.26 - 2026-03-29

### Fixed
- **Notification bell badge stopped showing after re-scheduling a reminder.** When a note reminder fired, the user opened the notifications panel (acknowledging it), and then re-scheduled a new reminder for the same note — the badge never showed again. The `PUT /api/push/reminder` upsert wasn't resetting `notificationAcknowledgedAt` on the update path, so the re-scheduled reminder's next firing still looked acknowledged in the DB. The upsert now explicitly clears `notificationAcknowledgedAt: null` on update, so each new reminder cycle starts fresh instead of inheriting old state.
- **Notification bell badge didn't update in real time without Redis.** In single-instance deployments without Redis, the reminder scheduler had no way to push a `reminder-fired` WS event to open browser tabs directly — it only published to Redis, a no-op when Redis is absent. The scheduler now accepts an `onReminderFired` callback that does both the in-process WS broadcast and the Redis cross-instance publish, following the same pattern as every other workspace-metadata event. The badge now refreshes the moment a reminder fires, Redis or no Redis.

## 1.1.25 - 2026-03-29

### Fixed
- **Infinite WS reconnect storm with multiple tabs, eliminated.** With two browser tabs open on different workspaces, switching workspace in one tab updates the JWT cookie to the newly-active workspace. The other tab's Yjs providers then reconnect carrying the new JWT but the *old* workspace's room prefix (e.g. `oldWorkspaceId:__notes_registry__`). The server's namespace check saw the prefix mismatch, found no `noteCollaborator` row for registry rooms, and closed the connection — which the client immediately retried, flooding the server with queries and making the connection indicator flicker forever. Fix: when the room prefix doesn't match the JWT's active workspace, the server now first checks whether the user is a **member of the room's workspace** (the actual correct security boundary). If they are, the connection is allowed with their role in that workspace. Only if they're not a workspace member does it fall back to checking for a shared-note collaborator entry.

## 1.1.24 - 2026-03-30

### Fixed
- **Bell badge only updated on devices that actually received a push notification when a reminder fired.** The scheduler now publishes a `reminder-fired` workspace-metadata WS event (scoped to the owner) immediately after the push is sent. Any open browser tab for that user picks it up and calls `refreshNoteShareState` directly, updating the badge without waiting for a manual refresh or reconnect.
- **Notification panel didn't list fired reminders at all.** The bell panel previously showed only share invitations and app updates — fired reminders never showed up as actionable entries, which is a strange omission for a reminders feature. A new `GET /api/push/reminders/fired` endpoint returns unacknowledged fired reminders (note title, due time). The notifications panel now renders a reminder section at the top; clicking **Open note** closes the panel and navigates to the note, switching workspaces first if needed.
- **Multiple reminder notifications collapsed into one, silently.** All reminder push notifications shared the same `tag: 'freemannotes-reminder'`, so a second reminder would just replace the first in the notification tray without telling anyone. Each reminder now uses a per-note tag (`freemannotes-reminder-{noteId}`), so they show up as distinct notifications like they should.

## 1.1.23 - 2026-03-29

### Fixed
- **Note reminders didn't reliably fire push notifications.** The server-side scheduler only searched for reminders whose `reminderAt` was within the upcoming 60-second window (`gte: now`) — any reminder whose window had already elapsed (created after the scheduler already scanned that slot, or a server restart happened at the wrong moment) got permanently skipped, forever. The query now uses only an upper bound (`lte: windowEnd`), so past-due unfired reminders get caught and fired immediately (0ms delay) on the next cycle instead of just being abandoned.
- **Notification bell didn't badge for fired reminders at all.** The in-app bell previously had zero concept of reminders — only share invitations and app updates counted. A new `notificationAcknowledgedAt` column on `NoteReminder` tracks whether you've seen the in-app entry. Two new endpoints (`GET /api/push/reminders/pending`, `POST /api/push/reminders/acknowledge`) expose the unacknowledged count; `refreshNoteShareState` fetches it in parallel with share data, and `totalNotificationCount` includes it. Opening the notifications panel acknowledges all fired reminders and clears the badge.

## 1.1.22 - 2026-03-28

### Added
- **Push notification system (VAPID / FCM).** New `server/pushService.js` delivers Web Push to browsers and PWA installs via VAPID, and Firebase Cloud Messaging to iOS Capacitor builds. A dedicated `server/pushRouter.js` exposes `/api/push/*` REST endpoints for subscription management, status and delivery-log retrieval, test notifications, and reminder registration. Three new Prisma models — `PushSubscription`, `PushNotificationLog`, and `NoteReminder` — back the feature (migration `phase17_push_subscriptions`). Environment variables `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` and `FCM_PROJECT_ID`/`FCM_CLIENT_EMAIL`/`FCM_PRIVATE_KEY` control which channels are actually active.
- **Notifications settings panel in Preferences.** A new `NotificationsSection` component under a Notifications tab shows subscription status, recent delivery logs, and controls for subscribing, unsubscribing, re-registering, and sending a test push.
- **Server-side note reminder scheduling.** When a note reminder is set, the client syncs the timestamp to the server via `PUT /api/push/reminder`. A 60-second poll scheduler fires a push at the reminder time even when the client is offline.
- **Push on workspace invite.** When a workspace invite is sent to an existing registered user, a push notification fires immediately alongside the in-app invite event.
- **Push on note share.** Sharing a note with a registered user now fires an immediate push notification to the recipient too.

### Changed
- **User Management modal uses accordion layout now.** The Users list and Create User form are independently collapsible disclosure panels, matching the pattern already used by Share Note and Share Workspace.
- **Admin user usage stats now report real image and file-storage totals** instead of a hardcoded lie. `/api/admin/users` previously hardcoded `images: 0` and `filesBytes: 0`; it now runs parallel `NoteImage` and `NoteDocument` Prisma aggregates per user and returns accurate counts and byte totals.
- **Manage Collections modal: clicking the active parent collection now deselects it.** Previously there was no way to clear a parent selection from the tree picker without a separate button; clicking the highlighted item now toggles it off.
- **Collection tree sub-item path text removed.** The secondary path label (e.g. "travel / mexico") that appeared below each collection name in management modals is gone.
- **Accordion section titles carry an accent-color pill now.** The section summary label in all three accordion modals (Share Note, Share Workspace, User Management) renders with `--color-accent` foreground, tinted background, and a matching border for clearer visual hierarchy.
- **Trash note cards get the full visual treatment and one-tap restore.** Trashed cards render desaturated, dimmed, and with content blur. Metadata chips are pointer-events disabled. A centered circular restore button overlays the card. Long-press still opens the more-menu on trash cards, same as normal cards.

### Fixed
- **Admin panel always showed 0 images and 0 file bytes for every single user**, no matter how much they'd actually uploaded. Root cause: `adminRouter.js` set `filesBytes = 0` unconditionally — not a bug so much as never having been implemented. Fixed by adding parallel `noteImage.aggregate` and `noteDocument.aggregate` queries and computing real totals from the results.

## 1.1.21 - 2026-03-28

### Added
- **Collections, labels, and reminders for notes.** Added workspace-scoped metadata registries, note assignment flows, reminder scheduling, metadata chips, and explorer-style management modals for organizing notes beyond simple folders.

### Changed
- **Metadata-aware sidebar, filtering, and search.** Collections now render as a nested explorer in the sidebar and modals, active metadata filters show as removable chips, and global search now merges collection and label matches from both offline and server-backed results.
- **Sorting and grouping controls restored.** The Sorting menu again supports manual/date/alphabetical modes plus nested filter and grouping controls, and the note grid can render grouped sections like This week and Last week.
- **Metadata modal and sidebar polish.** Metadata dialogs now share a compact tree picker system with internal scrolling, and nested sidebar submenu spacing was tightened for desktop and mobile.
- **About hero ambient portrait overlay.** Added a faint right-side `FreemanFace` graphic in Preferences > About to reinforce branding without overpowering the primary icon and copy.
- **About HUD layout and metric grouping refinement.** Rebalanced About telemetry so top-row labels render more cleanly and bottom-row metrics split into left/right groups (`Health`, `Memory` on the left; `Uptime`, `Users` on the right).
- **HL2-inspired telemetry palette tuning.** Restored a stronger classic amber/yellow HUD look while retaining theme-aware blending, so labels stay legible across custom light/dark palettes.

### Fixed
- **WebSocket forbidden-namespace reconnect spam.** Session/bootstrap refresh now disables Yjs websocket sync before switching the client manager to a different workspace, preventing registry reconnect storms and repeated Prisma authorization queries.
- **Attachment chip and metadata overlay stability.** Attachment counts now perform a guarded initial remote refresh when local state is empty, and note-card metadata/attachment overlays close more reliably across modal, blur, and visibility transitions.
- **Manage Collections disclosure icon distortion.** Shared metadata modal tree icons keep the correct aspect ratio now, and the Manage Collections, Add Labels, and Add to Collection dialogs scroll cleanly when content grows tall instead of overflowing the modal.
- **Live health state now follows connection status.** About health values react to app connectivity transitions (`100` connected, `50` connecting, `25` offline) and refresh with telemetry polling.
- **About icon recovery after offline transitions.** The About application icon now retries cleanly when reconnecting, instead of staying broken forever once it hit an offline error once.
- **Missing desktop telemetry labels.** `Images`, `Docs`, and `Workspaces` now render as first-class HUD cells across desktop and mobile instead of collapsing into an inconsistent wrapped footer line.
- **Mobile icon edge clipping in About.** Switched the About app icon rendering to fit without side crop on narrow screens.

## 1.1.20 - 2026-03-28

### Added
- **Workspace note move modal with offline-safe replay.** Added a dedicated Move Note flow plus a local pending-move queue that records note transfers while offline and replays them once connectivity returns.
- **About telemetry HUD.** Preferences > About now includes a live status strip backed by a new authenticated `/api/system/hud-stats` endpoint exposing uptime, storage, and usage totals for signed-in users.

### Changed
- **Trash retention preference now supports "Never" with constrained presets.** User preferences now accept `7`, `14`, `30`, or `Never` (`null` in API payloads / `0` persisted server-side), and client parsing treats unset retention as `null` instead of forcing a numeric default nobody asked for.
- **About section visual redesign.** The About panel now uses the updated branding layout, compact HUD typography, and a dedicated bottom-left numeric health indicator (`100/50/25`) to preserve one-row metric density on mobile.
- **Trash view interaction model.** Trash scope now uses restore-first actions, read-only-safe note-card behavior, and updated menu/action wiring to match what you'd actually expect from an archive/trash context.

### Fixed
- **Auto-delete cleanup ran even when retention was disabled.** Scheduled trash cleanup now exits early when retention is disabled and logs the skipped cycle instead of quietly deleting things nobody wanted deleted.
- **Expired-share token cleanup on permanent trash deletion.** Cleanup now removes related note share tokens before deleting expired documents, preventing dangling share records.
- **Mobile note interactions and menu consistency.** Addressed touch/menu edge cases in note cards and more-menu behavior that could conflict with trash-mode actions.

## 1.1.19 - 2026-03-27

### Added
- **Per-device display-size controls for notes.** Added appearance settings for note-card text size, note-editor text size, and maximum note-card height, backed by local cached preferences, server preference sync, and Prisma migrations.
- **Semantic note color themes.** Notes can now store a theme-aware color token that recolors cards, editors, collaborator overlays, and attachment chips without persisting a raw color value that'd look wrong in the other theme.

### Changed
- **Editor title fields now auto-grow and wrap.** Text and checklist editor titles use autosizing textareas with reserved trailing space for upcoming action icons.
- **Checklist editing flow is more caret-aware now.** Pressing Enter inside a checklist row splits content at the caret into a new row while preserving rich-text content and hierarchy, instead of just appending a blank row wherever.

### Fixed
- **Simultaneous note-card taps opened multiple editors at once.** The card open gesture now claims a single touch interaction and suppresses competing touches until the gesture resolves.
- **Mobile shell navigation was inconsistent.** The sidebar edge swipe now works from a fresh app state, mobile search participates in overlay history, Android Back closes search, and iOS/PWA has an explicit close path instead of getting stuck.
- **Reserved workspace names weren't blocked.** Workspace creation and rename now reject duplicate names case-insensitively, including the built-in `Personal` and `Shared With Me` labels and their legacy stored forms.
- **Notification and checklist polish.** Unified bell copy now says `Notifications`, multiline checklist rows have more breathing room, and wrapped title/checklist interactions behave correctly on mobile.

## 1.1.18 - 2026-03-27

### Fixed
- **PWA icon didn't render correctly on Android launchers or iOS.** The source icon is white/light on a transparent background; adaptive-icon launchers (and iOS) fill transparent areas with their own color — often white, which made the logo effectively invisible. Added `purpose: "maskable"` icon variants (`pwa-192x192-maskable.png`, `pwa-512x512-maskable.png`) with an opaque `#0b0f16` background and the logo scaled to fit the inner 80% safe zone. The web manifest now declares four entries: the original transparent icons with `purpose: "any"` (for contexts that preserve transparency) and the new opaque icons with `purpose: "maskable"` (for adaptive launchers). `apple-touch-icon.png` was also replaced with the opaque 180×180 variant — iOS always adds a white layer behind transparent touch icons regardless of what you ask for.
- **App name was corrected to "Freeman Notes."** The installed PWA label, page title, Apple touch icon title, and in-app update notifications previously read `FreemanNotes` (one word), which got clipped to `FreemanN…` on launcher home screens because the OS had no word-break point to work with. Corrected to `Freeman Notes` everywhere (manifest `name`/`short_name`, `<title>`, `apple-mobile-web-app-title`, notification strings). Technical identifiers (package name, storage keys, DB names) are unchanged — this was purely a display-name typo, not a rebrand.

### Added
- **`scripts/generate-maskable-icons.mjs`** — a utility script that regenerates the maskable icon variants and `apple-touch-icon.png` from the source `pwa-512x512.png` using `sharp`. Re-run it whenever the source icon changes.

## 1.1.17 - 2026-03-27

### Fixed
- **Infinite DB call storm whenever the Share Workspace modal was open.** The `onInviteChanged` event handler in `SendInviteModal` was calling `loadInviteState(false)` (a server fetch) in response to `WORKSPACE_INVITE_STATE_EVENT`, which fires after every local IndexedDB write. The server fetch wrote to IDB, re-emitted the event, and created an unbounded loop that slowly exhausted the PostgreSQL connection pool — a self-feeding fire. Fix: the handler now calls `loadInviteState(true)` (cache-read only), since the event actually signals "local cache updated," not "server has new data."
- **Personal workspace wasn't pinning to the top of the sidebar and switcher.** The `systemKind === 'PERSONAL'` check never matched, because personal workspaces have `systemKind: null` in the database — they were being identified by the name pattern `Personal (<userId>)` instead. Added `isPersonalWorkspace()` to `workspaceDisplay.ts` and used it in both the sidebar sort and the workspace switcher modal.
- **Misleading "check cookie/reverse-proxy" error showed up after the server was just overloaded.** The auth error shown when `/api/auth/me` fails right after a successful login POST now reads "server may be temporarily unavailable — please try again" before jumping straight to proxy/cookie configuration suspicion.

### Changed
- **Manage Workspaces button moved to the sticky top of the workspace dropdown.** Previously stuck at the bottom of the scroll container, it's now pinned above the list, so it's reachable no matter how long the workspace list gets.
- **Manage Collections button mirrored to the sticky top of the Collections dropdown.** Same treatment applied to the Collections sidebar submenu.
- **Sidebar submenus are now bounded scrollable regions.** Both workspace and collections submenus have `max-height` and `overflow-y: auto`, so long lists scroll within the sidebar instead of overflowing it entirely.
- **Mobile sidebar scrollbars hidden.** On touch devices, `scrollbar-width: none` and `::-webkit-scrollbar { width: 0 }` suppress overlapping scrollbar chrome inside the sidebar.
- **Share icon redesigned for mobile.** The workspace share button is now a transparent icon-only button with accent highlight on hover/focus. Desktop shows it only on row hover; mobile keeps it always visible at reduced visual weight.

## 1.1.16 - 2026-03-27

### Added
- **Background workspace preload for full offline coverage.** When the app comes online (or 5 seconds after login), a background loop iterates every workspace the user belongs to, activates each one server-side, and pulls its complete registry + all notes into IndexedDB via temporary Yjs providers. This means every workspace is available offline, even one you've genuinely never opened on this device before.
- **Dedicated workspace-selection cache (`workspaceSelectionCache.ts`).** A new localStorage key (`freemannotes.workspace.selection.cache.v1`) tracks the last chosen workspace independently of the auth-session cache. Written on every workspace switch (including offline switches) and read at startup before the server session restores, so the locally-selected workspace never gets clobbered by a stale server response.

### Fixed
- **Offline edits from multiple workspaces didn't all sync on reconnect.** Previously only the server's last active workspace got flushed on reconnect; offline edits made in any *other* workspace were silently lost until you manually switched back to them. The reconnect path now calls `indexedDB.databases()` to discover every workspace with local data, activates each in sequence, and flushes pending Yjs updates before finally activating the target workspace.
- **WebSocket "forbidden namespace" storm, eliminated.** WebSocket sync now stays disabled until the server session successfully activates to the target workspace. Opening WS rooms before activation completed caused the server to reject every message with `1008 forbidden namespace`, triggering an unrecoverable reconnect loop that just spun forever.
- **Workspace label flipped visibly on reconnect.** `refreshActiveWorkspace` now skips updating the displayed workspace name if the server returns a different workspace ID than the locally-selected one, preventing a transient flash of the old workspace name during the activation handshake.
- **Offline workspace switch reverted itself on page refresh.** The service worker can serve a cached `/api/auth/me` response while the backend is unreachable; the app previously misread this as a successful online probe and reverted to the server's (stale) workspace. Network errors during workspace activation are now distinguished from actual server rejections — a network error triggers offline mode while preserving the locally-selected workspace instead of overwriting it.
- **IndexedDB snapshot was overriding an already-determined workspace.** The `loadSidebarWorkspaces` hydration path now only falls back to the IndexedDB active-workspace snapshot when no workspace is set at all, preventing a race where a stale IDB timestamp reverted an already-resolved offline switch.
- **`DocumentManager.discoverLocalWorkspaceIds()`** — new public method that enumerates every `${workspaceId}:${docId}` IndexedDB database and returns the unique workspace ID prefixes, with a graceful fallback when `indexedDB.databases()` isn't available.
- **`DocumentManager.flushPreviousWorkspaceEdits()`** — verifiably flushes offline Yjs edits for a no-longer-active workspace: opens isolated temporary IDB + WS providers, waits for the Yjs state-vector exchange, then tears them down, without touching the active workspace's providers.
- **`DocumentManager.preloadWorkspaceFromServer()`** — new public method that syncs a workspace's full dataset (registry then all notes) from the server into IndexedDB using temporary providers, enabling offline access to workspaces that have never been opened on this device.

### Changed
- **Workspace switcher pinning order.** The switcher now always shows Personal first, then Shared-With-Me, then user-created workspaces, with the active workspace within the user-created group floating to the top.
- **`systemKind` values normalized to uppercase.** `mapWorkspaceList` and `mapWorkspaces` now call `.toUpperCase()` on `systemKind`, so PERSONAL/SHARED_WITH_ME comparisons stay case-insensitive against whatever casing the server happens to send.
- **`onOnline` handler now always probes the session.** The `probeSession` call is no longer gated on `authOfflineMode` — any workspace switch made while online-but-later-going-offline also needs server re-activation on reconnect, and the old gate was preventing that.
- **Background preload is aborted on manual workspace switch.** `handleWorkspaceActivated` increments `backgroundPreloadAbortRef`, so a user-initiated switch immediately cancels any in-progress preload cycle instead of letting it clobber the new selection later.
- **Sidebar workspace name display styles.** Added `sidebar-workspace-inline-summary`, `sidebar-workspace-inline-label`, `sidebar-workspace-current-inline-text`, and `sidebar-workspace-manage` CSS classes to support the updated inline workspace name layout.

## 1.1.15 - 2026-03-26

### Fixed
- **Offline open/close spammed sync work for no reason.** Opening and closing notes while offline no longer triggers redundant sync churn, and reconnect refresh behavior is now scoped to the changed attachment domain instead of everything at once.
- **Attachment chips and overlays weren't stable on mobile.** Expanded chips now close safely via Android Back, avoid click-through to underlying notes, keep active cards above blur layers, and prevent off-screen dropdown placement.
- **Collaborator/media panel scroll interactions bled into the page.** Expanded chip and media panel interactions now isolate internal scrolling and stop accidental page/grid scroll or unintended dismisses.
- **URL preview rail spacing on note cards left an awkward gap.** Mobile note-card URL previews now sit flush to the card bottom with the gap removed.
- **Drag froze near the top edge.** Drag bounds now clamp correctly against section/scope geometry, so dragging to the top edge no longer stalls or locks up entirely.
- **Realtime attachment update reliability was spotty.** Metadata fanout and attachment refresh pathways now propagate link/document/media count updates more reliably across clients.
- **Image viewer swipe transition showed an artifact.** Swiping to adjacent images no longer flashes the previous frame before the next one renders.
- **Media panel visual noise, reduced.** Removed the default `synced` status line and removed OCR thumbnail chips from image tiles — information nobody needed to see at a glance.
- **Media panel caret bled through the sheet.** Caret visibility is now suppressed while the media sheet/flyout is open.

### Changed
- **Media sheet tab transitions.** Added animated transitions for media tab changes across note, checklist, and text editors.
- **Attachment browser modal shell.** Mobile attachment browser modal now uses safer backdrop press semantics and a dedicated handle affordance.
- **Editor/mobile spacing and sheet polish.** Updated layout spacing and sheet styling to keep scope/header/card geometry consistent on small screens.
- **Localization and rich-text support refinements.** Updated i18n and rich-text handling paths touched by the media/editor interaction fixes above.

## 1.1.14 - 2026-03-26

### Fixed
- **Offline image uploads looked stuck**, even though they weren't. File uploads now queue immediately offline, close the modal without a hanging spinner, and replay reliably on reconnect.
- **Theme preferences didn't apply while offline.** Local theme changes now apply and persist instantly, then sync back to user preferences once connectivity returns.
- **Offline image previews lost their sharp framing.** Cached/queued media thumbnails now preserve aspect ratio and improved progressive quality, so note image tiles stay clear and correctly cropped offline instead of looking squashed.
- **Workspace renaming didn't work offline.** Renames now queue, apply to cached workspace snapshots immediately, and replay to the server on reconnect.
- **URL preview metadata didn't hydrate after an offline reconnect.** Link sync now uses queue-aware reconnect retries, deduplicated background hydration, and placeholder-safe merge rules, so metadata resolves without needing a manual page refresh to shake it loose.

## 1.1.13 - 2026-03-16

### Added
- **Bell-based app update notifications.** Available app updates and post-update confirmations now appear in the main notifications modal, so update status is visible alongside invites and link issues instead of living somewhere separate.

### Changed
- **Safer automatic PWA updates.** Service-worker refreshes now wait until the app is idle or no longer blocked by active editors and modals before applying automatically, instead of yanking the rug out mid-edit.
- **Android launch icon metadata.** The web manifest now advertises the standard 192px and 512px app icons as both regular and maskable-capable launch assets, so Android uses the current primary branding during install and startup.

## 1.1.12 - 2026-03-16

### Changed
- **Subtle header connectivity indicator.** The app icon now carries a thin status line that stays invisible while connected, uses the active theme accent while reconnecting, and switches to a soft animated red scan when offline.

## 1.1.11 - 2026-03-16

### Added
- **Dedicated User avatar settings.** Preferences now exposes a User section with a standalone avatar editor modal that reuses the registration crop flow for profile photo updates.

### Changed
- **Shared avatar crop plumbing.** Avatar image preparation now runs through a shared client helper, so registration and in-app profile edits follow the same crop and export behavior instead of two slightly different implementations.

### Fixed
- **Immediate avatar refresh after save.** Saving a profile photo from Preferences now updates the current session avatar immediately and keeps the cached authenticated profile in sync.
- **Realtime collaborator avatar propagation.** Profile image uploads now publish targeted metadata events, so connected collaborators refresh user avatars without opening another screen or reloading.

## 1.1.10 - 2026-03-16

### Changed
- **PWA install identity.** Android install metadata now uses `FreemanNotes` for both app name and short name, and the web manifest advertises the standard 192px/512px icons instead of the maskable set.

### Fixed
- **Link-preview image hydration was incomplete.** Note-card URL preview rails now background-refresh incomplete cached preview rows, and the server rehydrates stale link preview metadata on fetch, so hero images show up without needing to open the editor first.
- **Docker avatar upload reliability was shaky.** Post-registration avatar uploads now wait for the authenticated session to be confirmed before sending the multipart request, reducing missed writes in container deployments.
- **Docker upload diagnostics were missing.** Container startup now warns when the configured upload directory isn't writable by the runtime user, making bind-mount permission problems visible immediately instead of a silent failure three steps later.

## 1.1.0 - 2026-03-16

### Added
- **Progressive Web App support.** Added `vite-plugin-pwa`, an installable web manifest, generated app icons, a custom service worker, offline-ready/update state, and install flows for both prompt-capable browsers and iOS Safari.
- **Queue-aware offline sync bridge.** Existing note, link, document, media, and collaborator offline queues now request background sync through the shared PWA client/service-worker path instead of waiting only for a foreground reconnect.

### Changed
- **Preferences install surface.** Preferences now only shows app-install actions when installation is actually available, with browser-specific instructions and mobile-safe modal overflow handling.
- **Production avatar freshness.** Profile image uploads now return cache-busted URLs, so a newly-registered avatar shows up immediately in Docker and other long-cache deployments instead of waiting out a stale cache.
- **Collaborative preview hydration.** Note-card link rails now treat live Yjs link metadata changes as a signal to refresh cached remote previews, so collaborators see preview content update without a manual reload.

### Fixed
- **Offline navigation and caching behavior needed work.** The service worker now preserves an app-shell fallback for navigations, keeps API/image caching scoped by intent, and avoids filling image cache storage with oversized local originals.
- **Remote link-preview propagation was inconsistent.** Server-fetched link preview records now emit the same change event as local queue writes, keeping rails, panels, and fresh devices in sync after remote refreshes.
- **WebP avatar delivery was mislabeled.** Production upload serving now correctly advertises `image/webp` for normalized profile photos.

## 1.0.98 - 2026-03-16

### Added
- **Unified selected-text copy conversion.** Full text editors now support copying the active selection as either Markdown or Rich Text using shared conversion utilities, also scaffolded for browser extension, Android, and iOS reuse down the road.
- **Offline note search coverage.** Search now falls back to local note, OCR, document, link-preview, and collaborator caches when the app is offline, instead of just coming up empty.
- **Doc-viewer based document reader.** Document browsing now uses `@iamjariwala/react-doc-viewer` with cached blob resolution, built-in annotation persistence, and safer fallback download handling for unsupported formats.

### Changed
- **Text editor copy UX.** The previous selection bubble copy flow has been replaced with toolbar copy-mode toggles, desktop/mobile shared state, a heading dropdown, and copy-mode toasts that align with normal keyboard/browser copy behavior.
- **Document availability controls.** Document-add entry points now show temporary Coming Soon states while existing document browsing remains available through the new viewer pipeline.
- **Offline/media refresh behavior.** Note-card attachment and link-preview surfaces now avoid unnecessary remote refreshes during drag/reorder work while still allowing one-time hydration on fresh devices.

### Fixed
- **Mobile copy-mode parity.** Floating mobile toolbars now default to Rich Text, stay in sync with the underlying editor state, and render copy-mode status toasts above the visible toolbar instead of underneath it.
- **Clipboard fidelity was inconsistent.** Markdown and rich-text copy conversion now preserve block structure, line breaks, tables, and task-list markers more reliably across paste targets.
- **Fresh-device and offline preview hydration were rough around the edges.** Link preview art, cached document blobs, splash timing, and document-viewer refresh behavior all tolerate cold starts, websocket nudges, and offline reopen flows better now.

## 1.0.97 - 2026-03-14

### Added
- **Document attachments with in-app browsing.** Notes can now carry PDFs and office-style documents with upload queues, OCR-backed text extraction, generated previews, and dedicated image/link/document attachment browsers.
- **Link preview infrastructure.** Notes now persist URL preview metadata, resolve richer site cards server-side, surface failed preview notifications, and expose link management in cards, editors, and note menus.
- **Attachment-aware note chips.** Note cards now use a single attachment chip that expands into images, links, and documents, instead of every attachment type fighting for its own limited chip space.

### Changed
- **Rich-text editing breadth.** Editors now support broader Markdown paste conversion, task lists, tables, blockquotes, code blocks, horizontal rules, extra heading levels, and URL-preview insertion directly from the toolbar.
- **Note-card preview fidelity.** Cards now render richer text structures, compact table summaries, tighter link rails, and consistent attachment/browser styling across desktop and mobile.
- **Grid ordering durability.** Drag-and-drop now preserves intended column placement more reliably across devices by syncing column slots alongside reading order.
- **Release documentation.** Updated code comments across the new attachment, document, link-preview, and modal plumbing, plus refreshed top-level project docs for self-hosted deployment.

### Fixed
- **Drag-and-drop stability regressions.** Fixed post-drop reshuffling, tall-card placement drift, and horizontal swaps that were triggering before the dragged card had even visually crossed columns.
- **Editor and modal scroll behavior needed cleanup.** Hidden editor scrollbars now stay scrollable, the background grid stops scrolling while editors are open, and mobile attachment/document modals properly lock background scroll.
- **Preview hydration and collaboration polish.** Fixed rich preview materialization after reload, collaborator modal access-state timing, viewer-role media visibility, and several mobile editor/caret interaction edge cases.

## 1.0.95 - 2026-03-13

### Added
- **Durable offline image previews.** Viewed note images now fall back through service-worker cached full images, IndexedDB-backed preview blobs, and explicit placeholders, so media stays understandable offline after reloads instead of just going blank.

### Changed
- **Realtime media refresh routing.** Note-media websocket nudges now stay scoped to media state, coalesce burst deletes per note, and update note chips across devices without repainting the rest of the workspace UI.
- **Mobile media viewer polish.** The fullscreen image viewer now relies on Back-only dismissal, keeps its header actions stable on coarse-pointer layouts, and surfaces offline-preview context inline.

### Fixed
- **Image and collaborator chip hydration was inconsistent.** Note cards now resolve shared aliases back to source room IDs, refresh image counts on first paint, and hydrate collaborator chips correctly on fresh devices and same-user multi-session setups.
- **Offline media controls were too restrictive.** Remote thumbnail delete affordances remain enabled offline, so queued image removals can be staged directly from the gallery instead of waiting for connectivity.

## 1.0.94 - 2026-03-12

### Added
- **Image uploads, galleries, and OCR search.** Notes now support file and URL image imports, thumbnail galleries, fullscreen viewing, server-side OCR extraction, and global search matches that include extracted image text.
- **Offline-safe media staging.** Added IndexedDB-backed upload and delete queues, so note media changes appear immediately offline and replay once connectivity returns.
- **Archive-aware media/search plumbing.** Note metadata, search grouping, and image result routing now include archive state alongside Personal, shared, and workspace note locations.

### Changed
- **Mobile media navigation.** Image viewers and note media sheets now use layered history tokens, swipe navigation, and explicit close routing, so Back closes the top-most media surface before unwinding the editor underneath it.
- **Search result context.** Workspace labels, collaborator matches, and image-result placeholders now render clearer prefixes, hide raw UUIDs, and open directly into the relevant note or media browser.
- **Container OCR runtime.** Docker packaging and compose defaults now ship the Python/PaddleOCR runtime and OCR environment wiring required for note-image processing in production.

### Fixed
- **Shared-note placement visibility was off.** Notes accepted into Personal or other workspaces now render in the active workspace view instead of being locked to only Shared With Me.
- **Collaborator chip and modal correctness.** Shared-note collaborator summaries now exclude self from note-card chips, preserve owner labeling, and avoid inherited-workspace mislabeling for recipients.
- **Media viewer regressions.** Fixed mobile tap/click conflicts, fullscreen stacking, zoomed viewer gestures, and editor/media back-stack crashes introduced during the image browser rollout.

## 1.0.93 - 2026-03-11

### Added
- **Collaborator note chips and filter flow.** Note cards now surface collaborator count chips, open a collaborator picker overlay with avatar rows, and let users filter the notes grid by collaborator directly from the card.
- **Docker beta deployment assets.** Added a container entrypoint, deployment env template, persistent upload volume wiring, and hardened Docker packaging for beta self-hosting.
- **GHCR publish workflow.** Added a GitHub Actions workflow that builds the root Dockerfile and publishes `ghcr.io/daxtond/freemannotes:latest` on every push to `main`.

### Changed
- **Collaborator overlay UX.** The collaborator picker now uses a compact staged hopscotch animation, caps growth after ten collaborators, and hides native scrollbars while preserving touch and wheel scrolling.
- **Deployment documentation.** Docker and beta-hosting docs now reflect the automatic database bootstrap path, required runtime secrets, and the new GHCR image publishing flow.

### Fixed
- **Mobile note chip spacing and density.** Note-card chip rails now fit tighter mobile layouts, preserve finger-friendly spacing above note content, and keep overlay rows aligned to the panel width.
- **Docker runtime defaults.** The shipped container now prepares its upload directory at startup and keeps runtime configuration out of the image via deployment env files.

## 1.0.92 - 2026-03-11

### Added
- **Identifier-based workspace invites.** Workspace sharing now accepts either a username or an email address, resolves existing accounts for in-app delivery, and keeps the offline invite queue aligned with the same identifier-based flow.
- **Password confirmation and strength guidance.** Registration and admin password reset now include confirm-password entry plus a shared password-strength indicator backed by the same client/server policy.

### Changed
- **Admin password reset workflow.** User management now opens a dedicated reset modal that sets the new password directly instead of generating a temporary password nobody wants to relay by phone.
- **Release documentation.** Added targeted implementation comments across the new workspace-invite, activation, and password-policy paths introduced in this patch release.

### Fixed
- **Workspace activation hydration was slow.** Accepting or activating a workspace now confirms the server session before reconnecting realtime state, so notes appear immediately without a manual refresh.
- **Collaboration and invite polish.** Note collaborator lists now surface workspace-inherited access correctly, stale online member mutations no longer fail on cached roles, and the share-workspace label layout no longer overlaps the identifier input.

## 1.0.91 - 2026-03-11

### Added
- **Workspace sharing and invite management.** Added secure workspace share links, richer invite delivery paths, invitation notifications, workspace member management, and offline-safe invite replay plumbing.
- **Role-aware workspace access controls.** Added shared workspace role helpers across the client and server, so `OWNER`/`ADMIN`/`EDITOR`/`VIEWER` behavior stays consistent for navigation, editing, sharing, and websocket sync.
- **Release documentation for new interaction paths.** Added targeted comments across the newest sidebar focus handling, rich note-card preview rendering, and editor backdrop guards.

### Changed
- **Sidebar and modal polish.** The workspace submenu now restores focus safely when hidden, the desktop sidebar flyout is wider, dropdown text sizing is aligned, and workspace share affordances now sit inside the workspace row on desktop and mobile.
- **Sharing UX.** Workspace and note sharing now support QR/link flows, in-app invite delivery, collaborator/mobile history integration, pending invitation review, and protected handling for system workspaces.
- **Note preview fidelity.** Note cards now render rich text formatting, list markers, links, and alignment from stored TipTap/Yjs content while flattening headings for compact previews.

### Fixed
- **Collaborator and invite mobile regressions.** Fixed oversized mobile dropdowns, mobile back-button behavior for collaborator flows, and the more-menu history conflict that could hide the collaborator modal.
- **Rendering and selection stability.** Fixed the React snapshot loop behind error 185, prevented accidental editor close when text selection ends outside the overlay, and kept note-card checklist text in sync with rich content.
- **Workspace safety and access correctness.** Prevented deletion of protected Personal and Shared With Me workspaces and enforced read-only behavior for viewer access in editors, cards, and websocket sync.

## 1.0.9 - 2026-03-10

### Added
- **Shared With Me selection persistence.** Added per-device storage for the active Shared With Me folder, so shared subtree selection survives reloads, restores, and workspace re-activation.
- **Earth & Neutral theme family.** Added a new curated theme category with sixteen earthy and neutral palettes, plus localized picker labels in English and Spanish.
- **Offline collaborator queue cache.** Added IndexedDB-backed collaborator snapshot and action-queue storage, so collaborator changes can be staged offline and replayed once connectivity returns.

### Changed
- **Workspace and mobile shell UX.** Simplified the mobile header into a fixed single-row layout with a search overlay, made the workspace tree scrollable, surfaced the active workspace path in the sidebar, and added a sticky scope chip above the notes grid.
- **Share notification and collaborator flows.** Shared placement lookups now target the Shared With Me workspace explicitly, notification history can be cleared locally, collaborator rows show richer identity data, and collaborator role edits now sync through the same offline-safe pipeline.
- **Release documentation.** Added targeted functional comments across the new offline collaborator cache/replay and notification dismissal paths.

### Fixed
- **Dev authentication under Vite was unreliable.** Login now waits for `/api/auth/me` to confirm a real session before entering the authenticated state, and local dev cookies no longer get marked `Secure` on plain HTTP where they'd just get silently dropped.
- **Shared With Me disclosure wasn't correct.** Shared folders stay visible even when Personal is active, and accepted placements restore the intended shared folder instead of collapsing back to the workspace root.
- **Mobile sidebar stability was off.** Opening the mobile drawer no longer shifts the notes grid mid-scroll, because the page lock now uses overflow suppression instead of `position: fixed`.

## 1.0.80 - 2026-03-09

### Added
- **Note collaboration and recipient placement flows.** Added collaborator management, share notifications, Shared With Me placement handling, and accepted-shared-note alias mounting, so users can receive notes into Shared With Me or Personal views.
- **Workspace and note share link tooling.** Added link-generation, copy/open, QR rendering, and client-side caching for workspace invites and public note share links, including public share route rendering.
- **Shared With Me system workspace support.** Added server helpers and note-share APIs to provision the system workspace, persist accepted placements, and expose collaborator/invitation state to the client.

### Changed
- **Workspace sidebar behavior.** Shared With Me now uses normalized display labels, nested folder disclosure, and root-vs-subfolder filtering, so shared notes surface in the correct workspace branch instead of the wrong one.
- **Invitation and share UX.** Workspace invites can now be generated without SMTP delivery, collaboration modals follow the active theme, and share notifications present richer note/inviter context with explicit placement choices.
- **Release documentation.** Added branch-level and inline implementation comments across the new sharing, routing, caching, and collaboration flows introduced in this release.

### Fixed
- **Collaboration permissions were backwards for recipients.** Recipients now see self-removal instead of owner-style revoke controls, and self-removal no longer throws a forbidden error while still, somehow, actually removing access successfully.
- **Live collaboration refresh lagged behind reality.** Open collaborator and notification views now refresh when remote users accept, decline, revoke, or relocate shared notes.
- **Shared With Me placement correctness was off.** Shared With Me root no longer duplicates subfolder contents, and switching workspaces on desktop no longer collapses the Shared With Me disclosure list.

## 1.0.71 - 2026-03-09

### Added
- **Workspace deletion recovery plumbing.** Added live-workspace server helpers, cross-instance workspace metadata event handling, and client IndexedDB queue/snapshot support, so deleted workspaces immediately roll users onto a valid fallback workspace instead of leaving them stranded.
- **Per-device quick-delete preference for checklist rows.** Added device-scoped persistence and preferences UI for always-visible checklist delete affordances on touch devices.

### Changed
- **Workspace switching offline model.** Workspace creation/deletion now uses a cache-first modal/sidebar flow with queued offline mutations that replay when connectivity returns.
- **Mobile editor keyboard handling.** Text and checklist editors now keep the software keyboard stable across row activation, drag handoff, quick-delete, and floating-toolbar presentation changes.
- **Rich-text behavior and spacing.** Full note editors now use tighter single-line Enter behavior, empty list items exit their list on a second Enter, and ProseMirror spacing selectors target the correct root node.
- **Release documentation.** Added branch-level and line-level implementation comments across the modified workspace, offline-sync, editor, and Vite proxy paths.

### Fixed
- **Deleted workspace session repair.** Local and remote workspace deletions now clear stale active workspace state, refresh cookies/device preferences, and show a recovery notice instead of leaving the app pointed at a tombstoned workspace like nothing happened.
- **Mobile note editing regressions.** Fixed header scroll gesture loss, keyboard flicker during caret placement, and caret visibility near the keyboard for text notes and checklist rows.
- **Dev proxy resilience was weak.** Vite proxy and embedded Yjs websocket handling now better tolerate backend restarts and socket resets without crashing the dev server outright.

## 1.0.70 - 2026-03-09

### Added
- **Rich-text editor foundation for notes and checklist rows.** Added TipTap/Yjs-backed rich-text helpers, shared editor components, and supporting toolbar/viewport preference hooks.
- **Mobile keyboard viewport helpers.** Added dedicated visual viewport hooks, so editors can clamp to the visible viewport and keep floating controls aligned above the software keyboard.
- **Theme-aware app icon assets.** Added `darkicon1.png` and `lighticon1.png` for updated splash/icon usage.

### Changed
- **Text note creation flow.** New text notes now persist both plain text and structured rich-text content, so draft and saved editors stay aligned instead of drifting apart.
- **Checklist editing UX on mobile.** Checklist rows now use richer inline editing, improved drag ghost rendering, faster drop settling, and keyboard-aware bottom chrome behavior.
- **Editor overlay navigation.** Mobile overlay history now guards against repeated back taps, and create/edit overlays are rendered mutually exclusively, so they can't stack on top of each other.
- **Preferences and translations.** Updated preference UI styling/behavior and refreshed localized strings for the new editor capabilities.

### Fixed
- **Note editor render-time update warning.** Opening a text note no longer mutates Yjs content during render, removing the `Cannot update a component (NoteGrid) while rendering a different component (NoteEditor)` warning that was cluttering the console.
- **Mobile drag/close reliability.** Removed passive touch-path focus suppression that caused `preventDefault` warnings, and hardened repeated editor open/close behavior.
- **Keyboard occlusion and scroll stability.** Mobile editors now better cover the keyboard transition area and avoid post-drag scroll-jump regressions.

## 1.0.67 - 2026-03-08

### Added
- **Firefox Android touch-drag polyfill for note cards.** Long-press drag now works on Firefox Android, including a bounded edge-scroll path and protection against pragmatic-drag-and-drop's own broken-drag detection.
- **Expanded sidebar navigation model.** Added nested Reminders, Labels, Sorting, and Collections sections with animated disclosure transitions, desktop collapsed-sidebar auto-expand behavior, and improved mobile drawer interactions.
- **Desktop note-card footer dock.** Note cards now expose an editor-style bottom action dock on desktop hover, with anchored more-menu placement and active-card accent highlighting while the menu is open.

### Changed
- **Mobile sidebar polish.** Removed the collapsed shadow artifact, locked background interaction while the drawer is open, added swipe-to-close, increased item/icon sizing, and refined ordering/spacing.
- **Desktop sidebar readability.** Increased desktop sidebar type and disclosure icon sizing slightly and aligned nested disclosure arrows with the primary sidebar pattern.

### Fixed
- **Workspace logout WS spam.** Clearing the active workspace no longer reconnects the unscoped registry room and spam-retries websocket connections into the void.
- **PWA auth/load startup robustness.** Registry initialization now respects the cached initial workspace ID earlier in boot, reducing reload-time races and splash failures.

## 1.0.66 - 2026-03-08

### Added
- **Device-scoped preferences persistence (Phase 12).** Theme, language, active workspace, and editor/card expansion state now persist via the `user_device_preference` table.
- **Workspace sidebar dropdown list.** The sidebar workspace section expands into a scrollable list (built for many workspaces) with a "Manage workspaces…" entry.
- **Workspace modal active-row emphasis.** Active workspace is pinned to the top, has an accent-highlighted name, and no longer shows an Activate button — it's already active, that button was redundant.
- **Share note action in the more-menu.** Creates a share link (`POST /api/docs/:docId/share`) and uses native share where available, otherwise falls back to clipboard or opening a new tab.

### Changed
- **Sidebar disclosure icon.** Sidebar expand/collapse arrows now use `/public/icons/Arrow.png` with theme-aware coloring.
- **Dev startup resilience on Windows.** `prisma generate` is now best-effort, so DLL locks don't prevent `npm run dev` from starting at all.

## 1.0.65 - 2026-03-08

### Added
- **Desktop more-menu as a real context menu (fine pointers).** Note/editor 3-dot menus now open a compact anchored popover on desktop instead of a full-screen sheet. Mobile/coarse pointers keep the bottom-sheet presentation, which actually makes sense there.
- **Checklist empty-state "Add item."** When all active checklist rows are completed (active list becomes empty), an "Add item" row appears and inserts a new checklist row. Works both when creating a new checklist and editing an existing one.
- **In-app splash overlay + layout animation gating.** After a refresh, the app keeps an overlay up until `NoteGrid` reports its initial data/layout pass is ready, preventing a "paint then immediately animate" flash that looked broken even though it wasn't.
- **Dev boot ordering helper.** Added a small `/healthz` polling helper, so Vite doesn't start proxying before the backend is actually ready to receive anything.

### Changed
- **Notes grid canonical ordering: reading order (row-major).** The Yjs-stored order now represents left-to-right, top-to-bottom reading order. Each device reconstructs its local columns via round-robin dealing, so different column counts still preserve the same visual sequence instead of scrambling it.
- **Drag insertion-point stability.** Column detection uses the raw pointer X (more responsive for cross-column moves) and row detection uses the ghost card edges (matches visible overlap). The post-insertion cooldown was increased to better avoid oscillation during the spring animation.

### Fixed
- **Translation freshness after deploy.** The service worker now bypasses caching for `/locales/` JSON, so updated translations take effect immediately instead of waiting out a stale cache.

## 1.0.64 - 2026-03-06

### Changed
- **Notes grid drag-and-drop: complete rewrite from swap-based to insertion-based.** Cards now slide apart to show where the dragged card will land (via framer-motion `layout` animations) instead of swapping positions on hover, which honestly always looked a little chaotic.
  - Replaced the swap-based drag model with an insertion + placeholder approach: the dragged card's grid slot stays as an invisible placeholder to hold space, while a ghost overlay follows the pointer. Neighboring cards animate into their new positions before the drop.
  - Switched from custom FLIP animation code to framer-motion's `layout` prop and `LayoutGroup` for automatic layout-change animations with real spring physics instead of hand-rolled math.
  - Added `framer-motion` as a dependency.
- **Drag hit detection: nearest-edge vertical detection.** The ghost card's top edge is used when dragging up, and its bottom edge when dragging down, to determine insertion position. Solves the problem where dragging a tall card above a short card used to require moving impossibly far off-screen. A 16px dead zone around each card's midpoint prevents oscillation.
- **Post-insertion cooldown (150ms).** After each insertion-point change, rect recalculation pauses briefly, so framer-motion's spring animation can settle and intermediate `getBoundingClientRect()` values don't cause oscillation.
- **Post-drop column preservation (sticky columns).** After a drop, the column layout is preserved across re-renders instead of being re-packed by height. Only cards causing egregious height imbalance (>2x tallest-to-shortest ratio) get moved — from the bottom of the tallest column to the shortest — rather than reshuffling all columns every time.
- **Cross-device layout sync.** Column slot lengths (the number of cards per column) are now stored in a Yjs `noteLayout` map alongside the flat note order. Other devices reconstruct the same column grouping via slot-based splitting instead of height-based greedy packing, which used to diverge because card heights differ across viewports. The flat order is now column-major, so slot-boundary slicing actually reproduces the original grouping.
- **Scrollbar stability.** Added `scrollbar-gutter: stable` on `<html>` and `overflow-x: clip` on `<html>`/`<body>` to prevent layout shift during drag-induced column repacks.

### Technical Details
- New files: `layout.ts` (column utilities, insertion-point detection), `useNoteGridDragManager.ts` (drag manager hook), `flip.ts` (height measurement), `autoScroll.ts` (legacy, unused).
- Modified: `NoteGrid.tsx` (framer-motion grid, sticky columns, Yjs layout map), `NoteGrid.module.css` (placeholder + ghost styles), `DocumentManager.ts` (`getNoteLayout()` for Yjs layout map), `globals.css` (scrollbar stability).

## 1.0.63 - 2026-03-05

### Fixed
- Mobile editor open-flow hardening: prevented touch/click compatibility event pass-through when opening note editors (especially checklist rows on Android Firefox/Chrome) by combining pointer capture, post-open interaction guards, and early focus suppression during the guard window.
- Mobile landscape behavior: editor media dock interactions now stay locked closed in landscape, and app header morph transitions are disabled while landscape is active.
- Vite dev websocket reliability/noise: development mode now embeds the Yjs websocket handler by default, preventing `/yjs` proxy socket errors such as `ECONNABORTED`/`ECONNREFUSED` spam during iterative dev runs — the kind of noise that trains you to ignore your own terminal.

### Changed
- Editor title styling (all text/checklist editors, mobile + desktop): removed shaded title background and increased title emphasis (larger + bold).
- Editor dock and formatting labels were aligned across locale dictionaries and i18n fallback messages, keeping UI strings consistent in every language/loading branch.
- Added detailed implementation comments across modified code paths to document branch-specific behavior and interaction guards for whoever reads this next.

## 1.0.62 - 2026-03-05

### Fixed
- Checklist outdent/un-indent now animates row movement (FLIP) to avoid the "teleport" feeling when items change indentation.
- Mobile checklist drag reliability: pointer capture keeps the pending drag gesture from being stolen by scroll/overscroll on first interaction.
- Checklist drag ghost now matches multi-line items more precisely by sizing the clone using the measured text element width (prevents re-wrapping).
- Checklist drag ghost styling is opaque with a solid background for clearer visibility while dragging.

### Changed
- Indenting a top-level checklist item that has children now preserves the max-1-level nesting rule by re-parenting its children to the new parent.
- Textarea auto-sizing is re-triggered on window resize, so wrapped checklist rows don't end up with stale heights after a layout change.

## 1.0.4 - 2026-03-01

### Added
- **Move to Trash (soft-delete).** Notes are now soft-deleted via a `trashed`/`trashedAt` flag stored inside the Yjs document metadata. Trashed notes are hidden from the main grid but remain persisted in PostgreSQL until the server-side cleanup process permanently removes them — no more instant, irreversible deletes.
- `setNoteTrashed()` and `readTrashState()` helpers in `noteModel.ts` for toggling and reading trash state inside a Y.Doc.
- `DocumentManager.trashNote()`, `.restoreNote()`, `.isNoteTrashed()`, and `.permanentlyDeleteNote()` public API for trash lifecycle management.
- **Server-side trash cleanup scheduler** (`server/trashCleanup.js`) — periodically scans all persisted Yjs documents, identifies notes where `trashed === true` and `trashedAt` exceeds the user's `deleteAfterDays` retention preference, and permanently deletes them from PostgreSQL, Redis, and the notes registry CRDT.
- **User preferences backend** — new `UserPreference` Prisma model (`prisma/schema.prisma`) and REST API (`server/preferencesRouter.js`):
  - `GET /api/user/preferences` — returns preferences (upserts defaults).
  - `POST /api/user/preferences` — updates `deleteAfterDays` (1–365 range).
- `GET /api/trash` endpoint in `apiRouter.js` — lists all trashed notes with title, type, `trashedAt`, and size, sorted by most recently trashed.
- **Dev guards #6 and #7** (`devGuards.ts`) — warn in development when trashed notes leak into the visible grid, or when `trashed=true` lacks a valid `trashedAt` timestamp. Cheap insurance against a much worse bug later.
- **Cross-tab trash reactivity.** `NoteGrid` now observes each loaded note's `metadata` Y.Map. When a remote tab trashes/restores a note, the metadata observer bumps a `metadataVersion` counter, `visibleIds` recomputes, and the note appears/disappears without a page refresh.
- **Mobile WebSocket resilience:**
  - `visibilitychange` + `focus` event handlers in `DocumentManager` — force-disconnect and reconnect all WebSocket providers when the tab returns to the foreground, recovering from silent connection death on mobile OS background suspension.
  - `online` event handler triggers the same reconnect cycle on network recovery.
  - `resyncInterval: 30_000` enabled on every `WebsocketProvider` — periodically re-sends Yjs Sync Step 1 to catch silently dropped frames on flaky networks.
  - `maxBackoffTime: 5_000` — caps reconnect exponential backoff at 5 seconds instead of letting it creep toward "give up entirely."
- **Server-side WebSocket ping/pong keep-alive** (`server.js`) — pings every client every 30 seconds; terminates connections that fail to respond, cleaning up dead mobile sockets before the 30-second y-websocket idle timeout gets there first.
- `npm test` script using Node.js built-in test runner (`node --test tests/`).
- 14 tests covering trash toggle, offline sync round-trip, CRDT convergence, cleanup expiry identification, preference validation, and metadata schema.

### Changed
- `App.tsx` — delete action now calls `manager.trashNote()` (soft-delete) instead of `manager.deleteNote()` (hard-delete). A much more forgiving default.
- `trashedAt` stored as ISO-8601 string (e.g. `"2026-03-01T16:07:09.460Z"`) instead of epoch-ms number, for human readability and consistent formatting.
- `NoteGrid` drag and cross-tab-cancel logic now operates on `visibleIds` (filtered by trash state) instead of raw `orderedIds`.
- Server boot sequence extended: Step 3 starts the trash cleanup scheduler; graceful shutdown stops it before flushing persistence.

## 1.0.6 - 2026-03-01

### Changed — Phase 10: Production Persistence Layer

- **Prisma model rename**: `YjsDocument` → `Document` (table: `document`). All server code (`YjsPersistenceAdapter`, `apiRouter`, `trashCleanup`) updated to use the `prisma.document` accessor and simplified `{ docId }` where clauses.
- **`stateVector` now required** (`Bytes`, was `Bytes?`). Every persisted document stores both the full state and its state vector for efficient delta sync on client reconnect.
- **`docId` globally unique** (`@unique`, was compound `@@unique([workspaceId, docId])`). Simplifies lookups — a single `docId` maps to exactly one persisted document. Workspace index (`@@index([workspaceId])`) retained for scoped queries.
- **Formal migration system**: initial migration created (`20260301234035_phase10_init`). Existing databases managed by `prisma db push` get baselined automatically.
  - Production (`NODE_ENV=production`): `prisma migrate deploy` on boot.
  - Development: `prisma db push` on boot (unchanged).
- **New npm scripts**: `db:migrate:deploy`, `db:migrate:status` for production migration workflows.
- **Dockerfile**: runtime comment updated to document auto-migration on boot.
- **docker-compose.yml**: comment updated (Phase 8 → generic).
- **README.md**: added comprehensive setup docs — Docker Compose quick start (managed Postgres), Unraid/external database setup, local development workflow, and database migration commands/workflow.
- **server.js**: header comments updated to Phase 10.
- **dbInit.js**: dual-mode schema sync — automatically selects `prisma migrate deploy` (production) or `prisma db push` (development) based on `NODE_ENV`.

### Migration Notes
- **Existing databases**: if your database was created with `prisma db push` (pre-1.0.6), the old `yjs_document` table needs renaming to `document` before running the new migration. Easiest path: drop and recreate the database (no data loss for Yjs docs — they're ephemeral and resync from connected clients anyway). Or, if you'd rather not:
  ```sql
  ALTER TABLE yjs_document RENAME TO document;
  ```
  Then baseline: `npx prisma migrate resolve --applied 20260301234035_phase10_init`

## 1.0.5 - 2026-03-01

### Changed
- Note cards now use fixed max heights by pointer type (desktop vs coarse/mobile); the max-height slider UI was removed.
- Note card previews no longer clamp text or truncate checklist previews.
- Note cards no longer show internal scrollbars when content exceeds max height; content clips instead.
- Checklist note cards keep the completed-items toggle visible by pinning it as a footer section, even when the checklist body is clipped.
- Editors moved to a fixed-header + scrollable-body layout, so mobile can scroll checklist items while keeping title/actions visible; text editor content now stretches to the bottom of the screen.

### Fixed
- Desktop checklist drag ghost sizing/visuals: width measurement is captured pre-drag, and the ghost shadow stays dark across themes.
- Mobile checklist reordering now handles extreme variable-height items by using 50% crossover semantics against neighbour midpoints (instead of closest-center), with hysteresis to prevent direction-flip jitter.

## 1.0.3 - 2026-03-01

### Added
- **Automatic database provisioning** — the server now creates the PostgreSQL database on first boot if it doesn't exist (connects to the `postgres` admin DB, runs `CREATE DATABASE`). No manual `createdb` or pgAdmin step required.
- **Automatic schema sync on startup** — `prisma db push --skip-generate` runs on every boot to apply new tables/columns without data loss. Destructive changes get rejected and flagged for manual resolution instead of silently nuking a column.
- New `server/dbInit.js` module (database existence check + schema sync) and `server/dbInitCli.js` standalone CLI entry point.
- `npm run db:init` script for manual database provisioning.
- `npm run dev` now auto-provisions the database before starting Vite.
- **Configurable timezone (`PGTIMEZONE`)** — IANA timezone name (e.g. `America/Regina`) read from `.env`. PostgreSQL session timezone is set on boot; all REST API timestamps (Prisma `timestamptz` fields and Yjs epoch-ms metadata) are formatted in the configured timezone. Internal storage stays UTC, as it should.
- New `server/timezone.js` utility module using `Intl.DateTimeFormat` for zero-dependency timezone-aware ISO-8601 formatting.
- `GET /api/timezone` endpoint returns the configured timezone and current server time in both UTC and local tz.
- All REST API responses (`/api/workspace`, `/api/docs`, `/api/docs/:docId`) now include a `timezone` field and format timestamps through the timezone formatter.
- `pg` (node-postgres) added as a production dependency for admin-level DB creation (Prisma can't run `CREATE DATABASE` itself).

### Changed
- Server boot sequence restructured into an async `boot()` function that runs database provisioning → timezone SET → workspace init → listen, guaranteeing the backend is fully ready before it accepts a single request.
- `Dockerfile` CMD simplified to `node server.js` — the server now handles all migration/provisioning internally.
- `docker-compose.yml` updated with `PGTIMEZONE` env var documentation.

### Fixed
- **"Loading…" stuck on remote note creation** — the NoteGrid doc-loading effect used a `cancelled` flag in its cleanup that raced with rapid Yjs observer re-fires. When the effect re-ran before the async doc load resolved, the cancelled closure discarded the result, and `pendingDocLoadsRef` blocked retries — a note that would just sit there loading forever. Removed the `cancelled` flag; dedup is now handled solely by `pendingDocLoadsRef` and the idempotent `setDocsById` functional updater.

## 1.0.2 - 2026-02-28

### Added
- Per-note pending sync status in the connection snapshot model (`pendingSyncNoteIds`), so the UI can render sync state at the card level instead of one blunt global icon.
- New connection status hook (`src/core/useConnectionStatus.ts`) using `useSyncExternalStore` for stable subscription semantics.
- Docker/compose deployment artifacts for simplified self-hosted setup:
  - `Dockerfile`
  - `.dockerignore`
  - `docker-compose.yml`
  - `DEPLOYMENT.md`

### Changed
- Connection indicator UX now shows only connection state globally (green/yellow/red), while pending sync is displayed per note card.
- Note cards now support a local pending-sync badge that appears only for notes edited while offline.
- Touch drag interaction in the note grid was reworked for mobile reliability:
  - Long-press touch activation for drag start.
  - Scroll-vs-drag intent arbitration, so vertical page scroll wins when detected before drag activation.
  - Browser-level touch/pointer suppression only during active touch drag, to prevent simultaneous native scroll + drag fighting each other.
  - Reorder gating and FLIP stabilization around pickup to reduce mobile "bobbing" and startup jitter.

### Fixed
- False pending-sync state after refresh/startup, by filtering non-user/internal registry writes out of pending-sync tracking.
- React production runtime instability (`useSyncExternalStore` snapshot identity), by emitting stable snapshots and change-only notifications.
- Connection-state misclassification, by distinguishing actual browser offline state from a mid-reconnect state.
- Mobile drag jitter and mixed drag/scroll race conditions observed on Android browsers.
- Server/runtime configuration clarity:
  - `YPERSISTENCE` normalization and empty-value handling.
  - Startup logging improvements for `HOST`/`APP_URL`/Yjs websocket URL reporting.

## 1.0.0 - 2026-02-27

### Added
- Offline-first note storage using Yjs + IndexedDB persistence (`y-indexeddb`).
- Real-time collaborative sync wiring with Yjs WebSocket providers (`y-websocket`).
- Registry-based note list and note order CRDT structures for stable list/order handling.
- Drag-and-drop note grid with swap-based ordering semantics and drag overlay support.
- Text and checklist note support backed by CRDT bindings for live updates.
- Service-worker/dev cache handling improvements for reliable local testing.

### Changed
- Refactored the UI into component-scoped modules (`NoteGrid`, `NoteCard`, `Editors`) with CSS modules.
- Moved styling to structured style layers (`variables.css`, `globals.css`, `layout.css`).
- Standardized note open/create/edit/delete flows around `DocumentManager` APIs.
- Improved drag behavior across columns and same-column moves with FLIP-based motion updates.

### Fixed
- Import/type squiggles from module resolution and CSS module typing gaps.
- Empty-body note open/delete flow, so untitled/blank notes can still be selected and removed instead of getting stuck.
- Multiple stale/duplicate file conflicts from legacy root-level component files.
- Offline/online sync edge cases, by ensuring provider/doc lifecycle cleanup and consistent room wiring.

## 1.0.1 - 2026-02-27

### Added
- Detailed inline maintenance comments across core app, grid, card, editor, and CRDT files.
- Explicit in-code guidance for where to adjust card width and responsive mobile/desktop behavior.
- Startup reflow-animation suppression comments and drag overlay sizing documentation.

### Changed
- Note grid responsive behavior refined for stability:
  - Desktop card width stays fixed while column count responds to available space.
  - Mobile portrait enforces 2 columns.
  - Mobile card width is computed from stable device short-side values and reused in portrait and landscape.
- Drag overlay width behavior stabilized on mobile to avoid ghost width jumps.
- Initial refresh behavior no longer animates cards back into place during hydration.

### Fixed
- Same-column drag swap visual artifacts from conflicting transform ownership.
- Resize and orientation edge cases causing inconsistent card widths on mobile.
- Mobile landscape scroll jitter that caused subtle card-width changes.

