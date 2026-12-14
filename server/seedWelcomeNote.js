'use strict';

/**
 * Seeds a formatted "Freeman Notes — Feature Guide" rich-text note into a
 * newly-created workspace. Called from authRouter.js after registration so
 * every new user sees it immediately on first login.
 *
 * The note is a type='text' note whose content lives in the 'contentRich'
 * Y.XmlFragment (same key as TEXT_NOTE_RICH_FIELD in richText.ts), built
 * using the same y-prosemirror XML schema that TipTap writes at runtime.
 *
 * Locale support: pass the user's selected locale so the note is seeded in
 * their language. Supported: 'en' (default), 'es'.
 */

const Y = require('yjs');
const { randomUUID } = require('crypto');

/* ── Yjs XML builder helpers ─────────────────────────────────────────────── */

/** Plain text node */
function t(content) {
	const node = new Y.XmlText();
	node.insert(0, content);
	return node;
}

/** Bold text node */
function b(content) {
	const node = new Y.XmlText();
	node.insert(0, content, { bold: true });
	return node;
}

/** Link text node — href is a URL or a #hash fragment */
function lnk(text, href) {
	const node = new Y.XmlText();
	node.insert(0, text, { link: { href, target: null, rel: null, class: null } });
	return node;
}

/** Mirrors slugifyHeadingText() in richText.ts */
function slugify(text) {
	return text.toLowerCase().replace(/\s+/g, '-').replace(/[^\w-]/g, '');
}

/** <paragraph> with inline children (Y.XmlText or arrays of them) */
function para(...children) {
	const el = new Y.XmlElement('paragraph');
	const flat = children.flat();
	if (flat.length) el.insert(0, flat);
	return el;
}

/** <heading level="3"> with plain text */
function h3(text) {
	const el = new Y.XmlElement('heading');
	el.setAttribute('level', '3');
	el.insert(0, [t(text)]);
	return el;
}

/**
 * <heading level="2"> marked collapsible. The collapseId is a stable UUID
 * written into Yjs attributes so TipTap's CollapsibleHeading extension can
 * track collapsed/expanded state per device.
 */
function h2Collapsible(text) {
	const el = new Y.XmlElement('heading');
	el.setAttribute('level', '2');
	el.setAttribute('collapsible', 'true');
	el.setAttribute('collapseId', randomUUID());
	el.insert(0, [t(text)]);
	return el;
}

/** <horizontalRule> */
function hr() {
	return new Y.XmlElement('horizontalRule');
}

/**
 * <listItem> wrapping a single <paragraph>.
 * children: string | Y.XmlText | Y.XmlText[]
 */
function li(children) {
	const p = new Y.XmlElement('paragraph');
	const kids = typeof children === 'string'
		? [t(children)]
		: Array.isArray(children) ? children.flat() : [children];
	if (kids.length) p.insert(0, kids);
	const item = new Y.XmlElement('listItem');
	item.insert(0, [p]);
	return item;
}

/**
 * <bulletList> where each argument is a string, Y.XmlText, or array of
 * Y.XmlText nodes (for mixed bold/plain/link content).
 */
function ul(...items) {
	const list = new Y.XmlElement('bulletList');
	const listItems = items.map(item => li(item));
	if (listItems.length) list.insert(0, listItems);
	return list;
}

/* ── Feature guide content (English) ────────────────────────────────────── */

