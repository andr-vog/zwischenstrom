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
    name: 'SMATRICS / EnBW',
    region: 'AT',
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
    id: 'oeamtc',
    name: 'ÖAMTC ePower',
    region: 'AT',
    color: '#eab308',
    defaultPriceEurPerKwh: 0.49,
    keywords: ['öamtc', 'oeamtc', 'epower'],
  },
  {
    id: 'wien-energie',
    name: 'Wien Energie',
    region: 'AT',
    color: '#ec4899',
    defaultPriceEurPerKwh: 0.52,
    keywords: ['wien energie', 'tanke wien'],
  },
  {
    id: 'daemobil',
    name: 'DA emobil / MOON',
    region: 'AT',
    color: '#06b6d4',
    defaultPriceEurPerKwh: 0.55,
    keywords: ['da emobil', 'daemobil', 'moon', 'porsche'],
  },
  {
    id: 'omv',
    name: 'OMV eMotion',
    region: 'AT',
    color: '#10b981',
    defaultPriceEurPerKwh: 0.59,
    keywords: ['omv', 'emotion'],
  },
  {
    id: 'evn-kelag-estmk',
    name: 'EVN / Kelag / Energie Stmk',
    region: 'AT',
    color: '#22c55e',
    defaultPriceEurPerKwh: 0.54,
    keywords: [
      'evn',
      'kelag',
      'energie steiermark',
      'salzburg ag',
      'linz ag',
      'tiwag',
      'vkw',
      'vlotte',
      'energie ag',
      'burgenland energie',
      'beö',
    ],
  },
  {
    id: 'aral-pulse',
    name: 'Aral pulse / BP pulse',
    region: 'DACH',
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
    region: 'DACH',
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
];

export const DEFAULT_NETWORK_PREFERENCES: Record<string, NetworkPreference> = {
  ionity: 'prefer',
  smatrics: 'prefer',
  tesla: 'neutral',
  oeamtc: 'prefer',
  'wien-energie': 'neutral',
  daemobil: 'neutral',
  omv: 'neutral',
  'evn-kelag-estmk': 'neutral',
  'aral-pulse': 'neutral',
  fastned: 'prefer',
  'ewe-go': 'neutral',
  'shell-recharge': 'neutral',
  allego: 'neutral',
  mer: 'neutral',
};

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
