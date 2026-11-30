import type { ComponentType } from "react";
import { IconBranchOutlineRegular } from "@deepseek-ai/dsh-client-ui-primitives";
import { KilnPanel } from "./panel.js";

type Slot = "main" | "sidebar.panellist";

interface ClientContext {
  readonly slots: {
    readonly inject: (slot: Slot, install: () => () => void) => () => void;
    readonly register: (
      options:
        | { readonly name: "main"; readonly key: string }
        | {
            readonly name: "sidebar.panellist";
            readonly id: string;
            readonly label: string;
          },
      component: ComponentType,
    ) => () => void;
  };
}

export const name = "kiln-panel";
export const inject = ["slots"];

const KilnIcon = () => <IconBranchOutlineRegular />;

export const apply = (ctx: ClientContext): void => {
  ctx.slots.inject("main", () =>
    ctx.slots.register({ name: "main", key: "kiln" }, KilnPanel),
  );
  ctx.slots.inject("sidebar.panellist", () =>
    ctx.slots.register(
      { name: "sidebar.panellist", id: "kiln", label: "Kiln" },
      KilnIcon,
    ),
  );
};
