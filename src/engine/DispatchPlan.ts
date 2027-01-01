import {
  facilityOutputFactor,
  usableStorageWh,
  effectiveHeatRate,
} from "../helpers/Financials";
import { pooledPeerExportEmissions } from "../helpers/PeerExportEmissions";
import { dispatchAgreementSources } from "../helpers/Expansion";
import { retrofitOutputMultiplier } from "../helpers/Hazards";
import { storyOutputMultiplier } from "../helpers/Story";
import { FUELS } from "../Constants";
import {
  DateType,
  FacilityOperatingType,
  GameType,
  GeneratorOperatingType,
  PeerPlan,
  TickPresentFutureType,
  WorldEventEffectsType,
  isStorage,
} from "../Types";
import {
  PEER_TRADE_BASE_PRICE_PER_MWH,
  PEER_TRADE_GAS_HEAT_RATE,
  PEER_TRADE_MIN_PRICE_PER_MWH,
  PEER_TRADE_RESERVE_FRACTION,
} from "../data/Multiplayer";

/** The gas-indexed co-op trade price for one grid's tick. */
export function basePeerTradePrice(tick: TickPresentFutureType): number {
  return Math.max(
    PEER_TRADE_MIN_PRICE_PER_MWH,
    PEER_TRADE_BASE_PRICE_PER_MWH +
      (tick["Natural Gas"] || 0) * PEER_TRADE_GAS_HEAT_RATE,
  );
}

/** The host sets one shared price per tick; a grid outside a match uses its own index. */
export function peerTradePrice(
  state: GameType,
  tick: TickPresentFutureType,
): number {
  return state.multiplayer?.pricePerMWh ?? basePeerTradePrice(tick);
}

export function createDispatchScratch(retentionBaseline?: number) {
  return {
    retentionBaseline,
    customerMarketDate: undefined as DateType | undefined,
    chargeRequests: new Map<number, number>(),
    storageHeadroom: new Map<number, { peakW: number; watts: number }>(),
  };
}

/** Co-op defers charging until the host has collected every grid’s shortage. */
export function planStorageCharging(
  facilities: FacilityOperatingType[],
  tickStoryEffects: WorldEventEffectsType,
  minute: number,
  ticksPerHour: number,
  peerSettlement: boolean,
  chargeRequests: Map<number, number>,
  settlementEndMinute = minute,
) {
  // Pre-check how much extra supply we'll need to charge batteries
  let indexOfLastUnchargedBattery = -1;
  let totalChargeNeeded = 0;
  chargeRequests.clear();
  if (peerSettlement) return { indexOfLastUnchargedBattery, totalChargeNeeded };
  facilities.forEach((g: FacilityOperatingType, i: number) => {
    if (!isStorage(g)) return;
    const usableWh = usableStorageWh(g, settlementEndMinute);
    if (g.currentWh < usableWh && g.yearsToBuildLeft === 0 && !g.paused) {
      indexOfLastUnchargedBattery = i;
      const requestedW = Math.min(
        g.peakW *
          facilityOutputFactor(g, minute) *
          retrofitOutputMultiplier(g, minute) *
          storyOutputMultiplier(g, tickStoryEffects, minute),
        ((usableWh - g.currentWh) * ticksPerHour) / g.roundTripEfficiency,
      );
      chargeRequests.set(g.id, requestedW);
      totalChargeNeeded += requestedW;
    }
  });

  return { indexOfLastUnchargedBattery, totalChargeNeeded };
}

/** The advertised charge budget and the actual draw share both power and energy limits. */
export function storageChargeCapacity(
  battery: import("../Types").StorageOperatingType,
  storageHeadroom: ReturnType<typeof createDispatchScratch>["storageHeadroom"],
  ticksPerHour: number,
  minute: number,
) {
  const alreadyChargingW = Math.max(
    0,
    -battery.currentW / battery.roundTripEfficiency,
  );
  return Math.max(
    0,
    Math.min(
      (storageHeadroom.get(battery.id)?.peakW ?? battery.peakW) -
        alreadyChargingW,
      ((usableStorageWh(battery, minute) - battery.currentWh) * ticksPerHour) /
        battery.roundTripEfficiency,
    ),
  );
}

export interface DispatchHeadroom {
  generator: GeneratorOperatingType;
  watts: number;
  costPerMWh: number;
}

