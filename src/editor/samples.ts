/** The samples on the File menu and the empty plan. Each loads on its own when opened, so the app doesn't carry them. */
export const SAMPLES = [
  {
    id: 'cold-chain', title: 'The cold chain sample', file: 'cold-chain-warehouse.finndraw.json',
    text: 'A small warehouse: chilled store, racking, docks, a mapping study and a yard.',
    opened: 'Opened the cold chain warehouse sample',
    load: () => import('../../samples/cold-chain-warehouse.finndraw.json').then((m) => m.default as unknown),
  },
  {
    id: 'cross-dock', title: 'The cross dock sample', file: 'cross-dock.finndraw.json',
    text: '24 doors on two faces, staging lanes behind each door and a little racking. Laid out from a brief.',
    opened: 'Opened the cross dock sample (laid out by the site generator)',
    load: () => import('../../samples/cross-dock.finndraw.json').then((m) => m.default as unknown),
  },
  {
    id: 'hospital-store', title: 'The hospital store sample', file: 'hospital-store.finndraw.json',
    text: 'Shelving, a pharmacy cold room, a controlled drugs cage and ward dispatch.',
    opened: 'Opened the hospital store sample',
    load: () => import('../../samples/hospital-store.finndraw.json').then((m) => m.default as unknown),
  },
  {
    id: 'fulfilment-centre', title: 'The fulfilment centre sample', file: 'fulfilment-centre.finndraw.json',
    text: 'A parcel sorter with its spurs to the doors, pick-to-light shelving and carton flow, and a put wall.',
    opened: 'Opened the fulfilment centre sample',
    load: () => import('../../samples/fulfilment-centre.finndraw.json').then((m) => m.default as unknown),
  },
  {
    id: 'sawley', title: 'The Sawley RDC sample', file: 'sawley-rdc.finndraw.json',
    text: 'A large grocery distribution centre laid out from aerial imagery: 80 docks, about 39,600 bins.',
    opened: 'Opened the Sawley RDC sample (estimated from aerial imagery)',
    load: () => import('../../samples/sawley-rdc.finndraw.json').then((m) => m.default as unknown),
  },
] as const;

export type SampleId = (typeof SAMPLES)[number]['id'];
