import { OPENLABS_VSCODE_LINK } from "@excalidraw/element";

import type { ExcalidrawEmbeddableElement } from "@excalidraw/element/types";

export { OPENLABS_VSCODE_LINK };

export const isOpenLabsVSCodeElement = (
  element: Pick<ExcalidrawEmbeddableElement, "link">,
) => element.link === OPENLABS_VSCODE_LINK;
