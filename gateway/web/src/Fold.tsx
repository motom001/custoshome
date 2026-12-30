import { type ReactNode, useId } from "react";
import { Disclosure } from "@basis-app/ui";

/** A line that opens what stands below it. */
export function Fold({
  label,
  open,
  onToggle,
  children,
}: {
  readonly label: ReactNode;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="ch-ap__fold">
      <Disclosure shape="row" open={open} onToggle={onToggle} controls={id}>
        {label}
      </Disclosure>
      <div id={id} hidden={!open}>
        {children}
      </div>
    </div>
  );
}
