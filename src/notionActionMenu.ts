import { dispatchBlockEdit } from "./history";
import { Modifier, moment, Notice, Platform, Scope, setIcon } from "obsidian";
import { EditorView } from "@codemirror/view";
import NotionBlock from "./main";
import { BlockPreview } from "./blockPreview";
import { deleteBlock, turnIntoPage } from "./blockTransform";
import { CodeBlock, codeBlockAt, findLanguage, matchLanguages } from "./codeBlock";
import { copyCode, setCodeLanguage } from "./codeBlockToolbar";
import { MoveBlockModal, PageInModal } from "./moveBlock";
import { matchesQuery } from "./slashTrigger";
import { blockType, commonType, isToggle, turnInto } from "./turnInto";
import { placeBlockMenu, placeMenu, placeSubmenu } from "./menuPosition";
import { colorableLines, planColorWrap } from "./colorWrap";
import { DragRange, resolveClickRange } from "./dragRange";
import { t } from "./locale/helpers";

export interface ActionMenuOptions {
    /**
     * Screen rectangle the menu must not cover — the handle it opened from.
     * Without it the menu is only clamped into the window, which slides a tall
     * one up over its own anchor.
     */
    avoid?: { top: number; bottom: number };
    /** The block the menu was opened on: highlighted, kept uncovered, and what Delete removes. */
    block?: DragRange;
}

type MenuPage = "color" | "turn-into" | "language";
type MenuAction = () => void | Promise<void>;

interface ActionItem {
    id: string;
    label: string;
    icon: string;
    shortcut?: string;
    page?: MenuPage;
    checked?: boolean;
    color?: ColorOption;
    keywords?: string[];
    action?: MenuAction;
}

interface ColorOption {
    id: string;
    label: string;
    value: string;
    className: string;
}

interface CalloutOption {
    type: string;
    label: string;
}

interface MenuPosition {
    x: number;
    y: number;
}

const TEXT_COLORS: ColorOption[] = [
    { id: "default", label: "默认文本", value: "", className: "is-default" },
    { id: "gray", label: "灰色文本", value: "var(--text-muted)", className: "is-gray" },
    { id: "brown", label: "棕色文本", value: "var(--color-orange)", className: "is-brown" },
    { id: "orange", label: "橙色文本", value: "var(--color-orange)", className: "is-orange" },
    { id: "yellow", label: "黄色文本", value: "var(--color-yellow)", className: "is-yellow" },
    { id: "green", label: "绿色文本", value: "var(--color-green)", className: "is-green" },
    { id: "blue", label: "蓝色文本", value: "var(--color-blue)", className: "is-blue" },
    { id: "purple", label: "紫色文本", value: "var(--color-purple)", className: "is-purple" },
    { id: "pink", label: "粉色文本", value: "var(--color-pink)", className: "is-pink" },
    { id: "red", label: "红色文本", value: "var(--color-red)", className: "is-red" },
];

const BACKGROUND_COLORS: ColorOption[] = [
    { id: "default", label: "默认背景", value: "", className: "is-default" },
    { id: "gray", label: "灰色背景", value: "rgba(var(--mono-rgb-100), 0.08)", className: "is-gray" },
    { id: "brown", label: "棕色背景", value: "rgba(var(--color-orange-rgb), 0.16)", className: "is-brown" },
    { id: "orange", label: "橙色背景", value: "rgba(var(--color-orange-rgb), 0.16)", className: "is-orange" },
    { id: "yellow", label: "黄色背景", value: "rgba(var(--color-yellow-rgb), 0.18)", className: "is-yellow" },
    { id: "green", label: "绿色背景", value: "rgba(var(--color-green-rgb), 0.16)", className: "is-green" },
    { id: "blue", label: "蓝色背景", value: "rgba(var(--color-blue-rgb), 0.16)", className: "is-blue" },
    { id: "purple", label: "紫色背景", value: "rgba(var(--color-purple-rgb), 0.16)", className: "is-purple" },
    { id: "pink", label: "粉色背景", value: "rgba(var(--color-pink-rgb), 0.16)", className: "is-pink" },
    { id: "red", label: "红色背景", value: "rgba(var(--color-red-rgb), 0.16)", className: "is-red" },
];