function buildWelcomeContentEn(fragment) {
	const EN_SECTIONS = [
		'🗂️ Workspaces',
		'📁 Collections & Labels',
		'📝 Note Types',
		'📄 Documents & PDF Markup',
		'📖 Rich Text Features',
		'📌 Collapsible Headings',
		'💬 @Mentions & Inbox',
		'🤝 Sharing & Collaboration',
		'🔄 Changes From Other People',
		'🫧 Bubble View',
		'⏰ Reminders',
		'🎨 Customization',
		'⚡ Offline First',
		'📱 Mobile FAB',
	];

	const nodes = [
		para(t('What\'s in this note:')),
		ul(...EN_SECTIONS.map(s => lnk(s, `#${slugify(s)}`))),
		hr(),

		h2Collapsible('🗂️ Workspaces'),
		para(t('Separate notebooks for separate contexts, so work doesn\'t bleed into home projects and hobby stuff stays out of personal notes. Create as many as you need — Work, Home, Side Projects, whatever makes sense for how you actually split your life up. You can switch between them from the sidebar, and each device remembers whichever one you had open last.')),
		hr(),

		h2Collapsible('📁 Collections & Labels'),
		para(t('Collections are basically folders inside a workspace. Labels are more like tags and they work across collections instead of being locked to one. Assign a collection to a note to keep it organized, or slap a few labels on it and use the filter sidebar to combine them however you want.')),
		hr(),

		h2Collapsible('📝 Note Types'),
		h3('Text Notes'),
		para(t('These are full rich text: headings, bullet lists, tables, code blocks, links, highlights, images, all of it. Type ## heading and it converts as you go, Markdown-style. Pasting is automatic — drop in a whole Markdown document and it parses, or paste from Word, Google Docs or LibreOffice and the formatting comes across properly, lists and all. Copying out is automatic too: there are no buttons to press, because every copy puts both versions on the clipboard at once. Paste into Word or an email and you get formatting; paste into a code editor, a chat box or anywhere plain and you get Markdown. If you want the Markdown version inside an app that would normally take the formatting, paste with Ctrl+Shift+V (Cmd+Shift+V on a Mac) — that\'s your own app\'s "paste without formatting", and it works here like it does everywhere else.')),

		h3('Checklists'),
		para(t('Running lists with a couple of features I actually use every day. Tap '), b('+1'), t(' on any item and it turns into a counter. Hit '), b('+'), t(' or '), b('−'), t(' to adjust it, tap the checkbox again to turn it back into a normal item. There\'s also auto-scroll (not just here — text notes have it too), which scrolls you to the bottom of the note when you open it. Handy for logs or anything you\'re treating like a running journal. Toggle it with the '), b('≡↓'), t(' button in the toolbar.')),
		para(t('Can\'t check something off yet on a long list? Swipe an item right to send it to the bottom, out of your way — swipe left to bring it back to the top. On desktop, hover a row for the same two arrows instead.')),

		h3('✏️ Drawing Notes'),
		para(t('Open a drawing and you\'re drawing: a white page with the pen already out. Pen, highlighter, eraser, lines, arrows, boxes, circles and text, with undo and redo always in reach. Add pages and bookmark the spots you come back to. It\'s the same engine as PDF markup, so the tools work the same way. Collaborators\' strokes show up as they finish them, and a drawing exports as a PDF.')),
		hr(),

		h2Collapsible('📄 Documents & PDF Markup'),
		para(t('Attach PDFs, Word, Excel and PowerPoint files to any note from the '), b('Documents'), t(' tab in the media sheet, or '), b('Add Document'), t(' in the 3-dot menu. Every document gets saved on each of your devices, so it still opens with no signal, which is exactly when you need the drawings on a job site. If your phone is short on space, Preferences → Storage can keep only the ones you open, or clear them.')),

		h3('The PDF Viewer'),
		para(t('Pinch to zoom, double-tap to zoom in, and use the page panel to jump around a 200-page set without losing your mind. There\'s search inside the PDF (Ctrl+F on desktop), it remembers where you left off, and on desktop you can grab the page and drag it around. Office files open as PDFs when the server has the optional document converter set up; otherwise they open as plain text.')),

		h3('Markup'),
		para(t('Tap '), b('Markup'), t(' in the viewer and draw right on the page: pen, highlighter, eraser, lines, arrows, boxes, circles, text, revision clouds, callouts that point at things, move markers (from here to there), and stamps: RFI with your own number, Approved, Revise & Resubmit and friends. The Select tool moves and resizes anything you\'ve drawn. Callouts and stamps are signed with your name and the date. Every colour row ends in a custom slot, for when only bright yellow will do. I built it for blueprints and electrical plans, but it works on any PDF.')),

		h3('Layers'),
		para(t('Put each system on its own layer (Power, Lighting, Data, Fire Alarm), or add a whole trade\'s set of layers in one go. Each layer has its own colour, and you can hide, fade or solo layers to look at one system at a time. The layers are shared with everyone on the document; what you hide and fade is just yours. Lost track of which layer something is on? '), b('Ctrl+click'), t(' it (Cmd+click on a Mac) and you\'re on its layer.')),

		h3('Measuring'),
		para(t('Give each sheet its scale (pick a standard one like 1/4" = 1\'-0" or 1:100, or calibrate by drawing over a dimension you know), then measure lengths, runs and areas right on the plan in feet and inches or metric. Zoom in as far as you need to line the ends up exactly.')),

		h3('Symbols, boxes & strut'),
		para(t('The symbol library has electrical, plumbing, HVAC, IT, fire and general symbols. The one you\'ve picked rides under the mouse until you click it down; tap '), b('Space'), t(' to turn it 90° first (phones get a Turn button). Junction boxes from 4x4 up to 16x16 go down at their real size on a scaled sheet, and strut is dragged out to length, with the length of every run in the markup list.')),

		h3('Overlays, blank pages & graph paper'),
		para(t('Lay another sheet of the same PDF over the one you\'re on, like tracing paper: the mechanical plan over the electrical, tinted so you can tell them apart. Line it up by tapping two matching points on each, then nudge it the rest of the way. Need room to sketch? Add a blank page or quarter-inch graph paper anywhere in the set.')),

		h3('Counting circuits'),
		para(t('Working an electrical plan? The '), b('Count circuits'), t(' tool (in the Measure group) saves you reading tags off the sheet. Drag a box over a room and it lists every circuit label inside it, PP-101:2 and friends, sorted and counted, and outlines each one so you can see it didn\'t miss any. It also groups the circuits that can share a neutral: three to a neutral on a three-phase panel, two on single phase. Tap any circuit that needs its own. Pick your phase colours (Canada, USA 120/208 V or 277/480 V, IEC), hit Copy, and paste into a text or callout: the circuit numbers stay colour-coded. It reads the PDF\'s own text, so it works on drawings exported with real text.')),

		h3('Comments & sharing'),
		para(t('Drop numbered comment pins and reply to them, and the Comments list shows every open question on a set without scrolling through it. Markup syncs live between collaborators and devices, and anything you mark up with no signal merges in when you reconnect. When you\'re done, download or share the PDF with the markup drawn in.')),

		h3('Keyboard shortcuts (desktop)'),
		ul(
			[b('Tools: '), t('V Select · P Pen · H Highlighter · E Eraser · L Line · A Arrow · R Rectangle · O Ellipse · C Cloud · T Text · K Callout · N Comment · M Move marker · S Stamp · Y Symbol · D Length · W Path · Q Area · U Count circuits')],
			[b('Ctrl+Z'), t(' undo, '), b('Ctrl+Y'), t(' or '), b('Ctrl+Shift+Z'), t(' redo')],
			[b('Ctrl+A, Ctrl+C, Ctrl+X, Ctrl+V'), t(': select all, copy, cut and paste markup, with the Select tool')],
			[b('Delete'), t(' removes what\'s selected; the '), b('arrow keys'), t(' nudge it, with '), b('Shift'), t(' for ten times the step')],
			[b('Space'), t(': hold and drag to pan the page, or tap it to turn the symbol you\'re placing')],
			[b('Shift'), t(' while drawing a line snaps its angle')],
			[b('Ctrl+click'), t(' any markup to switch to its layer')],
			[b('Ctrl+F'), t(' searches the PDF, '), b('F3'), t(' jumps to the next match')],
			[b('Esc'), t(' backs out of whatever you\'re in the middle of')],
			t('On a Mac, use Cmd wherever it says Ctrl.'),
		),

		h3('Coming before beta'),
		ul(
			'Versions: upload a new revision and the old one keeps its markup',
		),
		hr(),

		h2Collapsible('📖 Rich Text Features'),
		h3('Heading Anchors'),
		para(t('Click the link icon in the toolbar and scroll down. Every heading in the note shows up as a jump target. Genuinely useful once a note gets long and you want section navigation instead of scrolling forever.')),

		h3('URL Previews'),
		para(t('There\'s a separate button for this in the toolbar — it looks like an image frame with a chain link (🖼️🔗). It\'s not the same as just pasting a URL. It actually pulls the page title, description, and a thumbnail and renders the whole thing as a card inline in the note. I mostly use it for bookmarks and reference material I want to actually see again later, not just click through to.')),
		hr(),

		h2Collapsible('📌 Collapsible Headings'),
		para(t('Click the lambda next to a heading and everything underneath it folds away. An H2 will collapse all the H3s, H4s, and H5s beneath it, right up until the next H2. An H1 folds the whole section. This is per-device too, so folding something on your laptop doesn\'t change what your collaborators see on theirs.')),
		para(t('(Yes, this heading folds. Try the lambda icon.)')),
		hr(),

		h2Collapsible('💬 @Mentions & Inbox'),
		h3('@Mentions'),
		para(t('Type @ anywhere in a text note or checklist to mention someone. They\'ll get a notification in their inbox with a direct link straight to the note, and clicking it drops them right at the mention, which pulses briefly so it\'s not easy to miss. You can even mention yourself to self-assign something, and it shows up in your inbox as "you assigned yourself a task," which is a little funny but works. If you mention someone who doesn\'t have access yet, they get invited automatically.')),

		h3('Inbox'),
		para(t('The inbox lives behind the icon in the sidebar and doubles as your activity feed: mentions from other people, tasks you\'ve been handed in checklists, that sort of thing. Swipe a card either direction to archive it.')),
		hr(),

		h2Collapsible('🤝 Sharing & Collaboration'),
		para(t('Any note can be shared with either View or Edit permissions, and editing is real-time across however many devices are in the note at once. Shared notes can be placed in your personal workspace, a "Shared with me" section, or organized into separate folders within it.')),
		hr(),

		h2Collapsible('🔄 Changes From Other People'),
		para(t('This is the thing that bugged me most about every other notes app. You are reading your grid, somebody else edits a note, and everything jumps. A note gets added and the whole page shoves down. One gets deleted and the gap snaps shut. Somebody adds two lines and the card grows while your eyes are on it. You lose your place every single time.')),
		para(t('So changes other people make are held rather than applied under you. A small chip appears next to the workspace name with a count on it — tap it for the breakdown and an Apply changes button. The grid rearranges when you say so, not while you are mid-sentence.')),
		para(t('Notes that were edited rather than added or removed stay completely live and correct, because the new content is already there and there is nothing to withhold. Those cards get a shaded gradient and a chip or two showing who changed it and how long ago. Open the note and the chip clears itself — you have seen it.')),
		para(t('Your own work is never held back. Anything you create, edit or delete on the device in front of you lands instantly, because being asked to approve your own typing would be ridiculous.')),
		hr(),

		h2Collapsible('🫧 Bubble View'),
		para(t('This one\'s a bit different. Instead of a list, your notes float around as bubbles sized by how recent and active they are. The ones you\'re actually using drift toward the top. There\'s a zoom slider if you want more or less detail at a glance, and tapping a bubble opens the note like normal.')),
		hr(),

		h2Collapsible('⏰ Reminders'),
		para(t('Set one from the 3-dot menu on any note. Notifications go out to whichever devices you\'ve turned them on for.')),
		hr(),

		h2Collapsible('🎨 Customization'),
		para(t('Preferences → Appearance has a decent theme library, including a Half-Life set if that\'s your thing (it is mine). Beyond themes, you can set note colors and banners from the 3-dot menu, scale card text and editor text separately, change the toolbar size and tweak card height and click behavior — all under Appearance.')),
		hr(),

		h2Collapsible('⚡ Offline First'),
		para(t('Notes load right from your device, so there\'s no network dependency to actually open and read your stuff. Everything syncs back up once you\'re online again. I tested this on a 10-hour flight and it held up the whole way, no weirdness on reconnect.')),
		hr(),

		h2Collapsible('📱 Mobile FAB'),
		para(t('The floating + button in the bottom-right can be long-pressed and dragged anywhere on screen. Wherever you drop it is saved per device, so it stays put.')),
		hr(),

		para([b('Workspaces'), t(' = top-level contexts · '), b('Collections'), t(' = folders · '), b('Labels'), t(' = tags · '), b('Inbox'), t(' = @mentions and tasks')]),
	];

	fragment.insert(0, nodes);
}

