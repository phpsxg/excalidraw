import { OPENLABS_VSCODE_LINK } from "@excalidraw/element";

import { Excalidraw } from "../index";

import { Keyboard, UI } from "./helpers/ui";
import {
  act,
  mockBoundingClientRect,
  render,
  restoreOriginalGetBoundingClientRect,
  waitFor,
} from "./test-utils";

const { h } = window;

describe("OpenLabs VS Code toolbar element", () => {
  beforeEach(() => mockBoundingClientRect({ width: 1920, height: 1080 }));
  afterEach(() => restoreOriginalGetBoundingClientRect());

  it("creates one centered editor and selects the existing editor on repeated clicks", async () => {
    await render(<Excalidraw handleKeyboardGlobally />);
    await waitFor(() => expect(h.state.width).toBeGreaterThan(0));

    UI.clickOnTestId("toolbar-openlabs-vscode");

    expect(h.elements).toHaveLength(1);
    const first = h.elements[0];
    expect(first).toMatchObject({
      type: "embeddable",
      link: OPENLABS_VSCODE_LINK,
      width: 960,
      height: 600,
    });
    expect(h.state.selectedElementIds).toEqual({ [first.id]: true });
    expect(first.x + first.width / 2).toBeCloseTo(h.state.width / 2, 0);
    expect(first.y + first.height / 2).toBeCloseTo(h.state.height / 2, 0);

    act(() => h.app.insertOpenLabsVSCodeElement());
    expect(h.elements).toHaveLength(1);
    expect(h.state.selectedElementIds).toEqual({ [first.id]: true });
    expect(h.state.activeTool.type).toBe("selection");

    Keyboard.undo();
    await waitFor(() => expect(h.app.getSceneElements()).toHaveLength(0));
    Keyboard.redo();
    await waitFor(() => expect(h.app.getSceneElements()).toHaveLength(1));
  });

  it("does not insert an element in view mode", async () => {
    await render(<Excalidraw viewModeEnabled />);
    act(() => h.app.insertOpenLabsVSCodeElement());
    expect(h.elements).toHaveLength(0);
  });
});
