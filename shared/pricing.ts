import { resolveChargingPriceEurPerKwh } from './networks.js';
import type {
  AdHocPriceInfo,
  ChargingCard,
  PlannedChargingStop,
  StopPriceQuote,
  SubscriptionAdvice,
} from './types.js';
import { DC_CHARGING_LOSS_FACTOR } from './physicsConstants.js';

export const DEFAULT_CHARGING_CARDS: ChargingCard[] = [
  {
    id: 'oeamtc-epower',
    name: 'ÖAMTC ePower',
    enabled: true,
    color: '#eab308',
    partnerNetworkIds: ['oeamtc'],
    billingMode: 'kwh',
    ownRateEur: 0.49,
    roamingRateEur: 0.69,
    idleFeeAfterMin: 60,
    idleFeePerMinEur: 0.1,
    notes:
      'Eigenes ÖAMTC Netz 0,49 €/kWh, Partner/Roaming ~0,69 €/kWh (DC Blockiergebühr ab 60 Min)',
  },
  {
    id: 'smatrics-enbw',
    name: 'SMATRICS / EnBW',
    enabled: true,
    color: '#f59e0b',
    partnerNetworkIds: ['smatrics'],
    billingMode: 'kwh',
    ownRateEur: 0.59,
    roamingRateEur: 0.79,
    idleFeeAfterMin: 60,
    idleFeePerMinEur: 0.1,
    notes: 'SMATRICS & EnBW HPC Netz in AT/DE (Standzeit ab 60 Min beachten)',
  },
  {
    id: 'ionity-passport',
    name: 'IONITY (Direct / Passport)',
    enabled: true,
    color: '#7c3aed',
    partnerNetworkIds: ['ionity'],
    billingMode: 'kwh',
    ownRateEur: 0.49,
    notes:
      'Mit Passport Motion (~5,99 €/Monat) oder Standard 0,69 € anpassbar — keine Blockiergebühr',
  },
  {
    id: 'wien-energie-time',
    name: 'Wien Energie (Minutentarif)',
    enabled: false,
    color: '#ec4899',
    partnerNetworkIds: ['wien-energie'],
    billingMode: 'minute',
    ownRateEur: 0.45,
    notes: 'AT-Zeittarif: Bei 90 kW Ø-Leistung effektiv ~0,30 €/kWh!',
  },
  {
    id: 'tesla-app',
    name: 'Tesla App (Fremdmarken)',
    enabled: true,
    color: '#ef4444',
    partnerNetworkIds: ['tesla'],
    billingMode: 'kwh',
    ownRateEur: 0.48,
    idleFeeAfterMin: 45,
    idleFeePerMinEur: 0.5,
    notes:
      'Geöffnete Tesla Supercharger in AT/EU (Blockiergebühr ab 5 Min nach Ladeende bei Auslastung)',
  },
  {
    id: 'ewe-go',
    name: 'EWE Go (DE-Backup)',
    enabled: true,
    color: '#14b8a6',
    partnerNetworkIds: ['ewe-go'],
    billingMode: 'kwh',
    ownRateEur: 0.52,
    roamingRateEur: 0.62,
    notes: 'Keine Grundgebühr & keine Blockiergebühr — starke Backup-Karte für Deutschland',
  },
  {
    id: 'vw-we-charge',
    name: 'VW We Charge',
    enabled: false,
    color: '#3b82f6',
    partnerNetworkIds: ['ionity'],
    billingMode: 'kwh',
    ownRateEur: 0.55,
    roamingRateEur: 0.72,
    idleFeeAfterMin: 90,
    idleFeePerMinEur: 0.15,
    notes: 'VW-eigene Ladekarte (Plug & Charge fähig beim ID.3, DC Blockiergebühr ab 90 Min)',
  },
];

/**
 * Evaluates all enabled cards in the user's wallet + optional live E-Control Ad-hoc price
 * for a specific charging stop using real billed kWh (~6% DC losses) AND real charge minutes.
 */
