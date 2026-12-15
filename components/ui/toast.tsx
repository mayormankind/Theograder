"use client";

import { Toaster as Sonner } from "sonner";
import { useTheme } from "@/components/providers/ThemeProvider";

type ToasterProps = React.ComponentProps<typeof Sonner>;

const Toaster = ({ ...props }: ToasterProps) => {
  // Sonner defaults to its light theme and does not read the app's
  // data-theme attribute, so toasts stayed white in dark mode (and
  // richColors painted light surfaces). Feed it the app theme; before
  // mount the provider reports "light", matching the pre-paint script
  // default, and it flips with the toggle in the same commit.
  const { theme } = useTheme();
  return (
    <Sonner
      theme={theme}
      className="toaster group"
      toastOptions={{
        classNames: {
          toast:
            "group toast group-[.toaster]:bg-popover group-[.toaster]:text-popover-foreground group-[.toaster]:border-border group-[.toaster]:shadow-lg",
          description: "group-[.toast]:text-muted-foreground",
          actionButton:
            "group-[.toast]:bg-primary group-[.toast]:text-primary-foreground",
          cancelButton:
            "group-[.toast]:bg-muted group-[.toast]:text-muted-foreground",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
