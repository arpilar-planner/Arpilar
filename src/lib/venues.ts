export interface VenueInitialBadge {
  code: 'EMB' | 'EMM' | 'EMP' | 'EMV' | 'FMO' | 'FMR' | 'LC' | 'QT' | 'SL';
  venueName: string;
  areaName: string;
  fullLabel: string;
  color: string;
}

export const VENUE_INITIAL_BADGES: VenueInitialBadge[] = [
  {
    code: 'EMB',
    venueName: 'Espacio Mendoza',
    areaName: 'Bosque',
    fullLabel: 'Espacio Mendoza · Bosque',
    color: '#7A0B7A',
  },
  {
    code: 'EMM',
    venueName: 'Espacio Mendoza',
    areaName: 'Molino',
    fullLabel: 'Espacio Mendoza · Molino',
    color: '#6B6BFF',
  },
  {
    code: 'EMP',
    venueName: 'Espacio Mendoza',
    areaName: 'Posada',
    fullLabel: 'Posada Espacio Mendoza',
    color: '#848B05',
  },
  {
    code: 'EMV',
    venueName: 'Espacio Mendoza',
    areaName: 'Vivero',
    fullLabel: 'Espacio Mendoza · Vivero',
    color: '#17BA29',
  },
  {
    code: 'FMO',
    venueName: 'Finca Madero',
    areaName: 'Ombú',
    fullLabel: 'Finca Madero · Ombú',
    color: '#EA430B',
  },
  {
    code: 'FMR',
    venueName: 'Finca Madero',
    areaName: 'Roble',
    fullLabel: 'Finca Madero · Roble',
    color: '#800E13',
  },
  {
    code: 'LC',
    venueName: 'Las Cortaderas',
    areaName: '',
    fullLabel: 'Las Cortaderas',
    color: '#8B8E8D',
  },
  {
    code: 'QT',
    venueName: 'El Tata',
    areaName: '',
    fullLabel: 'Quinta El Tata',
    color: '#256B12',
  },
  {
    code: 'SL',
    venueName: 'Santa Lucía',
    areaName: '',
    fullLabel: 'Santa Lucía',
    color: '#11258F',
  },
];

function normStr(str: string): string {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function getEventVenueBadge(
  venueName: string,
  venueArea: string,
  fallbackColor = '#374151'
): { code: string; fullLabel: string; color: string } {
  const vn = normStr(venueName);
  const va = normStr(venueArea);

  if (vn.includes('posada') || ((vn.includes('espacio mendoza') || vn === 'em') && va.includes('posada'))) {
    return { code: 'EMP', fullLabel: 'Posada Espacio Mendoza', color: '#848B05' };
  }

  if (vn.includes('espacio mendoza') || vn === 'em') {
    if (va.includes('bosque') || va.includes('bodega')) {
      return { code: 'EMB', fullLabel: 'Espacio Mendoza · Bosque', color: '#7A0B7A' };
    }
    if (va.includes('molino')) {
      return { code: 'EMM', fullLabel: 'Espacio Mendoza · Molino', color: '#6B6BFF' };
    }
    if (va.includes('vivero')) {
      return { code: 'EMV', fullLabel: 'Espacio Mendoza · Vivero', color: '#17BA29' };
    }
    return {
      code: 'EM',
      fullLabel: venueArea ? `Espacio Mendoza · ${venueArea}` : 'Espacio Mendoza',
      color: '#7A0B7A',
    };
  }

  if (vn.includes('finca madero') || vn === 'fm') {
    if (va.includes('ombu')) {
      return { code: 'FMO', fullLabel: 'Finca Madero · Ombú', color: '#EA430B' };
    }
    if (va.includes('roble')) {
      return { code: 'FMR', fullLabel: 'Finca Madero · Roble', color: '#800E13' };
    }
    return {
      code: 'FM',
      fullLabel: venueArea ? `Finca Madero · ${venueArea}` : 'Finca Madero',
      color: '#800E13',
    };
  }

  if (vn.includes('cortaderas')) {
    return { code: 'LC', fullLabel: 'Las Cortaderas', color: '#8B8E8D' };
  }

  if (vn.includes('tata')) {
    return { code: 'QT', fullLabel: 'Quinta El Tata', color: '#256B12' };
  }

  if (vn.includes('santa lucia')) {
    return { code: 'SL', fullLabel: 'Santa Lucía', color: '#11258F' };
  }

  const label = [venueName, venueArea].filter(Boolean).join(' · ') || 'Sin salón';
  const fallbackCode = venueName
    ? venueName
        .split(/\s+/)
        .map((w) => w[0])
        .join('')
        .toUpperCase()
        .slice(0, 3)
    : 'AR';

  return {
    code: fallbackCode,
    fullLabel: label,
    color: fallbackColor || '#374151',
  };
}
