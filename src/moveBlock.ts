import { EditorView } from "@codemirror/view";
import { FuzzySuggestModal, Notice, TFile } from "obsidian";
import { deleteBlock } from "./blockTransform";
import { DragRange } from "./dragRange";
import { t } from "./locale/helpers";
import type NotionBlock from "./main";

/** Notion's "Move to": the block goes to the end of the note picked. */
export class MoveBlockModal extends FuzzySuggestModal<TFile> {
	constructor(
		plugin: NotionBlock,
		private readonly view: EditorView,
		private readonly block: DragRange
	) {
		super(plugin.app);
		this.setPlaceholder(t("move.search"));
	}

	getItems(): TFile[] {
		const current = this.app.workspace.getActiveFile();
		return this.app.vault
			.getMarkdownFiles()
			.filter((file) => file !== current)
			.sort((a, b) => b.stat.mtime - a.stat.mtime);
	}

	getItemText(file: TFile): string {
		return file.path.replace(/\.md$/, "");
	}

	onChooseItem(file: TFile): void {
		void this.move(file);
	}

	/** Written there before it is removed here: a failure leaves a copy, never a loss. */
	private async move(file: TFile): Promise<void> {
		const { doc } = this.view.state;
		const text = doc.sliceString(this.block.from, this.block.to);
		try {
			await this.app.vault.process(file, (data) =>
				data.trim() === "" ? `${data}${text}\n` : `${data.replace(/\n+$/, "")}\n\n${text}\n`
			);
		} catch {
			new Notice(t("notice.moveFailed"));
			return;
		}
		// Edited or closed meanwhile: the positions are stale, so nothing is removed.
		if (this.view.state.doc !== doc || !this.view.dom.isConnected) {
			new Notice(t("notice.moveCopied").replace("{note}", file.basename));
			return;
		}
		deleteBlock(this.view, this.block);
		new Notice(t("notice.moved").replace("{note}", file.basename));
	}
}
