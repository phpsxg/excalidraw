import { OPENLABS_VSCODE_LINK } from "@excalidraw/element";

import type {
  ExcalidrawEmbeddableElement,
  NonDeleted,
} from "@excalidraw/element/types";

export { OPENLABS_VSCODE_LINK };

export const isOpenLabsVSCodeElement = (
  element: NonDeleted<ExcalidrawEmbeddableElement>,
) => element.link === OPENLABS_VSCODE_LINK;
