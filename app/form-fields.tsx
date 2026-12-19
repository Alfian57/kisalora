import type { ReactNode } from "react";

export function FieldCaption({ children, required, informational = false }: {
  children: ReactNode;
  required?: boolean;
  informational?: boolean;
}) {
  return (
    <span className="fieldCaption">
      {children}
      {!informational && (required
        ? <span aria-hidden="true" className="fieldRequired">*</span>
        : <span aria-hidden="true" className="fieldOptional" />)}
    </span>
  );
}
