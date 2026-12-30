"use client";

import { usePathname } from "next/navigation";
import { Toaster } from "sonner";
import { Icon } from "@/app/studio-icon";
import { routing } from "@/i18n/routing";

function hasFloatingSupportChat(pathname: string) {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  return normalized === "/" || routing.locales.some((locale) => normalized === `/${locale}`);
}

export function StudioToaster({
  regionLabel,
  dismissLabel,
}: {
  regionLabel: string;
  dismissLabel: string;
}) {
  const pathname = usePathname() ?? "";
  const hasSupportChat = hasFloatingSupportChat(pathname);

  return (
    <Toaster
      className="kisalora-toaster"
      closeButton
      containerAriaLabel={regionLabel}
      expand
      gap={10}
      icons={{
        success: (
          <span className="kisalora-toast-icon kisalora-toast-icon-success" aria-hidden="true">
            <Icon name="check" size={14} />
          </span>
        ),
        error: (
          <span className="kisalora-toast-icon kisalora-toast-icon-error" aria-hidden="true">
            <Icon name="warning" size={14} />
          </span>
        ),
        warning: (
          <span className="kisalora-toast-icon kisalora-toast-icon-warning" aria-hidden="true">
            <Icon name="warning" size={14} />
          </span>
        ),
        info: (
          <span className="kisalora-toast-icon kisalora-toast-icon-info" aria-hidden="true">
            <Icon name="info" size={14} />
          </span>
        ),
        close: <Icon name="close" size={12} />,
      }}
      mobileOffset={hasSupportChat ? { bottom: 74, right: 14, left: 14 } : { bottom: 16, right: 14, left: 14 }}
      offset={hasSupportChat ? { bottom: 86, right: 22 } : { bottom: 20, right: 20 }}
      position="bottom-right"
      theme="dark"
      toastOptions={{
        closeButtonAriaLabel: dismissLabel,
        classNames: {
          toast: "kisalora-toast",
          title: "kisalora-toast-title",
          description: "kisalora-toast-description",
          icon: "kisalora-toast-icon-slot",
          closeButton: "kisalora-toast-close",
          actionButton: "kisalora-toast-action",
          cancelButton: "kisalora-toast-cancel",
          success: "kisalora-toast-success",
          error: "kisalora-toast-error",
          warning: "kisalora-toast-warning",
          info: "kisalora-toast-info",
        },
      }}
      visibleToasts={4}
    />
  );
}