const CALLOUT_OPTIONS: CalloutOption[] = [
    { type: "note", label: "note" },
    { type: "info", label: "info" },
    { type: "todo", label: "todo" },
    { type: "tip", label: "tip" },
    { type: "success", label: "success" },
    { type: "question", label: "question" },
    { type: "warning", label: "warning" },
    { type: "failure", label: "failure" },
    { type: "danger", label: "danger" },
    { type: "bug", label: "bug" },
    { type: "example", label: "example" },
    { type: "quote", label: "quote" },
];

const CALLOUT_ICONS: Record<string, string> = {
    note: "pencil",
    abstract: "clipboard-list",
    summary: "clipboard-list",
    tldr: "clipboard-list",
    info: "info",
    todo: "check-circle",
    tip: "flame",
    hint: "flame",
    important: "flame",
    success: "check",
    check: "check",
    done: "check",
    question: "help-circle",
    help: "help-circle",
    faq: "help-circle",
    warning: "alert-triangle",
    caution: "alert-triangle",
    attention: "alert-triangle",
    failure: "x-circle",
    fail: "x-circle",
    missing: "x-circle",
    danger: "zap",
    error: "zap",
    bug: "bug",
    example: "list",
    quote: "quote",
    cite: "quote",
};

function calloutIcon(type: string | undefined): string {
    return CALLOUT_ICONS[type?.toLowerCase() ?? "note"] ?? CALLOUT_ICONS.note;
}

/** Tall enough for every row of a code block. Matches styles.css. */
const ACTION_MENU_HEIGHT = 480;

/** Notion's shortcuts, which work while the menu is open. */
const SHORTCUTS: Record<string, { modifiers: Modifier[]; key: string }> = {
    "copy-link": { modifiers: ["Alt", "Shift"], key: "L" },
    duplicate: { modifiers: ["Mod"], key: "D" },
    move: { modifiers: ["Mod", "Shift"], key: "P" },
};

function shortcutLabel(id: string): string {
    const { modifiers, key } = SHORTCUTS[id];
    const names: Partial<Record<Modifier, string>> = Platform.isMacOS
        ? { Mod: "⌘", Alt: "⌥", Shift: "⇧" }
        : { Mod: "Ctrl+", Alt: "Alt+", Shift: "Shift+" };
    return modifiers.map((modifier) => names[modifier]).join("") + key;
}

const OPEN_MENUS = new Set<NotionBlockActionMenu>();

export function showNotionBlockActionMenu(
    plugin: NotionBlock,
    view: EditorView,
    lineNo: number,
    pos: MenuPosition,
    options: ActionMenuOptions = {}
): void {
    closeNotionBlockActionMenus();
    const menu = new NotionBlockActionMenu(plugin, view, lineNo, pos, options);
    OPEN_MENUS.add(menu);
    menu.open();
}

export function closeNotionBlockActionMenus(): void {
    OPEN_MENUS.forEach((menu) => menu.close());
    OPEN_MENUS.clear();
}

class NotionBlockActionMenu {
    private readonly plugin: NotionBlock;
    private readonly view: EditorView;
    private readonly lineNo: number;
    private readonly pos: MenuPosition;
    private readonly options: ActionMenuOptions;
    private readonly ownerDocument: Document;
    private readonly ownerWindow: Window;
    private rootEl: HTMLElement | null = null;
    private submenuEl: HTMLElement | null = null;
    private listEl: HTMLElement | null = null;
    private query = "";
    /** Set by the first search, after which Backspace edits text and never deletes the block. */
    private hasSearched = false;
    private readonly preview: BlockPreview;
    /** Without a parent, so Obsidian's own hotkeys wait: its Ctrl+D deletes the paragraph. */
    private readonly scope = new Scope();
    private highlightEl: HTMLElement | null = null;
    private activeIndex = 0;
    private submenuItems: ActionItem[] = [];
    /** The row the keyboard is on in the submenu, or null while it is in the menu. */
    private submenuIndex: number | null = null;
    private visibleItems: ActionItem[] = [];
    private readonly handlePointerDown = (event: PointerEvent): void => this.onPointerDown(event);
    private readonly handleKeyDown = (event: KeyboardEvent): void => this.onKeyDown(event);

