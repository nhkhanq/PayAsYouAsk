import { Input } from "antd";
import type { GetProps } from "antd";
import { createContext, useContext } from "react";
import type { JSX } from "react";

type TextAreaProps = GetProps<typeof Input.TextArea>;

export const PromptLabel = createContext<{
  readonly label: string;
  readonly describedBy?: string;
}>({ label: "" });

function PromptInput(props: TextAreaProps): JSX.Element {
  const { label, describedBy } = useContext(PromptLabel);
  return (
    <Input.TextArea
      {...props}
      name="prompt"
      aria-label={label}
      aria-invalid={describedBy !== undefined}
      {...(describedBy === undefined ? {} : { "aria-describedby": describedBy })}
    />
  );
}

export const SENDER_COMPONENTS = { input: PromptInput };

export function submitTypeOf(): "enter" | "shiftEnter" {
  const isFine =
    typeof window.matchMedia === "function" && window.matchMedia("(pointer: fine)").matches;
  return isFine ? "enter" : "shiftEnter";
}