export function evaluateStopPricing(params: {
  networkId: string | null;
  energyAddedKwh: number;
  chargeTimeMin: number;
  adHocPrice?: AdHocPriceInfo;
  chargingCards?: ChargingCard[];
  networkPricesEurPerKwh?: Record<string, number>;
  fallbackPriceEurPerKwh?: number;
}): {
  bestQuote: StopPriceQuote;
  adHocQuote?: StopPriceQuote;
  allQuotes: StopPriceQuote[];
} {
  const billedKwh = Math.max(0.5, params.energyAddedKwh * DC_CHARGING_LOSS_FACTOR);
  const chargeMin = Math.max(1, params.chargeTimeMin);
  const quotes: StopPriceQuote[] = [];

  // 1. Evaluate enabled user charging cards
  const cards = (params.chargingCards ?? []).filter((c) => c.enabled);
  for (const card of cards) {
    const isPartner =
      card.partnerNetworkIds.length === 0 ||
      (params.networkId !== null && card.partnerNetworkIds.includes(params.networkId));

    const rate = isPartner ? card.ownRateEur : card.roamingRateEur;
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0) continue;

    const fee = card.sessionFeeEur ?? 0;
    let idleFeeEur = 0;
    let idleFeeWarning: string | undefined;
    if (card.idleFeeAfterMin && card.idleFeeAfterMin > 0) {
      if (chargeMin > card.idleFeeAfterMin) {
        const overMin = chargeMin - card.idleFeeAfterMin;
        idleFeeEur = overMin * (card.idleFeePerMinEur ?? 0.1);
        idleFeeWarning = `Blockiergebühr ab ${card.idleFeeAfterMin} Min (+${idleFeeEur.toFixed(2).replace('.', ',')} €)`;
      } else if (chargeMin >= card.idleFeeAfterMin - 10) {
        idleFeeWarning = `Achtung: Blockiergebühr ab ${card.idleFeeAfterMin} Min (aktuell ~${Math.round(chargeMin)} Min)`;
      }
    }

    const costEur =
      (card.billingMode === 'minute' ? chargeMin * rate : billedKwh * rate) + fee + idleFeeEur;
    const effKwh = costEur / billedKwh;

    quotes.push({
      cardId: card.id,
      cardName: card.name,
      estimatedCostEur: Number(costEur.toFixed(2)),
      effectiveEurPerKwh: Number(effKwh.toFixed(2)),
      billingLabel:
        card.billingMode === 'minute'
          ? `${rate.toFixed(2).replace('.', ',')} €/Min (≈${effKwh.toFixed(2).replace('.', ',')} €/kWh)`
          : `${rate.toFixed(2).replace('.', ',')} €/kWh`,
      idleFeeWarning,
    });
  }

  // 2. Evaluate Live E-Control Ad-hoc price if available
  let adHocQuote: StopPriceQuote | undefined;
  if (params.adHocPrice) {
    const ah = params.adHocPrice;
    let costEur: number | null = null;
    let billingLabel = '';
    if (typeof ah.pricePerKwhEur === 'number' && ah.pricePerKwhEur > 0) {
      costEur = billedKwh * ah.pricePerKwhEur + (ah.sessionFeeEur ?? 0);
      billingLabel = `${ah.pricePerKwhEur.toFixed(2).replace('.', ',')} €/kWh (E-Control Live)`;
    } else if (typeof ah.pricePerMinEur === 'number' && ah.pricePerMinEur > 0) {
      costEur = chargeMin * ah.pricePerMinEur + (ah.sessionFeeEur ?? 0);
      const eff = costEur / billedKwh;
      billingLabel = `${ah.pricePerMinEur.toFixed(2).replace('.', ',')} €/Min (≈${eff.toFixed(2).replace('.', ',')} €/kWh, E-Control)`;
    }

    if (costEur !== null) {
      adHocQuote = {
        cardId: 'econtrol-adhoc',
        cardName: 'Ad-hoc (E-Control Live)',
        estimatedCostEur: Number(costEur.toFixed(2)),
        effectiveEurPerKwh: Number((costEur / billedKwh).toFixed(2)),
        billingLabel,
        isAdHoc: true,
      };
      quotes.push(adHocQuote);
    }
  }

  // 3. Fallback estimate if no card matched
  if (quotes.length === 0) {
    const fallbackRate = resolveChargingPriceEurPerKwh(
      params.networkId,
      params.networkPricesEurPerKwh,
      params.fallbackPriceEurPerKwh,
    );
    const costEur = billedKwh * fallbackRate;
    quotes.push({
      cardId: 'standard-estimate',
      cardName: 'Standardtarif (Schätzung)',
      estimatedCostEur: Number(costEur.toFixed(2)),
      effectiveEurPerKwh: Number(fallbackRate.toFixed(2)),
      billingLabel: `${fallbackRate.toFixed(2).replace('.', ',')} €/kWh`,
    });
  }

  quotes.sort((a, b) => a.estimatedCostEur - b.estimatedCostEur);
  return {
    bestQuote: quotes[0],
    adHocQuote,
    allQuotes: quotes.slice(0, 4),
  };
}