    constructor(
        plugin: NotionBlock,
        view: EditorView,
        lineNo: number,
        pos: MenuPosition,
        options: ActionMenuOptions
    ) {
        this.plugin = plugin;
        this.view = view;
        this.lineNo = lineNo;
        this.pos = pos;
        this.options = options;
        this.preview = new BlockPreview(plugin);
        this.ownerDocument = view.dom.ownerDocument;
        this.ownerWindow = this.ownerDocument.defaultView ?? activeWindow;
    }

    open(): void {
        this.highlightBlock();
        this.rootEl = this.ownerDocument.body.createDiv({ cls: "wk-nb-action-menu" });
        this.rootEl.setAttribute("role", "menu");
        this.rootEl.setCssStyles({ left: `${this.pos.x}px`, top: `${this.pos.y}px` });

        const search = this.rootEl.createEl("input", {
            cls: "ftn-menu-search",
            attr: { type: "text", placeholder: t("menu.searchActions") },
        });
        search.addEventListener("input", () => {
            this.query = search.value.trim();
            this.hasSearched = true;
            this.activeIndex = 0;
            this.closeFloatingSubmenu();
            this.renderList();
        });

        this.listEl = this.rootEl.createDiv({ cls: "wk-nb-action-menu-list" });
        this.renderList();

        search.focus({ preventScroll: true });
        for (const [id, { modifiers, key }] of Object.entries(SHORTCUTS)) {
            this.scope.register(modifiers, key, () => {
                const item = this.getBlockActionItems().find((entry) => entry.id === id);
                if (item) void this.activateItem(item);
                return false;
            });
        }
        this.plugin.app.keymap.pushScope(this.scope);
        this.ownerDocument.addEventListener("pointerdown", this.handlePointerDown, true);
        this.ownerDocument.addEventListener("keydown", this.handleKeyDown, true);
    }

    close(): void {
        this.plugin.app.keymap.popScope(this.scope);
        this.ownerDocument.removeEventListener("pointerdown", this.handlePointerDown, true);
        this.ownerDocument.removeEventListener("keydown", this.handleKeyDown, true);
        this.closeFloatingSubmenu();
        this.rootEl?.remove();
        this.rootEl = null;
        this.highlightEl?.remove();
        this.highlightEl = null;
        OPEN_MENUS.delete(this);
    }

    /** An overlay, because line decorations do not reach tables and callouts, which render as widgets. */
    private highlightBlock(): void {
        const block = this.options.block;
        if (!block) return;
        const el = this.view.scrollDOM.createDiv({ cls: "wk-nb-block-highlight" });
        this.highlightEl = el;
        this.view.requestMeasure({
            read: (view) => {
                const scroller = view.scrollDOM.getBoundingClientRect();
                const content = view.contentDOM.getBoundingClientRect();
                const top = view.lineBlockAt(block.from).top;
                return {
                    top: view.documentTop + top - scroller.top + view.scrollDOM.scrollTop,
                    left: content.left - scroller.left + view.scrollDOM.scrollLeft,
                    width: content.width,
                    height: view.lineBlockAt(block.to).bottom - top,
                };
            },
            write: (box) => el.setCssStyles({
                top: `${box.top}px`,
                left: `${box.left}px`,
                width: `${box.width}px`,
                height: `${box.height}px`,
            }),
        });
    }

    private renderList(): void {
        if (!this.listEl) return;
        this.listEl.empty();

        if (this.query) {
            this.visibleItems = this.searchItems();
            this.renderSection(t("menu.results"), this.visibleItems);
            if (this.visibleItems.length === 0) {
                this.listEl.createDiv({ cls: "wk-nb-action-menu-section", text: t("menu.noResults") });
            }
            this.reposition();
            return;
        }

        const typeItems = this.getTypeItems();
        const blockItems = this.getBlockActionItems();
        this.visibleItems = [...typeItems, ...blockItems];

        this.renderSection(this.currentTypeLabel(), typeItems);
        this.renderSeparator();
        this.renderSection("", blockItems);
        this.renderSeparator();
        this.renderInfo();
        this.reposition();
    }

    /** Every action, those inside the submenus included. */
    private searchItems(): ActionItem[] {
        const typeItems = this.getTypeItems();
        const has = (id: string) => typeItems.some((item) => item.id === id);
        const matches = [
            ...typeItems,
            ...this.getBlockActionItems(),
            ...this.getTurnIntoItems(),
            ...this.getCalloutItems(),
            ...(has("color") ? [...this.getTextColorItems(), ...this.getBackgroundColorItems()] : []),
        ].filter((item) => matchesQuery(this.query, item.label, item.keywords));
        return has("language") ? [...matches, ...this.getLanguageItems(this.query)] : matches;
    }

