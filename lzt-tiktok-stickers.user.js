// ==UserScript==
// @name         Lolzteam TikTok Stickers
// @namespace    https://lolz.team/
// @version      1.0.2
// @description  TikTok sticker suggestions while typing in the TipTap editor (including /chatbox/)
// @homepageURL  https://github.com/zelenkalgbt/lzt-tiktok-stickers
// @updateURL    https://raw.githubusercontent.com/zelenkalgbt/lzt-tiktok-stickers/main/lzt-tiktok-stickers.user.js
// @downloadURL  https://raw.githubusercontent.com/zelenkalgbt/lzt-tiktok-stickers/main/lzt-tiktok-stickers.user.js
// @match        https://lolz.team/*
// @match        https://zelenka.guru/*
// @match        https://lolz.live/*
// @match        https://lolz.guru/*
// @match        https://lzt.market/*
// @match        https://lolz.market/*
// @match        https://zelenka.market/*
// @grant        GM_xmlhttpRequest
// @grant        GM_addStyle
// @grant        unsafeWindow
// @sandbox      raw
// @connect      api16-normal-ycru.tiktokv.com
// @run-at       document-idle
// ==/UserScript==

(function () {
	'use strict';

	const GLOBAL_GUARD = '__lztTikTokStickersLoaded';
	if (typeof window !== 'undefined') {
		if (window[GLOBAL_GUARD]) return;
		window[GLOBAL_GUARD] = true;
	}

	const CLIENT_VERSION = '2024600010';
	const CONFIG = Object.freeze({
		API_URL: 'https://api16-normal-ycru.tiktokv.com/tiktok/v2/im/typing_recommendation',
		USER_AGENT: `Dalvik/2.1.0 (Linux; U; Android 13; en_US; Pixel 7 Build/TQ2A.230505.002) com.zhiliaoapp.musically/${CLIENT_VERSION}`,
		IMAGE_HOST_SUFFIXES: Object.freeze(['.ibyteimg.com', '.tiktokcdn.com']),
		API_PARAMS: Object.freeze({
			is_search: 'true',
			count: '30',
			chat_type: 'private',
			input_language: 'ru',
			region: 'ru',
			network_type: 'wifi',
			client_version: CLIENT_VERSION,
			in_house_tenor: 'true',
			scene: 'chat',
			sa_sticker_ab_version: '0',
			device_type: 'Google Pixel 7',
			device_platform: 'Android 13',
			os_language: 'ru',
			os_type: 'Android',
			sticker_ab_json: '{}',
			effect_ab_json: '{}',
			ab_field_overrides: '{}',
		}),
		STICKER_HEIGHT: 128,
		MIN_COLON_QUERY_LENGTH: 2,
		MAX_QUERY_LENGTH: 40,
		MAX_STICKERS: 4,
		REQUEST_DELAY_MS: 300,
		REQUEST_TIMEOUT_MS: 3000,
		SAFETY_TIMEOUT_MARGIN_MS: 100,
		CACHE_TTL_MS: 21600 * 1000,
		FAILURE_TTL_MS: 60 * 1000,
		MAX_CACHED_QUERIES: 200,
		POPUP_OFFSET_PX: 5,
		VIEWPORT_PADDING_PX: 5,
		SUBMIT_FALLBACK_DELAY_MS: 120,
		AUTO_SUBMIT: true,
	});

	const WORD_QUERY_REGEX = /^[a-zа-яё]{3,}$/;
	const WORD_TRIGGER_REGEX = /(^|\s)([a-zA-Zа-яА-ЯёЁ]{2,})$/;
	const COLON_TRIGGER_REGEX = /(^|\s)(:[^:@\ufffc\r\n]{2,}:?)$/;
	const BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
	const EDITOR_SELECTOR = '.ProseMirror[contenteditable="true"], .fr-element[contenteditable="true"]';
	const STYLE_ID = 'lzt-tt-stickers-style';

	const STYLES = `
		.lzt-tt-sticker-popup {
			position: fixed;
			top: 0;
			left: 0;
			z-index: 10000;
			display: flex;
			align-items: center;
			gap: 6px;
			padding: 6px;
			max-width: min(calc(100vw - 10px), 720px);
			overflow-x: auto;
			scrollbar-width: none;
			background: var(--primaryDarker, #222);
			border: 1px solid #363636;
			box-shadow:
				0 3px 5px -1px rgba(0, 0, 0, 0.2),
				0 6px 10px 0 rgba(0, 0, 0, 0.14),
				0 1px 18px 0 rgba(0, 0, 0, 0.12);
			border-radius: 6px;
			box-sizing: border-box;
		}
		.lzt-tt-sticker-popup::-webkit-scrollbar {
			display: none;
		}
		.lzt-tt-sticker-popup[hidden] {
			display: none !important;
		}
		.lzt-tt-sticker-item {
			display: flex;
			align-items: center;
			justify-content: center;
			flex-shrink: 0;
			padding: 2px;
			border-radius: 6px;
			cursor: pointer;
			user-select: none;
		}
		.lzt-tt-sticker-item.active {
			background: var(--primaryDark, #2f2f2f);
		}
		.lzt-tt-sticker-img {
			display: block;
			height: 76px;
			width: auto;
			max-width: 148px;
			object-fit: contain;
			border-radius: 4px;
			pointer-events: none;
		}
	`;

	function injectStyles() {
		if (document.getElementById(STYLE_ID)) return;
		if (typeof GM_addStyle === 'function') {
			const styleEl = GM_addStyle(STYLES);
			styleEl?.setAttribute?.('id', STYLE_ID);
			return;
		}
		const style = document.createElement('style');
		style.id = STYLE_ID;
		style.textContent = STYLES;
		(document.head || document.documentElement)?.appendChild(style);
	}

	function stripZeroWidth(str) {
		return String(str || '').replaceAll('\u200B', '');
	}

	function escapeHtmlAttr(str) {
		return String(str)
			.replaceAll('&', '&amp;')
			.replaceAll('"', '&quot;')
			.replaceAll("'", '&#39;')
			.replaceAll('<', '&lt;')
			.replaceAll('>', '&gt;');
	}

	function getStickerQuery(text) {
		const cleaned = stripZeroWidth(text).trim().toLowerCase();
		if (!cleaned) return '';

		if (!cleaned.startsWith(':')) {
			return WORD_QUERY_REGEX.test(cleaned) ? cleaned.slice(0, CONFIG.MAX_QUERY_LENGTH) : '';
		}

		const inner = cleaned.length >= 2 && cleaned.endsWith(':') ? cleaned.slice(1, -1) : cleaned.slice(1);
		const query = inner.trim().replace(/\s+/g, ' ').slice(0, CONFIG.MAX_QUERY_LENGTH);
		return query.length >= CONFIG.MIN_COLON_QUERY_LENGTH ? query : '';
	}

	function matchTriggerToken(textBefore) {
		if (!textBefore) return null;

		const colonMatch = textBefore.match(COLON_TRIGGER_REGEX);
		const match = colonMatch || textBefore.match(WORD_TRIGGER_REGEX);
		if (!match) return null;

		const rawToken = match[2];
		const query = getStickerQuery(rawToken);
		return query ? { rawToken, isColon: Boolean(colonMatch), query } : null;
	}

	function getImageUrl(image) {
		const url = Array.isArray(image?.url_list) ? image.url_list[0] : null;
		if (typeof url !== 'string' || !url) return null;

		let parsed;
		try {
			parsed = new URL(url);
		} catch {
			return null;
		}
		if (parsed.protocol !== 'https:') return null;

		const host = `.${parsed.hostname.toLowerCase()}`;
		return CONFIG.IMAGE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix)) ? url : null;
	}

	function toNonNegativeInt(value) {
		const n = Number(value);
		return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
	}

	function parseTikTokResponse(rawText) {
		if (typeof rawText !== 'string' || !rawText) return null;

		let json;
		try {
			json = JSON.parse(rawText);
		} catch {
			return null;
		}
		if (!json || typeof json !== 'object' || json.status_code !== 0) return null;

		const items = Array.isArray(json.stickers) ? json.stickers : Array.isArray(json.data) ? json.data : [];
		const seen = new Set();
		const stickers = [];

		for (const item of items) {
			const isObj = item && typeof item === 'object';
			const base = isObj && item.base && typeof item.base === 'object' ? item.base : {};
			const image = base.image ?? (isObj ? item.image : null);
			const src = getImageUrl(image);
			if (!src || seen.has(src)) continue;

			seen.add(src);
			stickers.push({
				id: String(base.id ?? ''),
				src,
				thumbnail: getImageUrl(base.thumbnail ?? null) ?? src,
				width: toNonNegativeInt(image?.width),
				height: toNonNegativeInt(image?.height),
			});

			if (stickers.length >= CONFIG.MAX_STICKERS) break;
		}

		return stickers;
	}

	function buildRequestUrl(keyword) {
		const url = new URL(CONFIG.API_URL);
		url.searchParams.set('raw_keyword', keyword);
		for (const [key, value] of Object.entries(CONFIG.API_PARAMS)) {
			url.searchParams.set(key, value);
		}
		return url.toString();
	}

	function safeAbort(req) {
		if (typeof req?.abort !== 'function') return;
		try {
			req.abort();
		} catch {
		}
	}

	function computePopupCoords(anchorRect, popupRect, vw, vh, preferredLeft) {
		const offset = CONFIG.POPUP_OFFSET_PX;
		const pad = CONFIG.VIEWPORT_PADDING_PX;

		let top = anchorRect.bottom + offset;
		if (top + popupRect.height > vh - pad && anchorRect.top - popupRect.height - offset >= pad) {
			top = anchorRect.top - popupRect.height - offset;
		}

		return {
			left: Math.round(Math.max(pad, Math.min(preferredLeft, vw - popupRect.width - pad))),
			top: Math.round(Math.max(pad, Math.min(top, vh - popupRect.height - pad))),
		};
	}

	function createStickerClient() {
		const cache = new Map();
		let failureUntil = 0;
		let debounceTimer = null;
		let safetyTimer = null;
		let activeRequest = null;
		let requestSeq = 0;

		function clearSafetyTimer() {
			if (safetyTimer === null) return;
			clearTimeout(safetyTimer);
			safetyTimer = null;
		}

		function clearDebounceTimer() {
			if (debounceTimer === null) return;
			clearTimeout(debounceTimer);
			debounceTimer = null;
		}

		function cancel() {
			requestSeq += 1;
			clearDebounceTimer();
			clearSafetyTimer();
			const req = activeRequest;
			activeRequest = null;
			safeAbort(req);
		}

		function markFailure() {
			failureUntil = Date.now() + CONFIG.FAILURE_TTL_MS;
		}

		function setCache(query, stickers) {
			if (!cache.has(query) && cache.size >= CONFIG.MAX_CACHED_QUERIES) cache.clear();
			cache.set(query, { stickers, expiresAt: Date.now() + CONFIG.CACHE_TTL_MS });
		}

		function sendRequest(query, seq, onLoad) {
			if (typeof GM_xmlhttpRequest !== 'function') {
				markFailure();
				return;
			}

			let settled = false;
			const finishFailure = () => {
				if (settled) return;
				settled = true;
				clearSafetyTimer();
				if (seq === requestSeq) {
					activeRequest = null;
					markFailure();
				}
			};
			const onErrorOrTimeout = () => {
				if (seq !== requestSeq) {
					clearSafetyTimer();
					return;
				}
				finishFailure();
			};

			let req;
			try {
				req = GM_xmlhttpRequest({
					method: 'GET',
					url: buildRequestUrl(query),
					headers: {
						'User-Agent': CONFIG.USER_AGENT,
						Accept: 'application/json',
						'x-use-ppe': '1',
					},
					timeout: CONFIG.REQUEST_TIMEOUT_MS,
					onload(response) {
						if (settled) return;
						settled = true;
						clearSafetyTimer();
						if (seq === requestSeq) activeRequest = null;

						if (!response || response.status !== 200) {
							markFailure();
							return;
						}
						const stickers = parseTikTokResponse(response.responseText);
						if (stickers === null) {
							markFailure();
							return;
						}
						setCache(query, stickers);
						if (seq === requestSeq) onLoad(stickers.slice());
					},
					onerror: onErrorOrTimeout,
					ontimeout: onErrorOrTimeout,
					onabort() {
						settled = true;
						clearSafetyTimer();
					},
				});
			} catch {
				finishFailure();
				return;
			}

			if (settled) return;
			activeRequest = req || null;
			safetyTimer = setTimeout(() => {
				if (settled) return;
				finishFailure();
				safeAbort(req);
			}, CONFIG.REQUEST_TIMEOUT_MS + CONFIG.SAFETY_TIMEOUT_MARGIN_MS);
		}

		function request(query, onLoad) {
			cancel();
			if (!query) return;

			const cached = cache.get(query);
			if (cached) {
				if (Date.now() < cached.expiresAt) {
					onLoad(cached.stickers.slice());
					return;
				}
				cache.delete(query);
			}

			if (Date.now() < failureUntil) return;

			const seq = requestSeq;
			debounceTimer = setTimeout(() => {
				debounceTimer = null;
				if (seq !== requestSeq || Date.now() < failureUntil) return;
				sendRequest(query, seq, onLoad);
			}, CONFIG.REQUEST_DELAY_MS);
		}

		return { request, cancel };
	}

	function getPageWindow() {
		return typeof unsafeWindow !== 'undefined' && unsafeWindow ? unsafeWindow : window;
	}

	function unwrapPageNode(node) {
		return node ? node.wrappedJSObject || node : null;
	}

	function toPageValue(value) {
		if (typeof cloneInto === 'function' && typeof unsafeWindow !== 'undefined' && unsafeWindow) {
			return cloneInto(value, unsafeWindow);
		}
		return value;
	}

	function getRawTipTap(editorEl) {
		const tiptap = unwrapPageNode(editorEl)?.editor;
		return typeof tiptap?.chain === 'function' && tiptap.state?.selection ? tiptap : null;
	}

	function getTipTapEditor(editorEl) {
		const tiptap = getRawTipTap(editorEl);
		if (!tiptap || tiptap.isDestroyed) return null;
		if (typeof tiptap.isEditable === 'boolean' && !tiptap.isEditable) return null;
		return tiptap;
	}

	function isMatchingFroala(inst, rawEl) {
		if (!inst || typeof inst.html?.insert !== 'function') return false;
		if (inst.el || inst.$el?.[0]) return inst.el === rawEl || inst.$el?.[0] === rawEl;
		return true;
	}

	function getFroalaEditor(editorEl) {
		if (!editorEl?.classList?.contains('fr-element')) return null;

		const rawEl = unwrapPageNode(editorEl);
		const box = editorEl.closest?.('.fr-box');
		const rawBox = unwrapPageNode(box);
		const pageWin = getPageWindow();
		const $ = pageWin?.jQuery || pageWin?.$;

		const candidates = [rawEl, rawBox, rawBox?.previousElementSibling];
		const textareas = box?.parentElement?.querySelectorAll?.('textarea');
		if (textareas) {
			for (let i = 0; i < textareas.length; i += 1) {
				candidates.push(unwrapPageNode(textareas[i]));
			}
		}

		for (const candidate of candidates) {
			if (!candidate) continue;
			const direct = candidate['data-froala.editor'];
			if (isMatchingFroala(direct, rawEl)) return direct;
			if (typeof $ === 'function') {
				try {
					const fromJq = $(candidate).data?.('froala.editor');
					if (isMatchingFroala(fromJq, rawEl)) return fromJq;
				} catch {
				}
			}
		}

		const instances = pageWin?.FroalaEditor?.INSTANCES;
		if (Array.isArray(instances)) {
			const found = instances.find((inst) => isMatchingFroala(inst, rawEl));
			if (found) return found;
		}

		return null;
	}

	function dispatchPageEvent(target, type) {
		const rawTarget = unwrapPageNode(target);
		if (typeof rawTarget?.dispatchEvent !== 'function') return;

		const pageWin = getPageWindow();
		const EventCtor = typeof pageWin?.Event === 'function' ? pageWin.Event : Event;
		let ev;
		try {
			ev = new EventCtor(type);
		} catch {
			ev = new Event(type);
		}
		rawTarget.dispatchEvent(ev);
	}

	function isTipTapImageAllowed(tiptap) {
		return Boolean(tiptap?.state?.schema?.nodes?.image);
	}

	function isTipTapInCode(selection) {
		const $from = selection?.$from;
		if (!$from) return false;
		if ($from.parent?.type?.name === 'codeBlock') return true;
		const marks = typeof $from.marks === 'function' ? $from.marks() : null;
		return Boolean(marks?.some?.((m) => m?.type?.name === 'code'));
	}

	function findEditorFromNode(node) {
		if (!node) return null;
		const el = node.nodeType === 1 ? node : node.parentElement;
		return el?.closest?.(EDITOR_SELECTOR) ?? null;
	}

	function isInsideCodeBlock(node, editor) {
		let cur = node?.nodeType === 1 ? node : node?.parentElement;
		while (cur && cur !== editor) {
			if (cur.tagName === 'PRE' || cur.tagName === 'CODE') return true;
			cur = cur.parentElement;
		}
		return false;
	}

	function findBlockContainer(node, editor) {
		let cur = node?.nodeType === 1 ? node : node?.parentElement;
		while (cur && cur !== editor) {
			if (BLOCK_TAGS.has(cur.tagName)) return cur;
			cur = cur.parentElement;
		}
		return editor;
	}

	function collectTextNodes(root, out = []) {
		if (root.nodeType === 3) {
			out.push(root);
			return out;
		}
		const children = root.childNodes;
		if (!children) return out;
		for (let i = 0; i < children.length; i += 1) {
			collectTextNodes(children[i], out);
		}
		return out;
	}

	function resolveTextEnd(textNodes, endNode, endOffset) {
		const directIndex = textNodes.indexOf(endNode);
		if (directIndex !== -1) return { index: directIndex, offset: endOffset };
		if (!endNode || endNode.nodeType !== 1) return null;

		const targetChild = endOffset > 0 ? endNode.childNodes?.[endOffset - 1] : null;
		if (!targetChild) return null;

		let lastBefore = -1;
		for (let i = 0; i < textNodes.length; i += 1) {
			if (targetChild === textNodes[i] || targetChild.contains?.(textNodes[i])) {
				lastBefore = i;
			}
		}
		return lastBefore === -1 ? null : { index: lastBefore, offset: textNodes[lastBefore].data.length };
	}

	function createRangeForTokenEnd(block, endNode, endOffset, token) {
		if (
			endNode?.nodeType === 3 &&
			endOffset >= token.length &&
			endOffset <= endNode.data.length &&
			endNode.data.slice(endOffset - token.length, endOffset) === token
		) {
			const range = document.createRange();
			range.setStart(endNode, endOffset - token.length);
			range.setEnd(endNode, endOffset);
			return range;
		}

		const textNodes = collectTextNodes(block);
		const end = resolveTextEnd(textNodes, endNode, endOffset);
		if (!end) return null;

		const resolvedEndNode = textNodes[end.index];
		const clampedEndOffset = Math.min(Math.max(0, end.offset), resolvedEndNode.data.length);

		let needed = token.length;
		for (let i = end.index; i >= 0 && needed > 0; i -= 1) {
			const node = textNodes[i];
			const data = node.data;
			const from = i === end.index ? clampedEndOffset - 1 : data.length - 1;
			for (let pos = from; pos >= 0; pos -= 1) {
				const ch = data[pos];
				if (ch === '\u200B') continue;
				if (ch !== token[needed - 1]) return null;
				needed -= 1;
				if (needed === 0) {
					const range = document.createRange();
					range.setStart(node, pos);
					range.setEnd(resolvedEndNode, clampedEndOffset);
					return range;
				}
			}
		}
		return null;
	}

	function getDomTokenRange(editor, rawToken) {
		const sel = document.getSelection();
		if (!sel || sel.rangeCount === 0 || !sel.isCollapsed || !sel.anchorNode || !editor.contains(sel.anchorNode)) {
			return null;
		}
		try {
			return createRangeForTokenEnd(findBlockContainer(sel.anchorNode, editor), sel.anchorNode, sel.anchorOffset, rawToken);
		} catch {
			return null;
		}
	}

	function extractQueryFromTipTap(editor, tiptap) {
		if (!isTipTapImageAllowed(tiptap)) return null;
		const selection = tiptap.state.selection;
		if (!selection?.empty || !selection.$from || isTipTapInCode(selection)) return null;

		const $from = selection.$from;
		if (typeof $from.parent?.textBetween !== 'function') return null;

		const matched = matchTriggerToken($from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc'));
		if (!matched) return null;

		return {
			...matched,
			pmRange: { from: $from.pos - matched.rawToken.length, to: $from.pos },
			range: getDomTokenRange(editor, matched.rawToken),
		};
	}

	function extractQueryFromDom(editor) {
		const sel = document.getSelection();
		if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return null;

		const { anchorNode, anchorOffset } = sel;
		if (!anchorNode || !editor.contains(anchorNode) || isInsideCodeBlock(anchorNode, editor)) return null;

		const block = findBlockContainer(anchorNode, editor);
		let textBefore;
		try {
			const beforeRange = document.createRange();
			beforeRange.selectNodeContents(block);
			beforeRange.setEnd(anchorNode, anchorOffset);
			textBefore = stripZeroWidth(beforeRange.toString());
		} catch {
			return null;
		}

		const matched = matchTriggerToken(textBefore);
		if (!matched) return null;

		const range = createRangeForTokenEnd(block, anchorNode, anchorOffset, matched.rawToken);
		return range ? { ...matched, range, pmRange: null } : null;
	}

	function extractQueryFromEditor(editor) {
		if (!editor?.isConnected) return null;
		if (getRawTipTap(editor)) {
			const tiptap = getTipTapEditor(editor);
			return tiptap ? extractQueryFromTipTap(editor, tiptap) : null;
		}
		const froala = getFroalaEditor(editor);
		if (froala && !froala.image) return null;
		return extractQueryFromDom(editor);
	}

	function isElementVisible(el) {
		if (typeof el?.getBoundingClientRect !== 'function') return false;
		const rect = el.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return false;

		if (typeof getComputedStyle === 'function') {
			const cs = getComputedStyle(el);
			if (cs.display === 'none' || cs.visibility === 'hidden' || (cs.opacity !== '' && Number(cs.opacity) === 0)) {
				return false;
			}
		}
		return true;
	}

	function getVisibleSmiliePopup() {
		const nodes = document.querySelectorAll('.smilieAc, .fe-ac-smilie');
		for (let i = 0; i < nodes.length; i += 1) {
			if (isElementVisible(nodes[i])) return nodes[i];
		}
		return null;
	}

	function findFallbackSubmitButton(editor) {
		const form = editor.closest('form');
		if (form) {
			const btn = form.querySelector(
				'.lzt-fe-se-sendMessageButton, button.primary[type="submit"], input.primary[type="submit"], button[type="submit"], input[type="submit"]',
			);
			if (btn && !btn.disabled) return btn;
		}
		const wrapper = editor.closest('.editor-box-wrapper, .fr-box, .chatbox-form, .chat-input');
		const btn = wrapper?.parentElement?.querySelector('.lzt-fe-se-sendMessageButton');
		return btn && !btn.disabled ? btn : null;
	}

	function editorContainsSticker(editor, src) {
		if (!editor?.isConnected) return false;
		const imgs = editor.querySelectorAll('img');
		for (let i = 0; i < imgs.length; i += 1) {
			if (imgs[i].getAttribute('src') === src) return true;
		}
		return typeof editor.textContent === 'string' && editor.textContent.includes(src);
	}

	function createStickerPopup({ onSelect }) {
		let popupEl = null;
		let stickers = [];
		let selectedIndex = -1;
		let currentEditor = null;
		let currentRange = null;
		let rafId = null;

		function cancelRaf() {
			if (rafId === null) return;
			if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
			rafId = null;
		}

		function ensureElement() {
			if (popupEl?.isConnected) return popupEl;
			popupEl = document.createElement('div');
			popupEl.className = 'lzt-tt-sticker-popup';
			popupEl.hidden = true;
			popupEl.setAttribute('role', 'listbox');
			popupEl.setAttribute('aria-label', 'Стикеры TikTok');
			(document.body || document.documentElement)?.appendChild(popupEl);
			return popupEl;
		}

		function isVisible() {
			return Boolean(popupEl && !popupEl.hidden && stickers.length > 0);
		}

		function contains(node) {
			return Boolean(popupEl && node && popupEl.contains(node));
		}

		function hide() {
			cancelRaf();
			stickers = [];
			selectedIndex = -1;
			currentEditor = null;
			currentRange = null;
			if (popupEl) {
				popupEl.hidden = true;
				popupEl.textContent = '';
			}
		}

		function updateActive() {
			if (!popupEl) return;
			const children = popupEl.children;
			for (let i = 0; i < children.length; i += 1) {
				children[i].classList.toggle('active', i === selectedIndex);
			}
		}

		function position(editor, range) {
			currentEditor = editor || currentEditor;
			if (range !== undefined) currentRange = range;
			if (!isVisible() || !currentEditor?.isConnected) return;

			const popup = ensureElement();
			const vw = document.documentElement.clientWidth || window.innerWidth || 1024;
			const vh = document.documentElement.clientHeight || window.innerHeight || 768;
			popup.style.left = '0px';
			popup.style.top = '0px';
			const popupRect = popup.getBoundingClientRect();
			const smiliePopup = getVisibleSmiliePopup();

			const wrapper = currentEditor.closest('.editor-box-wrapper, .fr-box') || currentEditor;
			const wrapperRect = wrapper.getBoundingClientRect();
			let anchorRect = wrapperRect;
			let preferredLeft;
			if (smiliePopup) {
				const smilieRect = smiliePopup.getBoundingClientRect();
				anchorRect = {
					top: Math.min(wrapperRect.top, smilieRect.top),
					bottom: Math.max(wrapperRect.bottom, smilieRect.bottom),
					left: smilieRect.left,
					right: smilieRect.right,
				};
				preferredLeft = smilieRect.left;
			} else {
				const rangeConnected =
					currentRange &&
					currentEditor.contains(currentRange.startContainer) &&
					currentEditor.contains(currentRange.endContainer);
				const rangeRect = rangeConnected ? currentRange.getBoundingClientRect?.() : null;
				preferredLeft = rangeRect && (rangeRect.width > 0 || rangeRect.height > 0) ? rangeRect.left : wrapperRect.left;
			}

			const coords = computePopupCoords(anchorRect, popupRect, vw, vh, preferredLeft);
			popup.style.left = `${coords.left}px`;
			popup.style.top = `${coords.top}px`;
		}

		function render(items, editor, range) {
			if (!items.length || !editor?.isConnected) {
				hide();
				return;
			}

			cancelRaf();
			const popup = ensureElement();
			popup.textContent = '';
			stickers = items.slice();
			selectedIndex = -1;
			currentEditor = editor;
			currentRange = range || null;

			for (const sticker of stickers) {
				const item = document.createElement('div');
				item.className = 'lzt-tt-sticker-item';
				item.setAttribute('role', 'option');
				item.setAttribute('tabindex', '-1');

				const img = document.createElement('img');
				img.className = 'lzt-tt-sticker-img';
				img.alt = '';
				img.referrerPolicy = 'no-referrer';
				img.loading = 'eager';
				if (sticker.width > 0 && sticker.height > 0) {
					img.style.aspectRatio = `auto ${sticker.width} / ${sticker.height}`;
				}
				img.addEventListener('load', () => {
					if (stickers.indexOf(sticker) !== -1) position();
				});
				img.addEventListener('error', () => {
					const idx = stickers.indexOf(sticker);
					if (idx === -1) return;
					stickers.splice(idx, 1);
					item.remove();
					if (!stickers.length) {
						hide();
						return;
					}
					if (idx < selectedIndex) selectedIndex -= 1;
					else if (idx === selectedIndex) selectedIndex = -1;
					updateActive();
					position();
				});
				img.src = sticker.thumbnail;

				item.addEventListener('mouseenter', () => {
					const idx = stickers.indexOf(sticker);
					if (idx === -1) return;
					selectedIndex = idx;
					updateActive();
				});
				item.addEventListener('mouseleave', () => {
					selectedIndex = -1;
					updateActive();
				});
				item.addEventListener('mousedown', (event) => {
					event.preventDefault();
					event.stopPropagation();
					const idx = stickers.indexOf(sticker);
					if (idx === -1) return;
					selectedIndex = idx;
					onSelect(sticker);
				});

				item.appendChild(img);
				popup.appendChild(item);
			}

			popup.hidden = false;
			position();
			if (typeof requestAnimationFrame === 'function') {
				rafId = requestAnimationFrame(() => {
					rafId = null;
					position();
				});
			}
		}

		return {
			isVisible,
			contains,
			hide,
			render,
			position,
		};
	}

	function init() {
		injectStyles();

		const client = createStickerClient();
		let focusoutTimer = null;
		const state = {
			editor: null,
			range: null,
			pmRange: null,
			rawToken: '',
			query: '',
			isColon: false,
			dismissedToken: null,
			isInserting: false,
			isComposing: false,
		};

		const popup = createStickerPopup({
			onSelect: (sticker) => insertSticker(sticker),
		});

		function clearSelectionState() {
			state.range = null;
			state.pmRange = null;
			state.rawToken = '';
			state.query = '';
		}

		function resetAll() {
			client.cancel();
			state.editor = null;
			state.isColon = false;
			clearSelectionState();
			popup.hide();
		}

		function beginInsert() {
			state.isInserting = true;
			client.cancel();
			state.dismissedToken = null;
			popup.hide();
		}

		function endInsert() {
			state.isInserting = false;
			clearSelectionState();
		}

		function clearFocusoutTimer() {
			if (focusoutTimer === null) return;
			clearTimeout(focusoutTimer);
			focusoutTimer = null;
		}

		function resolveValidPmRange(tiptap, fresh, savedRange, savedToken) {
			if (fresh?.pmRange) return fresh.pmRange;
			if (!savedRange || savedRange.from < 0 || savedRange.to < savedRange.from) return null;

			const doc = tiptap.state?.doc;
			if (typeof doc?.content?.size !== 'number' || savedRange.to > doc.content.size) return null;
			if (typeof doc.textBetween === 'function' && savedToken && doc.textBetween(savedRange.from, savedRange.to) !== savedToken) {
				return null;
			}
			return savedRange;
		}

		function resolveDeletePmRange(tiptap, fresh, savedRange, savedToken, isColon) {
			if (!isColon) {
				const doc = tiptap.state?.doc;
				const docSize = doc?.content?.size;
				if (typeof docSize !== 'number' || docSize <= 0) return null;
				const range = doc.childCount === 1 && docSize >= 2 ? { from: 1, to: docSize - 1 } : { from: 0, to: docSize };
				return range.to > range.from ? range : null;
			}
			return resolveValidPmRange(tiptap, fresh, savedRange, savedToken);
		}

		function insertViaTipTap(editor, tiptap, sticker) {
			const fresh = extractQueryFromEditor(editor);
			const isColon = fresh ? fresh.isColon : state.isColon;
			const pmRange = resolveDeletePmRange(tiptap, fresh, state.pmRange, state.rawToken, isColon);

			let chain = tiptap.chain().focus();
			if (pmRange) chain = chain.deleteRange(toPageValue({ from: pmRange.from, to: pmRange.to }));

			const inserted = chain
				.insertContent(toPageValue({ type: 'image', attrs: { src: sticker.src, height: CONFIG.STICKER_HEIGHT } }))
				.focus()
				.run();

			if (inserted && CONFIG.AUTO_SUBMIT) {
				dispatchPageEvent(tiptap.view?.dom || editor, 'submit');
			}
		}

		function submitFroala(editor, froala) {
			const pageWin = getPageWindow();
			const $ = pageWin?.jQuery || pageWin?.$;
			const oel = froala.$oel?.[0] || unwrapPageNode(editor.closest('form')?.querySelector('textarea'));
			const submitter = typeof $ === 'function' && oel ? $(oel).data?.('XenForo.EditorSimpleSubmitOnEnter') : null;

			if (submitter && typeof submitter.submit === 'function') {
				if (!submitter.isProcessing?.()) {
					pageWin?.XenForo?.EditorHelpers?.blur?.(froala);
					submitter.submit();
				}
				return;
			}

			pageWin?.XenForo?.EditorHelpers?.blur?.(froala);
			const btn = findFallbackSubmitButton(editor);
			if (btn) {
				btn.click();
				return;
			}
			const form = editor.closest('form');
			if (form && typeof $ === 'function') {
				$(unwrapPageNode(form)).trigger('submit');
			}
		}

		function insertViaFroala(editor, froala, sticker) {
			const imgHtml = `<img class="fr-fic fr-dii" src="${escapeHtmlAttr(sticker.src)}" style="height: ${CONFIG.STICKER_HEIGHT}px;">&nbsp;`;
			const fresh = extractQueryFromEditor(editor);
			const isColon = fresh ? fresh.isColon : state.isColon;

			if (!isColon) {
				froala.undo?.saveStep?.();
				if (typeof froala.html.set === 'function') {
					froala.html.set(imgHtml);
				} else {
					const allRange = document.createRange();
					allRange.selectNodeContents(editor);
					editor.focus();
					const sel = document.getSelection();
					if (sel) {
						sel.removeAllRanges();
						sel.addRange(allRange);
						document.execCommand('delete', false);
					}
					froala.html.insert(imgHtml);
				}
				froala.undo?.saveStep?.();
			} else {
				let range = fresh?.range ?? state.range;
				editor.focus();
				if (range && editor.contains(range.startContainer) && editor.contains(range.endContainer)) {
					const sel = document.getSelection();
					if (sel) {
						sel.removeAllRanges();
						sel.addRange(range);
						document.execCommand('delete', false);
					}
				}
				froala.undo?.saveStep?.();
				froala.html.insert(imgHtml);
				froala.undo?.saveStep?.();
			}

			froala.events?.trigger?.('contentChanged');
			if (CONFIG.AUTO_SUBMIT) submitFroala(editor, froala);
		}

		function insertViaDomFallback(editor, sticker) {
			let range = null;
			if (state.isColon) {
				range = state.range;
				if (!range || !editor.contains(range.startContainer) || !editor.contains(range.endContainer)) {
					range = extractQueryFromEditor(editor)?.range ?? null;
				}
			} else {
				range = document.createRange();
				range.selectNodeContents(editor);
			}

			editor.focus();
			if (range) {
				const sel = document.getSelection();
				if (sel) {
					sel.removeAllRanges();
					sel.addRange(range);
					document.execCommand('delete', false);
				}
			}

			const imgsBefore = editor.querySelectorAll('img').length;
			let insertedViaPaste = false;
			if (typeof DataTransfer === 'function' && typeof ClipboardEvent === 'function') {
				try {
					const dt = new DataTransfer();
					const imgClass = editor.classList?.contains('fr-element') ? ' class="fr-fic fr-dii"' : '';
					dt.setData('text/html', `<img${imgClass} src="${escapeHtmlAttr(sticker.src)}" style="height: ${CONFIG.STICKER_HEIGHT}px">`);
					const pasteEvent = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
					editor.dispatchEvent(pasteEvent);
					insertedViaPaste = pasteEvent.defaultPrevented || editor.querySelectorAll('img').length > imgsBefore;
				} catch {
					insertedViaPaste = false;
				}
			}

			if (!insertedViaPaste) {
				document.execCommand('insertText', false, `[IMG]${sticker.src}[/IMG]`);
			}

			if (!CONFIG.AUTO_SUBMIT) return;
			setTimeout(() => {
				if (!editor.isConnected) return;
				dispatchPageEvent(editor, 'submit');
				setTimeout(() => {
					if (!editor.isConnected || !editorContainsSticker(editor, sticker.src)) return;
					findFallbackSubmitButton(editor)?.click();
				}, CONFIG.SUBMIT_FALLBACK_DELAY_MS);
			}, 0);
		}

		function insertSticker(sticker) {
			if (!sticker || state.isInserting) return;
			const editor = state.editor;
			if (!editor?.isConnected) {
				resetAll();
				return;
			}

			const hasTipTap = Boolean(getRawTipTap(editor));
			const tiptap = hasTipTap ? getTipTapEditor(editor) : null;
			if (hasTipTap && !tiptap) {
				resetAll();
				return;
			}
			const froala = tiptap ? null : getFroalaEditor(editor);

			beginInsert();
			try {
				if (tiptap) insertViaTipTap(editor, tiptap, sticker);
				else if (froala) insertViaFroala(editor, froala, sticker);
				else insertViaDomFallback(editor, sticker);
			} finally {
				endInsert();
			}
		}

		function syncWithEditor(target) {
			if (state.isInserting || state.isComposing) return;
			const editor = findEditorFromNode(target || document.activeElement);
			if (!editor) {
				resetAll();
				return;
			}

			const extracted = extractQueryFromEditor(editor);
			if (!extracted) {
				state.dismissedToken = null;
				resetAll();
				return;
			}

			if (state.dismissedToken !== null && extracted.rawToken !== state.dismissedToken) {
				state.dismissedToken = null;
			}
			if (state.dismissedToken === extracted.rawToken) {
				state.editor = editor;
				state.range = extracted.range;
				state.pmRange = extracted.pmRange;
				popup.hide();
				return;
			}

			const queryChanged = extracted.query !== state.query || extracted.isColon !== state.isColon || editor !== state.editor;
			state.editor = editor;
			state.range = extracted.range;
			state.pmRange = extracted.pmRange;
			state.rawToken = extracted.rawToken;
			state.isColon = extracted.isColon;

			if (!queryChanged) {
				popup.position(editor, extracted.range);
				return;
			}

			state.query = extracted.query;
			popup.hide();

			const requestedQuery = extracted.query;
			const requestedEditor = editor;
			client.request(requestedQuery, (stickers) => {
				if (state.query !== requestedQuery || state.editor !== requestedEditor) return;
				if (state.dismissedToken === state.rawToken) return;
				popup.render(stickers, state.editor, state.range);
			});
		}

		function handleKeydown(event) {
			if (state.isComposing || event.isComposing || !popup.isVisible()) return;
			const activeEditor = findEditorFromNode(event.target) || findEditorFromNode(document.activeElement);
			if (!activeEditor || activeEditor !== state.editor) return;
			if (event.key !== 'Escape' && event.keyCode !== 27) return;

			event.preventDefault();
			event.stopImmediatePropagation();
			client.cancel();
			state.dismissedToken = state.rawToken;
			state.query = '';
			popup.hide();
		}

		function reposition() {
			if (state.editor && !state.editor.isConnected) {
				resetAll();
				return;
			}
			popup.position(state.editor, state.range);
		}

		document.addEventListener('compositionstart', () => (state.isComposing = true), true);
		document.addEventListener(
			'compositionend',
			(event) => {
				state.isComposing = false;
				syncWithEditor(event.target);
			},
			true,
		);
		document.addEventListener('keydown', handleKeydown, true);
		document.addEventListener('input', (event) => syncWithEditor(event.target));
		document.addEventListener('keyup', (event) => {
			if (event.key === 'Escape' || event.keyCode === 27) return;
			syncWithEditor(event.target);
		});
		document.addEventListener('selectionchange', () => {
			const sel = document.getSelection();
			if (!sel?.anchorNode) return;

			const editor = findEditorFromNode(sel.anchorNode);
			if (!editor) {
				if (state.editor && !state.isInserting) resetAll();
				return;
			}

			const active = document.activeElement;
			const activeEditor = findEditorFromNode(active);
			const focusMovedAway =
				(activeEditor && activeEditor !== editor) ||
				(!activeEditor && active && active !== document.body && active !== document.documentElement && !popup.contains(active));
			if (focusMovedAway) {
				if (state.editor && !state.isInserting) resetAll();
				return;
			}
			syncWithEditor(editor);
		});
		document.addEventListener('focusin', (event) => {
			clearFocusoutTimer();
			const editor = findEditorFromNode(event.target);
			if (state.editor && editor !== state.editor) state.isComposing = false;
			if (editor) syncWithEditor(editor);
		});
		document.addEventListener('focusout', (event) => {
			if (!state.editor || state.isInserting) return;
			const blurredEditor = state.editor;
			const related = event.relatedTarget;
			if (related && (popup.contains(related) || blurredEditor.contains(related))) return;

			clearFocusoutTimer();
			focusoutTimer = setTimeout(() => {
				focusoutTimer = null;
				if (state.isInserting || state.editor !== blurredEditor) return;
				const active = document.activeElement;
				if (active && (blurredEditor.contains(active) || popup.contains(active))) return;
				state.isComposing = false;
				resetAll();
			}, 0);
		});
		window.addEventListener('resize', reposition);
		document.addEventListener('scroll', reposition, true);
	}

	init();
})();
