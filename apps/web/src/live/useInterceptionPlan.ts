import { useEffect, useRef, useState } from "react";
import type { IncidentView } from "@recovery-console/core/incident/projection";
import {
  interceptionPlan,
  type InterceptionPlan,
} from "@recovery-console/core/interception/plan";
import {
  RoadNetwork,
  type RoadGraphFile,
} from "@recovery-console/core/routing/roadNetwork";

let networkRequest: Promise<RoadNetwork> | null = null;
/** The demo road network (OpenStreetMap extract), loaded once per page. */
const loadNetwork = () =>
  (networkRequest ??= fetch("/coordination-graph.json")
    .then((response) => {
      if (!response.ok) throw new Error(response.statusText);
      return response.json() as Promise<RoadGraphFile>;
    })
    .then((file) => new RoadNetwork(file)));

/**
 * Recompute at most every 5 seconds of report time, or at once when an order
 * or the incident changes: reports arrive every second, and a plan that
 * reshuffles every second is impossible to act on.
 */
const planKey = (view: IncidentView) => {
  const reportTime = view.lastConfirmedReport
    ? Date.parse(view.lastConfirmedReport.deviceTimestamp)
    : 0;
  return JSON.stringify([
    view.status,
    Math.floor(reportTime / 5000),
    // During signal loss the report stays the same while it ages.
    Math.floor((view.reportAgeSeconds ?? 0) / 5),
    view.units.map((unit) => [
      unit.unitId,
      Boolean(unit.lastConfirmedReport),
      unit.activeOrder?.orderId,
      unit.activeOrder?.status,
      (unit.reportAgeSeconds ?? 0) > 30,
    ]),
  ]);
};

export function useInterceptionPlan(view: IncidentView | null) {
  const [network, setNetwork] = useState<RoadNetwork | null>(null);
  const [loadError, setLoadError] = useState("");
  const cache = useRef<{ key: string; plan: InterceptionPlan } | null>(null);

  useEffect(() => {
    let active = true;
    loadNetwork().then(
      (loaded) => active && setNetwork(loaded),
      () => active && setLoadError("The road network could not be loaded."),
    );
    return () => {
      active = false;
    };
  }, []);

  if (loadError) return { status: "unavailable", reason: loadError } as const;
  if (!view || !network) return null;
  const key = planKey(view);
  if (cache.current?.key !== key)
    cache.current = { key, plan: interceptionPlan(view, network) };
  return cache.current.plan;
}
