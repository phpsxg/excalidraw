import { DarkModeToggle } from "@excalidraw/excalidraw/components/DarkModeToggle";

import type { Theme } from "@excalidraw/element/types";

export const AppThemeToggle = ({
  theme,
  onChange,
}: {
  theme: Theme;
  onChange: (theme: Theme) => void;
}) => <DarkModeToggle value={theme} onChange={onChange} />;

