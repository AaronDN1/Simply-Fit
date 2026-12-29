"use client";

import { useLaunchFeatures } from "@/components/providers";
import { hasConfirmedAdultBody } from "@/lib/onboarding-body";
import { limitsFor } from "@/lib/plan-limits";
import { useStore } from "@/lib/store";

export function useAiAccess() {
  const { data: { profile }, mode, impersonating } = useStore();
  const { hostedAi } = useLaunchFeatures();
  const demo = mode === "demo";
  const enabled = !impersonating && (demo || (hostedAi && !!profile.onboardedAt && hasConfirmedAdultBody(profile.intake)));
  return { enabled, attachmentsAllowed: enabled && !demo && limitsFor(profile.settings.access?.plan).photosPerDay > 0 };
}
