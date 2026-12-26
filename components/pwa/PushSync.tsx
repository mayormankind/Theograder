"use client";

import { useEffect } from "react";
import { syncExistingPushSubscription } from "@/lib/push-client";

export default function PushSync() {
  useEffect(() => {
    void syncExistingPushSubscription();
  }, []);
  return null;
}