    private getTypeItems(): ActionItem[] {
        const items: ActionItem[] = [
            { id: "turn-into", label: t("menu.turnInto"), icon: "repeat-2", page: "turn-into" },
        ];
        // Tags would show up as text in code, and break a table.
        if (!["code", "table"].includes(this.currentType() ?? "")) {
            items.push({ id: "color", label: t("menu.color"), icon: "paint-roller", page: "color" });
        }
        const code = this.codeBlock();
        if (code) {
            items.push(
                { id: "copy-code", label: t("code.copy"), icon: "clipboard-copy", action: () => {
                    copyCode(this.view, code);
                    this.view.focus();
                } },
                { id: "language", label: t("code.language"), icon: "braces", page: "language" }
            );
        }
        return items;
    }

    /** The code block the menu is on, if it is on exactly one that can be edited as such. */
    private codeBlock(): CodeBlock | null {
        const { firstLine, fromSelection } = this.block();
        return fromSelection ? null : codeBlockAt(this.view.state.doc, firstLine);
    }

    private getLanguageItems(query = ""): ActionItem[] {
        const code = this.codeBlock();
        if (!code) return [];
        const current = findLanguage(code.lang)?.id ?? code.lang;
        return matchLanguages(query).map((lang): ActionItem => ({
            id: `language-${lang.id}`,
            label: lang.label,
            icon: "braces",
            checked: lang.id === current,
            action: () => {
                if (lang.id !== current) setCodeLanguage(this.view, code, lang.id);
                this.view.focus();
            },
        }));
    }

