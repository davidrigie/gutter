import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSaveHandler } from "../src/hooks/useSaveHandler";
import { useCommentStore } from "../src/stores/commentStore";
import { useEditorStore } from "../src/stores/editorStore";
import { useWorkspaceStore } from "../src/stores/workspaceStore";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(), save: vi.fn() }));

describe("manual save with comments", () => {
  const markdown = "<mark>Selected text</mark><sup>[c1]</sup>";
  const destination = "/notes/draft.md";
  const invokeMock = vi.mocked(invoke);
  const saveDialog = vi.mocked(save);
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.resetAllMocks();
    invokeMock.mockResolvedValue(undefined);
    useWorkspaceStore.setState(useWorkspaceStore.getInitialState());
    useEditorStore.setState(useEditorStore.getInitialState());
    useCommentStore.getState().clearAll();
    useCommentStore.getState().addThread("c1", "Author", "Original comment");
    root = createRoot(document.createElement("div"));
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });

  function renderSaveHandler(tab: string, path: string | null) {
    useWorkspaceStore.setState({ activeTabPath: tab });
    useEditorStore.setState({ filePath: path, isDirty: true });
    const markdownRef = { current: markdown };
    const lastSaveTimeRef = { current: 0 };
    const tabContentCache = { current: new Map<string, string>() };
    let handler!: ReturnType<typeof useSaveHandler>["handleSave"];
    function Harness() {
      handler = useSaveHandler(markdownRef, lastSaveTimeRef, tabContentCache).handleSave;
      return null;
    }
    act(() => root.render(createElement(Harness)));
    return handler;
  }

  function expectCommentFiles() {
    const writes = invokeMock.mock.calls.filter(([command]) =>
      ["write_comments", "write_companion", "delete_comments", "delete_companion"].includes(command),
    );
    expect(writes).toEqual([
      ["write_comments", { path: destination, content: expect.stringContaining("Original comment") }],
      ["write_companion", { path: destination, content: expect.stringContaining('on "Selected text"') }],
    ]);
    expect(writes[1][1]).toEqual({ path: destination, content: expect.stringContaining("Original comment") });
  }

  it("writes both comment files to the chosen path on the first save", async () => {
    saveDialog.mockResolvedValue(destination);
    const handleSave = renderSaveHandler("untitled:1", null);

    await act(handleSave);

    expect(invokeMock).toHaveBeenCalledWith("write_file", { path: destination, content: markdown });
    expectCommentFiles();
  });

  it("keeps comment writes tied to the originating document when a tab changes during the write", async () => {
    const handleSave = renderSaveHandler(destination, destination);
    invokeMock.mockImplementation(async (command) => {
      if (command === "read_file") return markdown;
      if (command === "write_file") {
        const otherPath = "/notes/other.md";
        useWorkspaceStore.setState({ activeTabPath: otherPath });
        useEditorStore.setState({ filePath: otherPath, isDirty: true });
        useCommentStore.getState().clearAll();
        useCommentStore.getState().addThread("c1", "Author", "Other tab comment");
      }
      return undefined;
    });

    await act(handleSave);

    expectCommentFiles();
    expect(useEditorStore.getState().isDirty).toBe(true);
  });

  it("writes no files when the first-save dialog is cancelled", async () => {
    saveDialog.mockResolvedValue(null);
    const handleSave = renderSaveHandler("untitled:1", null);

    await act(handleSave);

    expect(invokeMock).not.toHaveBeenCalled();
    expect(useEditorStore.getState().isDirty).toBe(true);
  });
});
