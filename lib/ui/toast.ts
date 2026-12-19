"use client";

import { toast } from "sonner";

export function notifySuccess(message: string) {
  toast.success(message, { duration: 4_000 });
}

export function notifyError(message: string) {
  toast.error(message, { duration: 6_000 });
}