    /** Notion's last lines: when it was edited, here the whole note, and how long the block is. */
    private renderInfo(): void {
        const { doc } = this.view.state;
        const { firstLine, lastLine } = this.block();
        const text = turnInto(doc, firstLine, lastLine, "paragraph");
        const words = text.match(/[\p{L}\p{N}]+(?:['’_-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
        const characters = Array.from(text.replace(/\n/g, "")).length;

        const info = this.listEl?.createDiv({ cls: "ftn-menu-info" });
        const file = this.plugin.app.workspace.getActiveFile();
        if (file) {
            const at = (moment as unknown as (time: number) => { calendar(): string })(file.stat.mtime);
            info?.createDiv({ text: `${t("menu.noteEdited")} ${at.calendar()}` });
        }
        info?.createDiv({
            text: t("menu.counts").replace("{words}", String(words)).replace("{characters}", String(characters)),
        });
    }

    /** The lines the menu acts on: the clicked block, or every selected one. */
    private block(): DragRange {
        return this.options.block ?? resolveClickRange(this.view.state.doc, this.lineNo, "paragraph");
    }

    private currentType(): string | null {
        const { firstLine, lastLine } = this.block();
        return commonType(this.view.state.doc, firstLine, lastLine);
    }

    private currentTypeLabel(): string {
        const type = this.currentType();
        if (type === "table") return t("menu.table");
        if (type?.startsWith("callout-") && !isToggle(type.slice("callout-".length))) return t("menu.callout");
        return this.getTurnIntoItems().find((item) => item.id === type)?.label ?? "";
    }

    private getTurnIntoItems(): ActionItem[] {
        const current = this.currentType();
        const { firstLine, fromSelection } = this.block();
        const { doc } = this.view.state;
        const rows: [id: string, label: string, icon: string][] = [
            ["paragraph", "menu.paragraph", "text"],
            ["h1", "menu.h1", "heading-1"],
            ["h2", "menu.h2", "heading-2"],
            ["h3", "menu.h3", "heading-3"],
            ["h4", "menu.h4", "heading-4"],
            ["h5", "menu.h5", "heading-5"],
            ["page", "menu.page", "file-text"],
            ["page-in", "menu.pageIn", "folder-input"],
            ["bullet", "menu.bullet", "list"],
            ["numbered", "menu.numbered", "list-ordered"],
            ["todo", "menu.todo", "check-square"],
            ["callout-toggle", "menu.toggle", "list-collapse"],
            ["callout-toggle-h1", "menu.toggleH1", "heading-1"],
            ["callout-toggle-h2", "menu.toggleH2", "heading-2"],
            ["callout-toggle-h3", "menu.toggleH3", "heading-3"],
            ["callout-toggle-h4", "menu.toggleH4", "heading-4"],
            ["code", "menu.code", "code"],
            ["blockquote", "menu.blockquote", "quote"],
            ["math", "menu.math", "sigma"],
        ];

        // A page needs a title, which code, a table or several blocks do not have.
        const type = blockType(doc, firstLine);
        const noPage = fromSelection || type === "code" || type === "table";
        return rows
            .filter(([id]) => !id.startsWith("page") || !noPage)
            // A table can be put in something, but not become a line of text.
            .filter(([id]) => type !== "table" || fromSelection || id === "code" || id === "blockquote")
            .map(([id, label, icon]) => ({
                id,
                label: t(label),
                icon,
                checked: id === current,
                action: () => {
                    if (id === "page") return turnIntoPage(this.plugin, this.view, this.block());
                    if (id === "page-in") return new PageInModal(this.plugin, this.view, this.block()).open();
                    this.runTransform(id);
                },
            }));
    }

    private getBlockActionItems(): ActionItem[] {
        return [
            { id: "copy-link", label: t("menu.copyLink"), icon: "link", shortcut: shortcutLabel("copy-link"), action: () => this.copyBlockLink() },
            { id: "duplicate", label: t("menu.duplicate"), icon: "copy", shortcut: shortcutLabel("duplicate"), action: () => this.duplicateBlock() },
            { id: "move", label: t("menu.move"), icon: "corner-up-right", shortcut: shortcutLabel("move"), action: () => this.moveBlock() },
            { id: "delete", label: t("menu.delete"), icon: "trash-2", shortcut: "Del", action: () => this.deleteLine() },
        ];
    }

    private getTextColorItems(): ActionItem[] {
        return TEXT_COLORS.map((color): ActionItem => ({
            id: `text-${color.id}`,
            label: t(`color.text${color.id.charAt(0).toUpperCase() + color.id.slice(1)}`),
            icon: "letter-text",
            color,
            action: () => this.applyTextColor(color)
        }));
    }

    private getBackgroundColorItems(): ActionItem[] {
        return BACKGROUND_COLORS.map((color): ActionItem => ({
            id: `bg-${color.id}`,
            label: t(`color.bg${color.id.charAt(0).toUpperCase() + color.id.slice(1)}`),
            icon: "paint-bucket",
            color,
            action: () => this.applyBackgroundColor(color)
        }));
    }

    private getCalloutItems(): ActionItem[] {
        return CALLOUT_OPTIONS.map((option): ActionItem => ({
            id: `callout-${option.type}`,
            label: t(`callout.${option.type}`),
            icon: calloutIcon(option.type),
            keywords: ["callout", option.type],
            checked: this.currentType() === `callout-${option.type}`,
            action: () => this.runTransform(`callout-${option.type}`)
        }));
    }

    private renderSection(title: string, items: ActionItem[]): void {
        if (!this.listEl || items.length === 0) return;
        if (title) {
            this.listEl.createDiv({ cls: "wk-nb-action-menu-section", text: title });
        }
        items.forEach((item, index) => this.renderItem(item, this.visibleItems.indexOf(item, index)));
    }

    private renderSeparator(): void {
        this.listEl?.createDiv({ cls: "wk-nb-action-menu-separator" });
    }

    private renderItem(item: ActionItem, index: number): void {
        if (!this.listEl) return;
        const row = this.createRow(this.listEl, item);
        row.toggleClass("is-active", index === this.activeIndex);
        row.addEventListener("mouseenter", () => {
            this.activeIndex = Math.max(0, index);
            this.refreshActiveRows();
            this.syncFloatingSubmenuForItem(item);
        });
    }

    private createRow(container: HTMLElement, item: ActionItem): HTMLElement {
        const row = container.createDiv({ cls: "wk-nb-action-menu-row", attr: { role: "menuitem" } });
        const iconWrap = row.createSpan({ cls: "wk-nb-action-menu-icon" });
        if (item.color) {
            iconWrap.addClass("wk-nb-action-menu-color-icon", item.color.className);
            iconWrap.setText(item.id.startsWith("text-") ? "A" : "");
        } else {
            setIcon(iconWrap, item.icon);
        }
        row.createSpan({ cls: "wk-nb-action-menu-label", text: item.label });
        if (item.shortcut) row.createSpan({ cls: "wk-nb-action-menu-shortcut", text: item.shortcut });
        if (item.checked) row.setAttribute("aria-current", "true");
        if (item.page || item.checked) {
            setIcon(row.createSpan({ cls: "wk-nb-action-menu-chevron" }), item.page ? "chevron-right" : "check");
        }
        row.addEventListener("click", () => {
            void this.activateItem(item);
        });
        return row;
    }

    private renderFloatingSubmenu(page: MenuPage): void {
        if (!this.rootEl) return;
        this.closeFloatingSubmenu();
        this.submenuEl = this.ownerDocument.body.createDiv({ cls: `wk-nb-action-menu wk-nb-action-submenu is-${page}` });
        this.submenuEl.setAttribute("role", "menu");
        const list = this.submenuEl.createDiv({ cls: "wk-nb-action-menu-list" });

        if (page === "color") {
            this.renderFloatingSection(list, t("menu.textColor"), this.getTextColorItems());
            list.createDiv({ cls: "wk-nb-action-menu-separator" });
            this.renderFloatingSection(list, t("menu.backgroundColor"), this.getBackgroundColorItems());
        } else if (page === "language") {
            this.renderFloatingSection(list, "", this.getLanguageItems());
        } else {
            this.renderFloatingSection(list, "", this.getTurnIntoItems());
            list.createDiv({ cls: "wk-nb-action-menu-separator" });
            this.renderFloatingSection(list, t("menu.callout"), this.getCalloutItems());
        }
        this.positionFloatingSubmenu();
    }

    private closeFloatingSubmenu(): void {
        this.preview.hide();
        this.submenuEl?.remove();
        this.submenuEl = null;
        this.submenuItems = [];
        this.submenuIndex = null;
    }

    private syncFloatingSubmenuForItem(item: ActionItem | undefined): void {
        if (item?.page) {
            this.renderFloatingSubmenu(item.page);
            return;
        }
        this.closeFloatingSubmenu();
    }

    private renderFloatingSection(container: HTMLElement, title: string, items: ActionItem[]): void {
        if (title) container.createDiv({ cls: "wk-nb-action-menu-section", text: title });
        items.forEach((item) => {
            const index = this.submenuItems.push(item) - 1;
            const row = this.createRow(container, item);
            row.addEventListener("mouseenter", () => {
                this.focusSubmenuRow(index, false);
                if (this.submenuEl) this.preview.show(item.id, row, this.submenuEl);
            });
        });
    }

    private focusSubmenuRow(index: number | null, scroll = true): void {
        this.submenuIndex = index;
        const rows = Array.from(this.submenuEl?.querySelectorAll(".wk-nb-action-menu-row") ?? []);
        rows.forEach((row, i) => row.toggleClass("is-active", i === index));
        if (scroll && index !== null) rows[index]?.scrollIntoView({ block: "nearest" });
    }

    /** Moves the keyboard into the submenu of the active row, on the current choice. */
    private enterSubmenu(page: MenuPage): void {
        if (!this.submenuEl) this.renderFloatingSubmenu(page);
        this.focusSubmenuRow(Math.max(0, this.submenuItems.findIndex((item) => item.checked)));
    }

    private refreshActiveRows(): void {
        if (!this.listEl) return;
        const rows = Array.from(this.listEl.querySelectorAll(".wk-nb-action-menu-row"));
        rows.forEach((row, index) => {
            row.toggleClass("is-active", index === this.activeIndex);
        });
        // The list scrolls once the menu is capped, so arrowing past the
        // bottom has to bring the row along or the highlight vanishes.
        rows[this.activeIndex]?.scrollIntoView({ block: "nearest" });
    }

    private async activateItem(item: ActionItem): Promise<void> {
        if (item.page) {
            this.renderFloatingSubmenu(item.page);
            return;
        }
        if (item.action) {
            await item.action();
            this.close();
        }
    }

    private onPointerDown(event: PointerEvent): void {
        if (this.rootEl?.contains(event.target as Node)) return;
        if (this.submenuEl?.contains(event.target as Node)) return;
        this.close();
    }

    private onKeyDown(event: KeyboardEvent): void {
        if (!this.rootEl || event.isComposing) return;
        if (event.key === "Escape") {
            event.preventDefault();
            this.close();
            this.view.focus();
            return;
        }
        if (!this.query && (event.key === "Delete" || (event.key === "Backspace" && !this.hasSearched))) {
            event.preventDefault();
            this.deleteLine();
            this.close();
            return;
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const delta = event.key === "ArrowDown" ? 1 : -1;
            if (this.submenuIndex !== null) {
                const count = this.submenuItems.length;
                this.focusSubmenuRow((this.submenuIndex + delta + count) % count);
                return;
            }
            const length = Math.max(this.visibleItems.length, 1);
            this.activeIndex = (this.activeIndex + delta + length) % length;
            this.refreshActiveRows();
            this.syncFloatingSubmenuForItem(this.visibleItems[this.activeIndex]);
            return;
        }
        if (event.key === "ArrowLeft" && this.submenuIndex !== null) {
            event.preventDefault();
            this.focusSubmenuRow(null);
            return;
        }
        // While searching, the arrow moves through the text.
        if (event.key === "ArrowRight" && this.query && this.submenuIndex === null) return;
        if (event.key === "Enter" || event.key === "ArrowRight") {
            event.preventDefault();
            const item = this.visibleItems[this.activeIndex];
            if (this.submenuIndex !== null) {
                if (event.key === "Enter") void this.activateItem(this.submenuItems[this.submenuIndex]);
            } else if (item?.page) {
                this.enterSubmenu(item.page);
            } else if (item && event.key === "Enter") {
                void this.activateItem(item);
            }
        }
    }

    private runTransform(type: string): void {
        if (type === this.currentType()) return;
        const block = this.block();
        const insert = turnInto(this.view.state.doc, block.firstLine, block.lastLine, type);
        dispatchBlockEdit(this.view, {
            changes: { from: block.from, to: block.to, insert },
            selection: { anchor: block.from, head: block.from + insert.length },
            userEvent: "input.block-transform",
        });
        this.view.focus();
    }

    private duplicateBlock(): void {
        const { doc } = this.view.state;
        const { from, to, firstLine, isFence } = this.block();
        const text = doc.sliceString(from, to);
        // A block id names one block, so the copy goes without.
        const copy = isFence ? text : text.replace(/[ \t]\^[A-Za-z0-9-]+$/gm, "");
        // Two tables or two quotes in a row would merge into one.
        const gap = /^\s*[|>]/.test(doc.line(firstLine).text) ? "\n\n" : "\n";
        dispatchBlockEdit(this.view, {
            changes: { from: to, insert: gap + copy },
            selection: { anchor: to + gap.length, head: to + gap.length + copy.length },
            scrollIntoView: true,
            userEvent: "input.block-duplicate",
        });
        this.view.focus();
    }

    private deleteLine(): void {
        deleteBlock(this.view, this.block());
    }

    private moveBlock(): void {
        new MoveBlockModal(this.plugin, this.view, this.block()).open();
    }

    private async copyBlockLink(): Promise<void> {
        const file = this.plugin.app.workspace.getActiveFile();
        if (!file) {
            new Notice(t("notice.noActiveNote"));
            return;
        }
        const { doc } = this.view.state;
        const own = resolveClickRange(doc, this.lineNo, "paragraph");
        const isContainer = own.isFence || /^\s*[|>]/.test(doc.line(own.firstLine).text);
        const newId = `nb-${Date.now().toString(36)}`;
        let blockId: string | undefined;
        let insert = "";
        let at = own.to;
        if (isContainer) {
            // These take their id on a line of its own, with a blank one on each side.
            for (let n = own.lastLine + 1; n <= Math.min(own.lastLine + 2, doc.lines) && !blockId; n++) {
                blockId = /^\s*\^([A-Za-z0-9-]+)\s*$/.exec(doc.line(n).text)?.[1];
            }
            const isFollowed = own.lastLine < doc.lines && doc.line(own.lastLine + 1).text.trim() !== "";
            insert = `\n\n^${newId}${isFollowed ? "\n" : ""}`;
        } else {
            const line = doc.line(this.lineNo);
            blockId = line.text.match(/\s\^([A-Za-z0-9-]+)$/)?.[1];
            insert = ` ^${newId}`;
            at = line.to;
        }
        if (!blockId) {
            blockId = newId;
            dispatchBlockEdit(this.view, { changes: { from: at, insert }, userEvent: "input.block-id" });
        }
        this.view.focus();
        const link = `[[${file.basename}#^${blockId}]]`;
        try {
            await this.ownerWindow.navigator.clipboard.writeText(link);
            new Notice(t("notice.linkCopied"));
        } catch {
            new Notice(t("notice.linkCopyFailed"));
        }
    }


    private applyTextColor(color: ColorOption): void {
        this.wrapLineContent(color.value ? "span" : "", color.value ? `color: ${color.value};` : "");
    }

    private applyBackgroundColor(color: ColorOption): void {
        this.wrapLineContent(color.value ? "mark" : "", color.value ? `background-color: ${color.value}; color: inherit;` : "");
    }

    private wrapLineContent(tagName: string, style: string): void {
        const { firstLine, lastLine, fromSelection } = this.block();
        const { doc } = this.view.state;
        if (fromSelection || /^\s*>/.test(doc.line(firstLine).text)) {
            dispatchBlockEdit(this.view, {
                changes: colorableLines(doc, firstLine, lastLine).map((n) => {
                    const { from, to, text } = doc.line(n);
                    return { from, to, insert: planColorWrap(text, tagName, style).text };
                }),
                userEvent: "input.block-color",
            });
            this.view.focus();
            return;
        }

        const line = this.view.state.doc.line(this.lineNo);
        const plan = planColorWrap(line.text, tagName, style);

        // The caret lands at the end of the content, INSIDE the tags. On an
        // empty block that is between them, which is what makes the choice
        // usable: Live Preview shows the raw source of the caret's line, so the
        // tags are visible, and typing goes inside the span and comes out
        // coloured. Without this the block rendered as nothing and could not be
        // found again.
        dispatchBlockEdit(this.view, {
            changes: { from: line.from, to: line.to, insert: plan.text },
            selection: { anchor: line.from + plan.caretOffset },
            scrollIntoView: true,
            userEvent: "input.block-color"
        });

        // Focus follows the caret: the menu was clicked, so without this the
        // editor is not focused and there is nothing to type into.
        this.view.focus();
    }

    private reposition(): void {
        if (!this.rootEl) return;

        // Measured at natural height first: which side the menu goes on depends
        // on how tall it wants to be, not on the cap left over from last time.
        this.rootEl.setCssStyles({ maxHeight: "" });
        const rect = this.rootEl.getBoundingClientRect();

        const block = this.options.block;
        const input = {
            anchorX: this.pos.x,
            anchorY: this.pos.y,
            avoidTop: this.options.avoid?.top ?? this.pos.y,
            menuWidth: rect.width,
            menuHeight: rect.height,
            viewportWidth: this.ownerWindow.innerWidth,
            viewportHeight: this.ownerWindow.innerHeight,
            heightCap: ACTION_MENU_HEIGHT,
        };
        const placement = block
            ? placeBlockMenu({
                ...input,
                blockTop: this.view.documentTop + this.view.lineBlockAt(block.from).top,
                blockBottom: this.view.documentTop + this.view.lineBlockAt(block.to).bottom,
            })
            : placeMenu(input);

        this.rootEl.setCssStyles({
            maxHeight: `${placement.maxHeight}px`,
            left: `${placement.left}px`,
            top: `${placement.top}px`,
        });
        this.positionFloatingSubmenu();
    }

    private positionFloatingSubmenu(): void {
        if (!this.rootEl || !this.submenuEl) return;
        const rootRect = this.rootEl.getBoundingClientRect();
        const submenuRect = this.submenuEl.getBoundingClientRect();

        const placement = placeSubmenu({
            parentLeft: rootRect.left,
            parentRight: rootRect.right,
            parentTop: rootRect.top,
            menuWidth: submenuRect.width,
            menuHeight: submenuRect.height,
            viewportWidth: this.ownerWindow.innerWidth,
            viewportHeight: this.ownerWindow.innerHeight,
        });

        this.submenuEl.setCssStyles({ left: `${placement.left}px`, top: `${placement.top}px` });
    }
}
