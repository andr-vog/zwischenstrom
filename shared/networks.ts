import type { ChargingNetworkDef, NetworkPreference } from './types.js';

export const CHARGING_NETWORKS: ChargingNetworkDef[] = [
  {
    id: 'ionity',
    name: 'IONITY',
    region: 'EU',
    color: '#7c3aed',
    defaultPriceEurPerKwh: 0.59,
    keywords: ['ionity'],
  },
  {
    id: 'smatrics',
    name: 'EnBW',
    region: 'DE',
    color: '#f59e0b',
    defaultPriceEurPerKwh: 0.59,
    keywords: ['smatrics', 'enbw', 'mobility+'],
  },
  {
    id: 'tesla',
    name: 'Tesla Supercharger',
    region: 'EU',
    color: '#ef4444',
    defaultPriceEurPerKwh: 0.45,
    keywords: ['tesla', 'supercharger'],
  },
  {
    id: 'aral-pulse',
    name: 'Aral pulse / BP pulse',
    region: 'DE',
    color: '#0ea5e9',
    defaultPriceEurPerKwh: 0.61,
    keywords: ['aral', 'bp pulse'],
  },
  {
    id: 'fastned',
    name: 'Fastned',
    region: 'EU',
    color: '#fbbf24',
    defaultPriceEurPerKwh: 0.59,
    keywords: ['fastned'],
  },
  {
    id: 'ewe-go',
    name: 'EWE Go',
    region: 'DE',
    color: '#14b8a6',
    defaultPriceEurPerKwh: 0.52,
    keywords: ['ewe go', 'ewego'],
  },
  {
    id: 'shell-recharge',
    name: 'Shell Recharge',
    region: 'EU',
    color: '#f97316',
    defaultPriceEurPerKwh: 0.64,
    keywords: ['shell', 'newmotion'],
  },
  {
    id: 'allego',
    name: 'Allego',
    region: 'EU',
    color: '#84cc16',
    defaultPriceEurPerKwh: 0.65,
    keywords: ['allego'],
  },
  {
    id: 'mer',
    name: 'Mer',
    region: 'EU',
    color: '#38bdf8',
    defaultPriceEurPerKwh: 0.59,
    keywords: ['mer ', 'mer germany', 'mer austria'],
  },
  {
    id: 'eon',
    name: 'E.ON',
    region: 'DE',
    color: '#ea1b0a',
    defaultPriceEurPerKwh: 0.62,
    keywords: ['e.on', 'eon drive'],
  },
  {
    id: 'pfalzwerke',
    name: 'Pfalzwerke',
    region: 'DE',
    color: '#2563eb',
    defaultPriceEurPerKwh: 0.62,
    keywords: ['pfalzwerke'],
  },
  {
    id: 'totalenergies',
    name: 'TotalEnergies',
    region: 'DE',
    color: '#dc2626',
    defaultPriceEurPerKwh: 0.62,
    keywords: ['totalenergies', 'total energies'],
  },
  {
    id: 'lidl-kaufland',
    name: 'Lidl / Kaufland',
    region: 'DE',
    color: '#facc15',
    defaultPriceEurPerKwh: 0.62,
    keywords: ['lidl', 'kaufland'],
  },
  {
    id: 'aldi',
    name: 'ALDI',
    region: 'DE',
    color: '#0ea5e9',
    defaultPriceEurPerKwh: 0.62,
    keywords: ['aldi'],
  },
  {
    id: 'vattenfall',
    name: 'Vattenfall InCharge',
    region: 'DE',
    color: '#64748b',
    defaultPriceEurPerKwh: 0.62,
    keywords: ['vattenfall', 'incharge'],
  },
  {
    id: 'electra',
    name: 'Electra',
    region: 'DE',
    color: '#a3e635',
    defaultPriceEurPerKwh: 0.62,
    keywords: ['electra'],
  },
];

const PREFERRED_BY_DEFAULT = ['ionity', 'smatrics', 'aral-pulse'];

export const DEFAULT_NETWORK_PREFERENCES: Record<string, NetworkPreference> = Object.fromEntries(
  CHARGING_NETWORKS.map((n) => [n.id, PREFERRED_BY_DEFAULT.includes(n.id) ? 'prefer' : 'neutral']),
);

export const DEFAULT_NETWORK_PRICES_EUR: Record<string, number> = Object.fromEntries(
  CHARGING_NETWORKS.map((n) => [n.id, n.defaultPriceEurPerKwh]),
);

export const DEFAULT_FALLBACK_PRICE_EUR = 0.62;

export function matchNetworkId(operatorOrName: string): string | null {
  const lower = operatorOrName.toLowerCase();
  for (const net of CHARGING_NETWORKS) {
    if (net.keywords.some((kw) => lower.includes(kw))) {
      return net.id;
    }
  }
  return null;
}

export function getNetworkById(id: string | null): ChargingNetworkDef | undefined {
  if (!id) return undefined;
  return CHARGING_NETWORKS.find((n) => n.id === id);
}

export function resolveChargingPriceEurPerKwh(
  networkId: string | null,
  customPrices?: Record<string, number>,
  fallbackPrice = DEFAULT_FALLBACK_PRICE_EUR,
): number {
  if (networkId) {
    const custom = customPrices?.[networkId];
    if (typeof custom === 'number' && Number.isFinite(custom) && custom >= 0) {
      return custom;
    }
    const def = getNetworkById(networkId);
    if (def) return def.defaultPriceEurPerKwh;
  }
  return fallbackPrice;
}