/* ── Feature guide content (Spanish) ────────────────────────────────────── */

function buildWelcomeContentEs(fragment) {
	const ES_SECTIONS = [
		'🗂️ Espacios de trabajo',
		'📁 Colecciones y etiquetas',
		'📝 Tipos de notas',
		'📄 Documentos y marcado de PDF',
		'📖 Funciones de texto enriquecido',
		'📌 Encabezados contraíbles',
		'💬 @Menciones e Inbox',
		'🤝 Compartir y colaborar',
		'🔄 Cambios de otras personas',
		'🫧 Vista de burbujas',
		'⏰ Recordatorios',
		'🎨 Personalización',
		'⚡ Sin conexión primero',
		'📱 FAB móvil',
	];

	const nodes = [
		para(t('Contenido de esta nota:')),
		ul(...ES_SECTIONS.map(s => lnk(s, `#${slugify(s)}`))),
		hr(),

		h2Collapsible('🗂️ Espacios de trabajo'),
		para(t('Cuadernos separados para contextos distintos, para que el trabajo no se mezcle con proyectos personales y las cosas de hobby no aparezcan en notas de clientes. Crea todos los que necesites — Trabajo, Casa, Proyectos personales, lo que tenga sentido según cómo organizas tu vida. Puedes cambiar entre ellos desde la barra lateral, y cada dispositivo recuerda el que tenías abierto la última vez.')),
		hr(),

		h2Collapsible('📁 Colecciones y etiquetas'),
		para(t('Las colecciones son básicamente carpetas dentro de un espacio de trabajo. Las etiquetas son más como tags y funcionan entre colecciones en vez de estar atadas a una sola. Asigna una colección a una nota para mantenerla ordenada, o ponle unas etiquetas y usa el panel de filtros para combinarlas como quieras.')),
		hr(),

		h2Collapsible('📝 Tipos de notas'),
		h3('Notas de texto'),
		para(t('Texto enriquecido completo: encabezados, listas, tablas, bloques de código, enlaces, resaltados, imágenes, todo. Escribe ## encabezado y se convierte al momento, estilo Markdown. Pegar es automático: suelta un documento Markdown entero y se parsea, o pega desde Word, Google Docs o LibreOffice y el formato llega bien, listas incluidas. Copiar también es automático: no hay botones que pulsar, porque cada copia pone las dos versiones en el portapapeles a la vez. Pega en Word o en un correo y obtienes formato; pega en un editor de código, un chat o cualquier sitio de texto plano y obtienes Markdown. Si quieres la versión Markdown en una app que normalmente tomaría el formato, pega con Ctrl+Shift+V (Cmd+Shift+V en Mac): es el “pegar sin formato” de tu propia app, y aquí funciona igual que en todas partes.')),

		h3('Listas de verificación'),
		para(t('Listas con un par de funciones que uso todos los días. Toca '), b('+1'), t(' en cualquier elemento y se convierte en un contador. Usa '), b('+'), t(' o '), b('−'), t(' para ajustarlo, toca el checkbox de nuevo para volver a un elemento normal. También hay desplazamiento automático (no solo aquí — las notas de texto también lo tienen), que te lleva al final de la nota cuando la abres. Útil para registros o cualquier cosa que uses como diario. Actívalo con el botón '), b('≡↓'), t(' en la barra de herramientas.')),
		para(t('¿No puedes marcar algo todavía en una lista larga? Desliza un elemento hacia la derecha para mandarlo al final, fuera del camino — deslízalo hacia la izquierda para devolverlo arriba. En escritorio, pasa el cursor sobre la fila para ver las mismas dos flechas.')),

		h3('✏️ Notas de dibujo'),
		para(t('Abre un dibujo y ya estás dibujando: una página en blanco con el lápiz listo. Lápiz, resaltador, borrador, líneas, flechas, rectángulos, círculos y texto, con deshacer y rehacer siempre a mano. Añade páginas y guarda marcadores de los lugares a los que vuelves. Es el mismo motor que el marcado de PDF, así que las herramientas funcionan igual. Los trazos de tus colaboradores aparecen al terminarlos, y un dibujo se exporta como PDF.')),
		hr(),

		h2Collapsible('📄 Documentos y marcado de PDF'),
		para(t('Adjunta PDF, Word, Excel y PowerPoint a cualquier nota desde la pestaña '), b('Documentos'), t(' de la hoja de medios, o con '), b('Añadir documento'), t(' en el menú de tres puntos. Cada documento se guarda en todos tus dispositivos, así que se abre aunque no haya señal, que es justo cuando necesitas los planos en obra. Si tu teléfono va corto de espacio, Preferencias → Almacenamiento puede guardar solo los que abras, o borrarlos.')),

		h3('El visor de PDF'),
		para(t('Pellizca para hacer zoom, toca dos veces para acercar y usa el panel de páginas para moverte por un juego de 200 páginas sin volverte loco. Tiene búsqueda dentro del PDF (Ctrl+F en escritorio), recuerda dónde te quedaste y en escritorio puedes agarrar la página y arrastrarla. Los archivos de Office se abren como PDF si el servidor tiene configurado el conversor de documentos opcional; si no, se abren como texto.')),

		h3('Marcado'),
		para(t('Toca '), b('Marcado'), t(' en el visor y dibuja directamente sobre la página: bolígrafo, resaltador, borrador, líneas, flechas, rectángulos, elipses, texto, nubes de revisión, llamadas que señalan cosas, marcadores de traslado (de aquí a allá) y sellos: RFI con tu propio número, Aprobado, Corregir y reenviar y compañía. La herramienta Seleccionar mueve y redimensiona todo lo que hayas dibujado. Las llamadas y los sellos llevan tu nombre y la fecha. Cada fila de colores termina en un color personalizado, para cuando solo sirve el amarillo chillón. Lo hice pensando en planos y esquemas eléctricos, pero funciona con cualquier PDF.')),

		h3('Capas'),
		para(t('Pon cada sistema en su propia capa (Fuerza, Alumbrado, Datos, Alarma de incendios), o añade de una vez todas las capas de un oficio. Cada capa tiene su color, y puedes ocultarlas, atenuarlas o ver solo una para mirar un sistema a la vez. Las capas se comparten con todos en el documento; lo que ocultas y atenúas es solo tuyo. ¿No sabes en qué capa está algo? '), b('Ctrl+clic'), t(' sobre ello (Cmd+clic en Mac) y pasas a su capa.')),

		h3('Medición'),
		para(t('Dale a cada plano su escala (elige una estándar como 1/4" = 1\'-0" o 1:100, o calíbrala dibujando sobre una medida conocida) y mide longitudes, recorridos y áreas directamente sobre el plano, en pies y pulgadas o en sistema métrico. Acerca todo lo que haga falta para ajustar los extremos con precisión.')),

		h3('Símbolos, cajas y perfil'),
		para(t('La biblioteca de símbolos tiene electricidad, fontanería, climatización, redes, incendios y generales. El que elijas va bajo el ratón hasta que haces clic; toca '), b('Espacio'), t(' para girarlo 90° antes (en el teléfono hay un botón Girar). Las cajas de registro, de 4x4 a 16x16, se colocan a su tamaño real en un plano con escala, y el perfil se arrastra a su longitud, con la longitud de cada tramo en la lista de marcado.')),

		h3('Superposiciones, páginas en blanco y papel cuadriculado'),
		para(t('Pon otra hoja del mismo PDF encima de la que estás viendo, como papel de calco: el plano mecánico sobre el eléctrico, teñido para distinguirlos. Alinéala tocando dos puntos que coincidan en cada una y ajústala a mano el resto. ¿Necesitas espacio para bocetar? Añade una página en blanco o papel cuadriculado de un cuarto de pulgada en cualquier punto del juego.')),

		h3('Contar circuitos'),
		para(t('¿Trabajas con un plano eléctrico? La herramienta '), b('Contar circuitos'), t(' (en el grupo Medir) te ahorra leer etiquetas una a una. Arrastra un recuadro sobre una sala y lista todas las etiquetas de circuito que hay dentro, como PP-101:2, ordenadas y contadas, y marca cada una para que veas que no se dejó ninguna. También agrupa los circuitos que pueden compartir neutro: tres por neutro en un tablero trifásico, dos en monofásico. Toca el circuito que necesite su propio neutro. Elige tus colores de fase (Canadá, EE. UU. 120/208 V o 277/480 V, IEC), pulsa Copiar y pega en un texto o una llamada: los números de circuito conservan sus colores. Lee el texto propio del PDF, así que funciona con planos exportados con texto real.')),

		h3('Comentarios y compartir'),
		para(t('Coloca chinchetas de comentarios numeradas y respóndelas, y la lista de Comentarios muestra todas las dudas abiertas de un juego de planos sin tener que recorrerlo. El marcado se sincroniza en tiempo real entre colaboradores y dispositivos, y lo que marques sin señal se fusiona al reconectar. Cuando termines, descarga o comparte el PDF con el marcado incluido.')),

		h3('Atajos de teclado (escritorio)'),
		ul(
			[b('Herramientas: '), t('V Seleccionar · P Bolígrafo · H Resaltador · E Borrador · L Línea · A Flecha · R Rectángulo · O Elipse · C Nube · T Texto · K Llamada · N Comentario · M Traslado · S Sello · Y Símbolo · D Longitud · W Recorrido · Q Área · U Contar circuitos')],
			[b('Ctrl+Z'), t(' deshace, '), b('Ctrl+Y'), t(' o '), b('Ctrl+Mayús+Z'), t(' rehace')],
			[b('Ctrl+A, Ctrl+C, Ctrl+X, Ctrl+V'), t(': seleccionar todo, copiar, cortar y pegar marcado, con la herramienta Seleccionar')],
			[b('Supr'), t(' borra lo seleccionado; las '), b('flechas'), t(' lo desplazan, con '), b('Mayús'), t(' diez veces más')],
			[b('Espacio'), t(': mantén y arrastra para mover la página, o tócalo para girar el símbolo que vas a colocar')],
			[b('Mayús'), t(' mientras dibujas una línea ajusta su ángulo')],
			[b('Ctrl+clic'), t(' sobre cualquier marcado para pasar a su capa')],
			[b('Ctrl+F'), t(' busca en el PDF, '), b('F3'), t(' salta a la siguiente coincidencia')],
			[b('Esc'), t(' te saca de lo que estés haciendo')],
			t('En Mac, usa Cmd donde dice Ctrl.'),
		),

		h3('Llega antes de la beta'),
		ul(
			'Versiones: sube una nueva revisión y la anterior conserva su marcado',
		),
		hr(),

		h2Collapsible('📖 Funciones de texto enriquecido'),
		h3('Anclas de encabezado'),
		para(t('Haz clic en el ícono de enlace en la barra de herramientas y desplázate hacia abajo. Todos los encabezados de la nota aparecen como destinos de salto. Muy útil cuando una nota se alarga y quieres navegación por secciones en vez de hacer scroll para siempre.')),

		h3('Vistas previas de URL'),
		para(t('Hay un botón separado para esto en la barra de herramientas — parece un marco de imagen con un ícono de cadena (🖼️🔗). No es lo mismo que pegar una URL normal. Obtiene el título de la página, la descripción y una miniatura, y renderiza todo como una tarjeta en línea dentro de la nota. Yo lo uso principalmente para marcadores y material de referencia que quiero volver a ver, no solo tener el enlace.')),
		hr(),

		h2Collapsible('📌 Encabezados contraíbles'),
		para(t('Haz clic en el ícono lambda junto a un encabezado y todo lo que hay debajo se pliega. Un H2 colapsa todos los H3, H4 y H5 que tiene debajo, hasta el siguiente H2. Un H1 pliega toda la sección. Esto es por dispositivo, así que plegar algo en tu laptop no cambia lo que ven tus colaboradores en los suyos.')),
		para(t('(Sí, este encabezado se pliega. Prueba el ícono lambda.)')),
		hr(),

		h2Collapsible('💬 @Menciones e Inbox'),
		h3('@Menciones'),
		para(t('Escribe @ en cualquier lugar de una nota de texto o lista para mencionar a alguien. Recibirán una notificación en su inbox con un enlace directo a la nota, y al hacer clic los lleva justo a la mención, que parpadea brevemente para que no pase desapercibida. Puedes incluso mencionarte a ti mismo para auto-asignarte algo, y aparece en tu inbox como "te asignaste una tarea," lo cual es un poco gracioso pero funciona. Si mencionas a alguien que no tiene acceso todavía, recibe una invitación automáticamente.')),

		h3('Inbox'),
		para(t('El inbox vive detrás del ícono en la barra lateral y funciona como tu feed de actividad: menciones de otras personas, tareas que te han asignado en listas de verificación, ese tipo de cosas. Desliza una tarjeta en cualquier dirección para archivarla.')),
		hr(),

		h2Collapsible('🤝 Compartir y colaborar'),
		para(t('Cualquier nota se puede compartir con permisos de Vista o Edición, y la edición es en tiempo real en cuantos dispositivos haya en la nota a la vez. Las notas compartidas se pueden poner en tu espacio de trabajo personal, en una sección "Compartido conmigo", o organizarlas en carpetas separadas dentro de esa sección.')),
		hr(),

		h2Collapsible('🔄 Cambios de otras personas'),
		para(t('Esto es lo que más me molestaba de cualquier otra app de notas. Estás leyendo tu cuadrícula, otra persona edita una nota, y todo salta. Se añade una nota y la página entera se empuja hacia abajo. Se borra una y el hueco se cierra de golpe. Alguien añade dos líneas y la tarjeta crece mientras la estás mirando. Pierdes tu sitio cada vez.')),
		para(t('Así que los cambios de otras personas se retienen en lugar de aplicarse por debajo de ti. Aparece un pequeño chip junto al nombre del espacio de trabajo con un contador — tócalo para ver el desglose y un botón de Aplicar cambios. La cuadrícula se reorganiza cuando tú lo dices, no mientras estás a medio escribir.')),
		para(t('Las notas que fueron editadas, en lugar de añadidas o eliminadas, siguen completamente vivas y correctas, porque el contenido nuevo ya está ahí y no hay nada que retener. Esas tarjetas reciben un degradado sombreado y uno o dos chips que muestran quién la cambió y hace cuánto. Abre la nota y el chip se borra solo.')),
		para(t('Tu propio trabajo nunca se retiene. Todo lo que crees, edites o elimines en el dispositivo que tienes delante aparece al instante, porque pedirte que apruebes tu propia escritura sería absurdo.')),
		hr(),

		h2Collapsible('🫧 Vista de burbujas'),
		para(t('Esta es un poco diferente. En vez de una lista, tus notas flotan como burbujas cuyo tamaño depende de qué tan recientes y activas son. Las que realmente estás usando suben hacia arriba. Hay un deslizador de zoom si quieres ver más o menos detalle de un vistazo, y tocar una burbuja abre la nota como normal.')),
		hr(),

		h2Collapsible('⏰ Recordatorios'),
		para(t('Configura uno desde el menú de tres puntos en cualquier nota. Las notificaciones van a los dispositivos donde las hayas activado.')),
		hr(),

		h2Collapsible('🎨 Personalización'),
		para(t('Preferencias → Apariencia tiene una buena biblioteca de temas, incluido un set de Half-Life si eso es lo tuyo (lo es para mí). Más allá de los temas, puedes poner colores y banners en las notas desde el menú de tres puntos, escalar el texto de las tarjetas y del editor por separado, cambiar el tamaño de la barra de herramientas y ajustar la altura de las tarjetas y el comportamiento al hacer clic, todo en Apariencia.')),
		hr(),

		h2Collapsible('⚡ Sin conexión primero'),
		para(t('Las notas se cargan directamente desde tu dispositivo, así que no hay dependencia de red para abrirlas y leerlas. Todo se sincroniza de vuelta cuando vuelves a estar en línea. Lo probé en un vuelo de 10 horas y funcionó todo el tiempo, sin rarezas al reconectar.')),
		hr(),

		h2Collapsible('📱 FAB móvil'),
		para(t('El botón flotante + en la esquina inferior derecha se puede mantener presionado y arrastrar a cualquier parte de la pantalla. Donde lo sueltes se guarda por dispositivo, así que se queda donde lo pusiste.')),
		hr(),

		para([b('Espacios de trabajo'), t(' = contextos principales · '), b('Colecciones'), t(' = carpetas · '), b('Etiquetas'), t(' = tags · '), b('Inbox'), t(' = @menciones y tareas')]),
	];

	fragment.insert(0, nodes);
}

