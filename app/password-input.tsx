"use client";

import { useState, type InputHTMLAttributes } from "react";

type PasswordInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  showLabel: string;
  hideLabel: string;
};

export function PasswordInput({ hideLabel, showLabel, ...props }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const label = visible ? hideLabel : showLabel;

  return (
    <span className="passwordControl">
      <input {...props} className={`passwordInput${props.className ? ` ${props.className}` : ""}`} type={visible ? "text" : "password"} />
      <button
        aria-label={label}
        aria-pressed={visible}
        className="passwordToggle"
        onClick={() => setVisible((current) => !current)}
        title={label}
        type="button"
      >
        <svg aria-hidden="true" fill="none" height="18" viewBox="0 0 24 24" width="18">
          {visible ? (
            <>
              <path d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
              <path d="M9.9 5.2A10.9 10.9 0 0112 5c5.2 0 8.8 4.1 10 7-0.5 1.2-1.3 2.4-2.4 3.5M6.2 6.2C3.9 7.6 2.5 9.8 2 12c1.2 2.9 4.8 7 10 7 1.2 0 2.3-.2 3.3-.6" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
            </>
          ) : (
            <>
              <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.8" />
              <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.8" />
            </>
          )}
        </svg>
      </button>
    </span>
  );
}
