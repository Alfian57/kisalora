"use client";

import { useState } from "react";

export function UserAvatar({
  name,
  avatarUrl,
  size = 32,
  className,
}: {
  name: string;
  avatarUrl?: string | null;
  size?: number;
  className?: string;
}) {
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const broken = Boolean(avatarUrl && brokenUrl === avatarUrl);
  const initial = Array.from(name.trim())[0]?.toLocaleUpperCase() ?? "?";

  if (avatarUrl && !broken) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        alt={name}
        className={className}
        height={size}
        onError={() => setBrokenUrl(avatarUrl)}
        src={avatarUrl}
        style={{
          width: size,
          height: size,
          borderRadius: "50%",
          objectFit: "cover",
          display: "inline-block",
          flexShrink: 0,
          boxSizing: "border-box",
          ...(className ? {} : { border: "1px solid #426851" }),
        }}
        width={size}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={className}
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        fontWeight: 600,
        fontSize: Math.max(11, Math.round(size * 0.42)),
        flexShrink: 0,
        boxSizing: "border-box",
        ...(className
          ? {}
          : {
              background: "#23362e",
              color: "#d4e8d6",
              border: "1px solid #426851",
            }),
      }}
    >
      {initial}
    </span>
  );
}