/* ── Public API ──────────────────────────────────────────────────────────── */

/**
 * Creates and persists the welcome feature-guide note for a newly registered
 * workspace. Non-fatal: errors are logged but do not throw.
 *
 * @param {import('@prisma/client').PrismaClient} prisma
 * @param {string} workspaceId
 * @param {string} [locale='en'] - BCP-47 locale code selected during registration
 */
async function seedWelcomeNote(prisma, workspaceId, locale) {
	const lang = String(locale || 'en').split('-')[0].toLowerCase();

	const noteId        = randomUUID();
	const now           = Date.now();
	const nowIso        = new Date(now).toISOString();
	const noteTitle     = lang === 'es'
		? '🧠 Freeman Notes — cómo funciona esto'
		: '🧠 Freeman Notes — how stuff works';
	const noteDocId     = `${workspaceId}:${noteId}`;
	const registryDocId = `${workspaceId}:__notes_registry__`;

	// ── 1. Build note Y.Doc ─────────────────────────────────────────────────
	const noteYDoc = new Y.Doc();
	noteYDoc.transact(() => {
		noteYDoc.getText('title').insert(0, noteTitle);

		const meta = noteYDoc.getMap('metadata');
		meta.set('type',           'text');
		meta.set('createdAt',      now);
		meta.set('updatedAt',      now);
		meta.set('trashed',        false);
		meta.set('trashedAt',      null);
		meta.set('archived',       false);
		meta.set('archivedAt',     null);
		meta.set('colorToken',     null);
		meta.set('collectionId',   null);
		meta.set('labelIds',       []);
		meta.set('reminderAt',     null);
		meta.set('isPinned',       false);
		meta.set('lastAccessedAt', nowIso);

		const buildFn = lang === 'es' ? buildWelcomeContentEs : buildWelcomeContentEn;
		buildFn(noteYDoc.getXmlFragment('contentRich'));
	});

	await prisma.document.upsert({
		where:  { docId: noteDocId },
		create: { workspaceId, docId: noteDocId, state: Buffer.from(Y.encodeStateAsUpdate(noteYDoc)), stateVector: Buffer.from(Y.encodeStateVector(noteYDoc)) },
		update: { state: Buffer.from(Y.encodeStateAsUpdate(noteYDoc)), stateVector: Buffer.from(Y.encodeStateVector(noteYDoc)) },
	});

	// ── 2. Add to workspace notes registry ──────────────────────────────────
	const registryYDoc = new Y.Doc();

	const existingReg = await prisma.document.findUnique({
		where:  { docId: registryDocId },
		select: { state: true },
	}).catch(() => null);

	if (existingReg?.state) {
		Y.applyUpdate(registryYDoc, new Uint8Array(existingReg.state));
	}

	registryYDoc.transact(() => {
		const notesList = registryYDoc.getArray('notesList');
		const noteOrder = registryYDoc.getArray('noteOrder');

		const alreadyListed = notesList.toArray().some(
			(m) => m instanceof Y.Map && m.get('id') === noteId,
		);
		if (!alreadyListed) {
			const entry = new Y.Map();
			entry.set('id',    noteId);
			entry.set('title', noteTitle);
			notesList.push([entry]);
		}
		if (!noteOrder.toArray().includes(noteId)) {
			noteOrder.insert(0, [noteId]); // newest-first
		}
	});

	await prisma.document.upsert({
		where:  { docId: registryDocId },
		create: { workspaceId, docId: registryDocId, state: Buffer.from(Y.encodeStateAsUpdate(registryYDoc)), stateVector: Buffer.from(Y.encodeStateVector(registryYDoc)) },
		update: { state: Buffer.from(Y.encodeStateAsUpdate(registryYDoc)), stateVector: Buffer.from(Y.encodeStateVector(registryYDoc)) },
	});
}

module.exports = { seedWelcomeNote };
