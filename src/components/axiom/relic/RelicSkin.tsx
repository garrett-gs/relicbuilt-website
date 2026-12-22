"use client";

import { useEffect } from "react";
import { useEntity } from "@/components/axiom/EntityProvider";

/** Turns the RELIC skin on for signed-in Relic screens, and off on the way out. */
export default function RelicSkin() {
  const { entity } = useEntity();
  useEffect(() => {
    const el = document.documentElement;
    if (entity !== "relic") return;
    el.setAttribute("data-relic-ui", "");
    return () => el.removeAttribute("data-relic-ui");
  }, [entity]);
  return null;
}
