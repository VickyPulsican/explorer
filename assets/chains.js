// Chain list. Our endpoints first; community / official ones are fallbacks.
// To add a chain: copy a block, set its endpoints, denom and colour.
export const CHAINS = [
  {
    id: 'luxa', name: 'LUXA Network', short: 'LX', chainId: 'luxa-1', network: 'mainnet',
    color: '#1d8fd8', denom: 'uluxa', symbol: 'LUXA', decimals: 6, prefix: 'luxa',
    guide: 'https://vickypulsican.com/guide.html',
    ourValoper: 'luxavaloper1y7jqye7t7v5s6aa2960s4xq4lqsy6glaseky77',
    endpoints: [
      { name: 'Vicky_Pulsican', ours: true, rpc: 'https://luxa-rpc.vickypulsican.com', api: 'https://luxa-api.vickypulsican.com' },
      { name: 'LUXA official', rpc: 'https://rpc.luxaecosystem.xyz', api: 'https://api.luxaecosystem.xyz' },
    ],
  },
  {
    id: 'genesisl1', name: 'GenesisL1', short: 'L1', chainId: 'genesis_29-2', network: 'mainnet',
    color: '#8b8b8b', denom: 'el1', symbol: 'L1', decimals: 18, prefix: 'genesis',
    guide: 'https://vickypulsican.com/guide.html',
    ourValoper: '',
    endpoints: [
      { name: 'GL1Infra #1', ours: true, rpc: 'https://rpc.gl1infra.online', api: 'https://api.gl1infra.online' },
      { name: 'GL1Infra #2', ours: true, rpc: 'https://rpc.vicky.gl1infra.online', api: 'https://api.vicky.gl1infra.online' },
    ],
  },
];
export const chainById = (id) => CHAINS.find((c) => c.id === id);