/**
 * Holiday / Roadtrip Subscription Break-Even Calculator ("Lohnt sich ein 1-Monats-Abo?").
 * Checks if monthly-cancellable DACH/EU subscriptions (IONITY Passport Power/Motion,
 * EnBW L, Tesla Membership) save real money on this trip (including round-trip).
 */
export function evaluateSubscriptionSavings(stops: PlannedChargingStop[]): SubscriptionAdvice[] {
  if (stops.length === 0) return [];

  const plans = [
    {
      name: 'IONITY Passport Power',
      networkIds: ['ionity'],
      monthlyFeeEur: 11.99,
      rateEurPerKwh: 0.39,
    },
    {
      name: 'IONITY Passport Motion',
      networkIds: ['ionity'],
      monthlyFeeEur: 5.99,
      rateEurPerKwh: 0.49,
    },
    {
      name: 'EnBW mobility+ Ladetarif L',
      networkIds: ['smatrics'],
      monthlyFeeEur: 17.99,
      rateEurPerKwh: 0.39,
    },
    {
      name: 'Tesla Supercharger Mitgliedschaft',
      networkIds: ['tesla'],
      monthlyFeeEur: 9.99,
      rateEurPerKwh: 0.36,
    },
  ];

  const advice: SubscriptionAdvice[] = [];

  for (const plan of plans) {
    const matchingStops = stops.filter(
      (s) => s.station.networkId && plan.networkIds.includes(s.station.networkId),
    );
    if (matchingStops.length === 0) continue;

    let currentCost = 0;
    let subCost = 0;
    for (const s of matchingStops) {
      const billedKwh = Math.max(0.5, s.energyAddedKwh * 1.06);
      currentCost += s.estimatedCostEur;
      subCost += billedKwh * plan.rateEurPerKwh;
    }

    const tripSavings = currentCost - subCost;
    const netSavings = tripSavings - plan.monthlyFeeEur;
    if (netSavings >= 1.0) {
      advice.push({
        providerName: plan.name,
        monthlyFeeEur: plan.monthlyFeeEur,
        tripSavingsEur: Number(tripSavings.toFixed(2)),
        netSavingsAfterFeeEur: Number(netSavings.toFixed(2)),
        summary: `Mit 1 Monat ${plan.name} (${plan.monthlyFeeEur.toFixed(2).replace('.', ',')} €, ${plan.rateEurPerKwh.toFixed(2).replace('.', ',')} €/kWh) sparst du auf dieser Fahrt netto ${netSavings.toFixed(2).replace('.', ',')} €!`,
      });
    }
  }

  return advice.sort((a, b) => b.netSavingsAfterFeeEur - a.netSavingsAfterFeeEur);
}
