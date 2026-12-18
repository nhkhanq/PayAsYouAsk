import { Select, type SelectProps } from "antd";
import type { JSX } from "react";
import styles from "#src/shared/ui/menu-select.module.css";

// antd flips a wide menu to the other side, which pushes it off a phone's screen: this slides it
// back instead. The menu's own edge is see-through, so what shows keeps a gap to the screen's edge.
const EDGE_PX = 12;
const overflow = { adjustX: false, adjustY: true, shiftX: true, shiftY: true };
const PLACEMENTS: NonNullable<SelectProps["builtinPlacements"]> = {
  bottomLeft: { overflow, points: ["tl", "bl"], offset: [-EDGE_PX, 4] },
  bottomRight: { overflow, points: ["tr", "br"], offset: [EDGE_PX, 4] },
  topLeft: { overflow, points: ["bl", "tl"], offset: [-EDGE_PX, -4] },
  topRight: { overflow, points: ["br", "tr"], offset: [EDGE_PX, -4] },
};
const POPUP = {
  popup: {
    root: {
      maxWidth: `calc(100vw - ${String(2 * EDGE_PX)}px)`,
      padding: `0 ${String(EDGE_PX)}px`,
      overflow: "visible",
      background: "transparent",
      boxShadow: "none",
    },
  },
};

/** A select whose menu is as wide as its options, and never wider than the screen. */
export function MenuSelect<Value>(
  props: Omit<SelectProps<Value>, "popupMatchSelectWidth" | "builtinPlacements" | "styles">,
): JSX.Element {
  return (
    <Select<Value>
      {...props}
      popupMatchSelectWidth={false}
      builtinPlacements={PLACEMENTS}
      styles={POPUP}
      popupRender={(menu) => <div className={styles.menu}>{menu}</div>}
    />
  );
}