/** Keep the eligible generators in dispatch order for settlement after the market clears. */
export function preparePeerPlan(
  state: GameType,
  now: TickPresentFutureType,
  {
    peerHeadroom,
    storageChargeW,
    supply,
    charge,
    entitlementDeliveredW,
    entitlementCapacityW,
    entitlementOffers,
  }: {
    peerHeadroom: DispatchHeadroom[];
    storageChargeW: number;
    supply: number;
    charge: number;
    entitlementDeliveredW: number;
    entitlementCapacityW: number;
    entitlementOffers: ReturnType<typeof dispatchAgreementSources>;
  },
) {
  const { facilities } = state;
  const pricePerMWh = peerTradePrice(state, now);
  const spotHeadroom = peerHeadroom.filter(
    (item) => pricePerMWh > item.costPerMWh,
  );
  // A signed delivery can call on running plants even when spot sales wouldn't
  // cover fuel. Consume the spot-eligible headroom first, including for emissions.
  const peerExportHeadroom = spotHeadroom.concat(
    peerHeadroom.filter((item) => pricePerMWh <= item.costPerMWh),
  );
  const reserveW = now.demandW * PEER_TRADE_RESERVE_FRACTION;
  const surplusW = Math.max(0, supply - charge - now.demandW);
  const exportSurplusW = Math.max(0, surplusW - reserveW);
  const intensity = (g: GeneratorOperatingType) =>
    effectiveHeatRate(g, now.minute) * (FUELS[g.fuel]?.kgCO2ePerBtu || 0) * 1e6;
  // Customer contracts can use available generation before optional charging.
  // Spot trading retains the player's preference for charging from native surplus.
  const charging = Math.min(storageChargeW, surplusW);
  // Signed deliveries use native surplus first. Only the unreserved remainder
  // can displace a spot ramp, both in dispatch and in the buyer's emissions.
  const nativeForExports = (excludeReserve: boolean, contractExportedW = 0) => {
    const nativeW = excludeReserve ? exportSurplusW : surplusW;
    return Math.min(nativeW, Math.max(contractExportedW, nativeW - charging));
  };
  const available = (headroom: DispatchHeadroom[], reservedW: number) =>
    Math.max(0, exportSurplusW - reservedW) +
    Math.max(
      0,
      headroom.reduce((sum, item) => sum + item.watts, 0) -
        Math.max(0, now.demandW + reserveW + charge + reservedW - supply),
    );
  const plan: PeerPlan = {
    storageChargeW: storageChargeW - charging,
    offerW:
      storageChargeW > charging
        ? 0
        : available(
            state.transmission?.sellingRule === "PROFITABLE"
              ? spotHeadroom
              : [],
            charging,
          ),
    contractOfferW: available(peerExportHeadroom, 0),
    shortageW: Math.max(0, now.demandW + charge - supply),
    pricePerMWh,
    temperatureC: now.temperatureC,
    solarIrradianceWM2: now.solarIrradianceWM2,
    emissionsAt: (exportedW, contractExportedW) => {
      const pooled = !!state.utilityExpansion && !state.municipalUtilities;
      const availableW = nativeForExports(pooled, contractExportedW);
      if (pooled) {
        return pooledPeerExportEmissions(
          exportedW,
          availableW,
          supply - entitlementDeliveredW,
          facilities,
          peerExportHeadroom,
          now.minute,
        );
      }
      let watts = entitlementDeliveredW,
        weighted = 0;
      let boughtW = entitlementDeliveredW;
      for (const source of entitlementOffers) {
        const amount = Math.min(boughtW, source.capacityW);
        boughtW -= amount;
        weighted += amount * source.emissionsKgPerMWh;
      }
      for (const g of facilities) {
        if (isStorage(g) || g.paused) continue;
        watts += g.currentW;
        weighted += g.currentW * intensity(g);
      }
      let extra = Math.max(0, exportedW - availableW);
      let additionalBoughtW = Math.min(
        extra,
        entitlementCapacityW - entitlementDeliveredW,
      );
      extra -= additionalBoughtW;
      let alreadyUsedW = entitlementDeliveredW;
      for (const source of entitlementOffers) {
        const used = Math.min(alreadyUsedW, source.capacityW);
        alreadyUsedW -= used;
        const amount = Math.min(additionalBoughtW, source.capacityW - used);
        additionalBoughtW -= amount;
        watts += amount;
        weighted += amount * source.emissionsKgPerMWh;
      }
      for (const item of peerExportHeadroom) {
        const delivered = Math.min(item.watts, extra);
        watts += delivered;
        weighted += delivered * intensity(item.generator);
        extra -= delivered;
      }
      return watts > 0 ? weighted / watts : 0;
    },
  };
  return { plan, peerExportHeadroom, nativeForExports };
}
