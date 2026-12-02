import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  ExcalidrawEmbeddableElement,
  NonDeleted,
} from "@excalidraw/element/types";

import { OpenLabsVSCodeEmbed } from "./components/OpenLabsVSCode/OpenLabsVSCodeEmbed";
import { renderOpenLabsEmbeddable } from "./App";

const createElement = (link: string) =>
  ({
    id: `embed-${link}`,
    type: "embeddable",
    link,
  } as NonDeleted<ExcalidrawEmbeddableElement>);

afterEach(() => vi.unstubAllGlobals());

describe("OpenLabs VS Code app renderer", () => {
  it("uses the custom renderer only for the stable marker", () => {
    const marker = renderOpenLabsEmbeddable(
      createElement("https://vscode.openlabs.local/"),
      {} as never,
    );
    const ordinary = renderOpenLabsEmbeddable(
      createElement("https://www.youtube.com/watch?v=abc"),
      {} as never,
    );

    expect(marker).not.toBeNull();
    expect(marker?.type).toBe(OpenLabsVSCodeEmbed);
    expect(ordinary).toBeNull();
  });

  it("does not render or send an OpenLabs token from the browser", () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() => new Promise(() => undefined));
    vi.stubGlobal("fetch", fetchMock);
    const rendered = render(
      renderOpenLabsEmbeddable(
        createElement("https://vscode.openlabs.local/"),
        {} as never,
      ),
    );

    expect(rendered.container.innerHTML).not.toContain("OPENLABS_TOKEN");
    expect(fetchMock.mock.calls[0][1]).not.toHaveProperty("headers");
  });
});
