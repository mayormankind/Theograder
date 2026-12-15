"use client";

import React from "react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
  AlertDialogCancel,
} from "./alert-dialog";
import { cn } from "@/lib/utils";

interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  description: string;
  confirmText?: string;
  cancelText?: string;
  onConfirm: () => void;
  onClose: () => void;
  isDestructive?: boolean;
}

export function ConfirmDialog({
  isOpen,
  title,
  description,
  confirmText = "Confirm",
  cancelText = "Cancel",
  onConfirm,
  onClose,
  isDestructive = false,
}: ConfirmDialogProps) {
  return (
    <AlertDialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent className="rounded-xl border border-border bg-popover p-6 text-popover-foreground shadow-xl max-w-md w-full">
        <AlertDialogHeader className="text-left">
          <AlertDialogTitle className="text-lg font-semibold text-popover-foreground">
            {title}
          </AlertDialogTitle>
          <AlertDialogDescription className="text-sm text-muted-foreground mt-2 leading-relaxed">
            {description}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 mt-5 border-t-0 bg-transparent p-0">
          <AlertDialogCancel
            onClick={onClose}
            className="w-full sm:w-auto rounded-lg border border-border bg-popover px-5 py-2.5 text-sm font-medium text-popover-foreground hover:bg-accent hover:text-accent-foreground transition-colors cursor-pointer"
          >
            {cancelText}
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              e.preventDefault();
              onConfirm();
              onClose();
            }}
            className={cn(
              "w-full sm:w-auto rounded-lg px-5 py-2.5 text-sm font-medium text-white transition-colors cursor-pointer border border-transparent",
              isDestructive
                ? "bg-red-600 hover:bg-red-700 active:bg-red-800"
                : "bg-[#0f1f3d] hover:bg-[#162b52] active:bg-[#071020] dark:bg-[#0b3d36] dark:hover:bg-[#115e59] dark:active:bg-[#07231f]"
            )}
          >
            {confirmText}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
