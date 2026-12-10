import { useEffect } from "react";
import { Fonts } from "@excalidraw/excalidraw";
import { defaultFontRegistry } from "@excalidraw/excalidraw/fonts/FontRegistry";

import type { CustomFontFamily } from "@excalidraw/common";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
export function useBoardFonts(
  node: React.RefObject<HTMLElement | null>,
  api: ExcalidrawImperativeAPI,
) {
  useEffect(() => {
    let stopped = false;
    const versions = new Map<string, string>();
    const controller = new AbortController();
    async function poll() {
      try {
        const response = await fetch("/api/fonts", {
          signal: controller.signal,
        });
        if (!response.ok) {
          return;
        }
        const data = await response.json();
        for (const font of data.fonts || []) {
          if (stopped || versions.get(font.name) === String(font.version)) {
            continue;
          }
          const family = `com.openlabs.board:${font.name}` as CustomFontFamily;
          const old = defaultFontRegistry.registered.get(family);
          if (old) {
            for (const face of old.fontFaces) {
              node.current?.ownerDocument.fonts.delete(face.fontFace);
            }
            defaultFontRegistry.registered.delete(family);
          }
          Fonts.registerCustomFont(
            family,
            {
              metrics: {
                unitsPerEm: 1000,
                ascender: 800,
                descender: -200,
                lineHeight: 1.25,
              },
            },
            {
              uri: `/api/fonts?name=${encodeURIComponent(
                font.name,
              )}&version=${encodeURIComponent(font.version)}`,
            },
          );
          const registered = defaultFontRegistry.registered.get(family);
          if (registered) {
            registered.label = font.name;
            const doc = node.current?.ownerDocument;
            defaultFontRegistry.installFontFaces(
              registered.fontFaces,
              doc?.fonts,
            );
            await Promise.all(
              registered.fontFaces.map((f) => f.fontFace.load()),
            );
          }
          if (!stopped) {
            versions.set(font.name, String(font.version));
            api.refresh();
          }
        }
      } catch {
        /* Retry transient errors. */
      }
    }
    void poll();
    const view = node.current?.ownerDocument.defaultView;
    const timer = view?.setInterval(poll, 3000);
    return () => {
      stopped = true;
      controller.abort();
      view?.clearInterval(timer);
    };
  }, [api, node]);
}
